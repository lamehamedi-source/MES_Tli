// Automated fibre placement (AFP) program for a curved panel laid up on a cylindrical tool, generated the way an
// offline programming system does it:
//
//  - The panel is defined on the tool surface in unrolled coordinates (x along the tool axis, s along the
//    circumference, measured from the top), with one boundary per ply (inner plies are smaller: ply drop-offs).
//  - Each ply is a fibre angle (0° along the axis, 90° around the hoop). It is filled with parallel courses one band
//    wide; on a cylinder these fixed-angle courses are helices, straight lines in unrolled coordinates.
//  - A course is a band of 8 tows. Each tow is added and cut individually where its centreline crosses the ply
//    boundary, so the band follows the edge.
//  - Courses alternate direction; plies are staggered so tow gaps do not stack.
//  - The machine moves are timed: lay at the laying speed, retract, rapid move with the rail and positioner, approach,
//    and an in-process inspection after each ply.
//
// All lengths are in scene units (1 unit ≈ 1.1 m); the listing shows millimetres and metres.

const UNITS_PER_METER = 1.8 / 1.98;
const toMm = (u) => (u / UNITS_PER_METER) * 1000;

export const HEAD = {
  tows: 8,
  towWidth: 0.00635 * UNITS_PER_METER, // 1/4 in tows
  layRate: 0.6 * UNITS_PER_METER,      // 0.6 m/s laying speed
  rapid: 1.0 * UNITS_PER_METER,        // 1 m/s rapid moves between courses
  positionerRate: Math.PI / 4,         // 45°/s
  yawRate: Math.PI,                    // head turns 180°/s
  approach: 0.25,                      // s, lowering onto the tool
  retract: 0.25,                       // s, lifting off
  lift: 0.04,                          // units, clearance while moving
  inspection: 4,                       // s, in-process inspection after each ply
  compactionN: 450,
  heaterC: 230,
};

// Cyrus–Beck clip of the line o + u·d against a convex polygon (CCW). Returns [u0, u1] or null.
function clip(o, d, poly) {
  let u0 = -Infinity;
  let u1 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const nx = b[1] - a[1]; // outward normal of a CCW edge
    const ny = -(b[0] - a[0]);
    const denom = nx * d[0] + ny * d[1];
    const num = nx * (o[0] - a[0]) + ny * (o[1] - a[1]);
    if (Math.abs(denom) < 1e-12) {
      if (num > 0) return null;
      continue;
    }
    const u = -num / denom;
    if (denom > 0) u1 = Math.min(u1, u);
    else u0 = Math.max(u0, u);
    if (u0 > u1) return null;
  }
  return [u0, u1];
}

/** Convex panel outline: a rectangle in (x, s) with chamfered corners, shrunk by `inset`. CCW. */
export function panelOutline(halfX, halfS, chamfer, inset = 0) {
  const X = halfX - inset;
  const S = halfS - inset;
  const c = Math.max(0, chamfer - inset * 0.4);
  return [[-X + c, -S], [X - c, -S], [X, -S + c], [X, S - c], [X - c, S], [-X + c, S], [-X, S - c], [-X, -S + c]];
}

/**
 * plies: [{ angle (deg), outline (CCW polygon in x,s) }]. Returns the program: plies with courses and tows, a
 * timeline of machine moves, the total time and a human-readable listing.
 */
/**
 * pickPlace (optional): after the last AFP ply, change to the ply gripper, pick one complete pre-cut prepreg ply
 * from the kit table, place it on the panel at (x, s), and change back to the AFP head.
 * { id, material, sizeX, sizeS, x, s, durations: { change, pick, place } }
 */
export function generateProgram({ plies, pickPlace = null, name = 'INLET FIXED-STRUCTURE PANEL' }) {
  const w = HEAD.towWidth;
  const band = HEAD.tows * w;
  const out = { name, plies: [], timeline: [], totalTime: 0, listing: [] };
  let t = 0;
  let last = null; // { x, s, yaw }

  plies.forEach((ply, pi) => {
    const a = (ply.angle * Math.PI) / 180;
    const d = [Math.cos(a), Math.sin(a)];
    const n = [-d[1], d[0]];
    const proj = ply.outline.map((p) => p[0] * n[0] + p[1] * n[1]);
    const lo = Math.min(...proj);
    const hi = Math.max(...proj);
    const stagger = ((pi * 0.37) % 1) * band;
    const courses = [];
    for (let c = lo - band + stagger; c < hi + band; c += band) {
      const tows = [];
      for (let i = 0; i < HEAD.tows; i++) {
        const off = c + (i - (HEAD.tows - 1) / 2) * w;
        const r = clip([n[0] * off, n[1] * off], d, ply.outline);
        tows.push(r && r[1] - r[0] > 0.005 ? { u0: r[0], u1: r[1] } : null);
      }
      const on = tows.filter(Boolean);
      if (on.length === 0) continue;
      const uStart = Math.min(...on.map((tw) => tw.u0));
      const uEnd = Math.max(...on.map((tw) => tw.u1));
      courses.push({ c, tows, uStart, uEnd });
    }

    const plyOut = { index: pi, angle: ply.angle, outline: ply.outline, d, n, courses: [], towLength: 0 };
    courses.forEach((co, ci) => {
      const sign = ci % 2 === 0 ? 1 : -1;
      const origin = [n[0] * co.c, n[1] * co.c];
      const at = (u) => [origin[0] + d[0] * u, origin[1] + d[1] * u];
      const uFrom = sign > 0 ? co.uStart : co.uEnd;
      const uTo = sign > 0 ? co.uEnd : co.uStart;
      const yaw = Math.atan2(d[1] * sign, d[0] * sign);
      const start = at(uFrom);
      const end = at(uTo);

      // move from the previous course (or the home position) to above this course's start
      if (last) {
        const dx = Math.abs(start[0] - last.x);
        const ds = Math.abs(start[1] - last.s);
        let dyaw = Math.abs(yaw - last.yaw) % (2 * Math.PI);
        if (dyaw > Math.PI) dyaw = 2 * Math.PI - dyaw;
        const dur = Math.max(dx / HEAD.rapid, ds / HEAD.positionerRate, dyaw / HEAD.yawRate, 0.2);
        out.timeline.push({ type: 'move', t0: t, t1: t + dur, from: last, to: { x: start[0], s: start[1], yaw }, ply: pi, course: ci });
        t += dur;
      }
      out.timeline.push({ type: 'approach', t0: t, t1: t + HEAD.approach, at: { x: start[0], s: start[1], yaw }, ply: pi, course: ci });
      t += HEAD.approach;
      const len = uTo - uFrom;
      const dur = Math.abs(len) / HEAD.layRate;
      const course = { index: ci, sign, origin, uFrom, uTo, yaw, tows: co.tows, t0: t, t1: t + dur, length: Math.abs(len) };
      out.timeline.push({ type: 'lay', t0: t, t1: t + dur, ply: pi, course: ci, ref: course, from: { x: start[0], s: start[1], yaw }, to: { x: end[0], s: end[1], yaw } });
      t += dur;
      out.timeline.push({ type: 'retract', t0: t, t1: t + HEAD.retract, at: { x: end[0], s: end[1], yaw }, ply: pi, course: ci });
      t += HEAD.retract;
      last = { x: end[0], s: end[1], yaw };
      plyOut.towLength += co.tows.reduce((sum, tw) => sum + (tw ? tw.u1 - tw.u0 : 0), 0);
      plyOut.courses.push(course);
    });
    // in-process inspection of the finished ply
    out.timeline.push({ type: 'inspect', t0: t, t1: t + HEAD.inspection, at: last, ply: pi, course: plyOut.courses.length - 1 });
    t += HEAD.inspection;
    plyOut.t1 = t;
    out.plies.push(plyOut);
  });
  if (pickPlace) {
    const lastPly = out.plies.length - 1;
    const d = pickPlace.durations;
    for (const [type, dur, extra] of [
      ['change', d.change, { to: 'gripper' }],
      ['pick', d.pick, {}],
      ['place', d.place, {}],
      ['change', d.change, { to: 'afp' }],
    ]) {
      out.timeline.push({ type, t0: t, t1: t + dur, ply: lastPly, pp: true, from: last, ...extra });
      t += dur;
    }
    out.pickPlace = pickPlace;
  }
  out.totalTime = t;
  out.listing = listing(out);
  return out;
}

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const fmtAngle = (a) => `${a > 0 ? '+' : ''}${a}°`;

function listing(p) {
  const lines = [];
  const towCount = p.plies.reduce((n, ply) => n + ply.courses.reduce((m, c) => m + c.tows.filter(Boolean).length, 0), 0);
  const towMetres = p.plies.reduce((n, ply) => n + ply.towLength, 0) / UNITS_PER_METER;
  lines.push(`; ${p.name}: AFP program (generated for simulation, sample)`);
  lines.push(`; head: ${HEAD.tows} tows x ${toMm(HEAD.towWidth).toFixed(2)} mm, band ${toMm(HEAD.towWidth * HEAD.tows).toFixed(1)} mm`);
  lines.push(`; lay ${(HEAD.layRate / UNITS_PER_METER).toFixed(1)} m/s, rapid ${(HEAD.rapid / UNITS_PER_METER).toFixed(1)} m/s, compaction ${HEAD.compactionN} N, heater ${HEAD.heaterC} °C`);
  lines.push(`; stack ${p.plies.map((ply) => fmtAngle(ply.angle)).join('/')}, ${p.plies.length} plies, ${towCount} tows, ${towMetres.toFixed(0)} m of tow, cycle ${clock(p.totalTime)}`);
  for (const ply of p.plies) {
    lines.push('');
    lines.push(`PLY ${String(ply.index + 1).padStart(2, '0')}  ANGLE ${fmtAngle(ply.angle)}  COURSES ${ply.courses.length}  TOW ${(ply.towLength / UNITS_PER_METER).toFixed(1)} m  END ${clock(ply.t1)}`);
    for (const c of ply.courses) {
      const at = (u) => [ply.n[0] * 0 + c.origin[0] + ply.d[0] * u, c.origin[1] + ply.d[1] * u];
      const [x0, s0] = at(c.uFrom);
      const on = c.tows.map((tw, i) => (tw ? i + 1 : null)).filter(Boolean);
      // tows that start or stop away from the band's ends are added / cut on the fly
      const events = [];
      c.tows.forEach((tw, i) => {
        if (!tw) return;
        const a = c.sign > 0 ? tw.u0 - c.uFrom : c.uFrom - tw.u1;
        const b = c.sign > 0 ? tw.u1 - c.uFrom : c.uFrom - tw.u0;
        if (a > 0.002) events.push(`ADD T${i + 1}@${toMm(a).toFixed(0)}`);
        if (Math.abs(c.length - b) > 0.002) events.push(`CUT T${i + 1}@${toMm(b).toFixed(0)}`);
      });
      lines.push(
        `  C${String(c.index + 1).padStart(3, '0')} ${c.sign > 0 ? 'FWD' : 'REV'} X${toMm(x0).toFixed(0)} S${toMm(s0).toFixed(0)}` +
        ` L${toMm(c.length).toFixed(0)} TOWS ${on.length === HEAD.tows ? '1-8' : on.join(',')}` +
        (events.length ? `  ${events.join(' ')}` : '') + `  CUT ALL@${toMm(c.length).toFixed(0)}`,
      );
    }
    lines.push(`  INSPECT PLY ${String(ply.index + 1).padStart(2, '0')}`);
  }
  if (p.pickPlace) {
    const pp = p.pickPlace;
    lines.push('');
    lines.push(`TOOLCHANGE T2  PLY GRIPPER  (conformable vacuum gripper, ${toMm(pp.sizeX * 2 + 0.1).toFixed(0)} x ${toMm(pp.sizeS * 2 + 0.1).toFixed(0)} mm)`);
    lines.push(`PICK   PLY ${pp.id}  ${pp.material}  ${toMm(pp.sizeX * 2).toFixed(0)} x ${toMm(pp.sizeS * 2).toFixed(0)} mm  FROM KIT TABLE  VACUUM ON`);
    lines.push(`PLACE  PLY ${pp.id}  X${toMm(pp.x).toFixed(0)} S${toMm(pp.s).toFixed(0)}  CONFORM TO TOOL  VACUUM OFF`);
    lines.push('TOOLCHANGE T1  AFP HEAD');
  }
  lines.push('');
  lines.push('END');
  return lines;
}

/**
 * Build one ply's tows as triangles on the tool (tool-local coordinates, axis X), ordered as the head lays them, so a
 * draw range reveals the ply as it is laid. Returns positions, normals and per-course reveal tables.
 * radius: the ply's surface radius. segLen: subdivision along a tow (they are helices on the cylinder).
 */
export function plyGeometry(ply, radius, toolR, segLen = 0.08) {
  const w = HEAD.towWidth;
  const half = (w * 0.94) / 2; // small gap between tows, as in the real laminate
  const segs = [];
  const courseIndex = [];
  for (const c of ply.courses) {
    const startSeg = segs.length;
    const list = [];
    c.tows.forEach((tw, i) => {
      if (!tw) return;
      const off = (i - (HEAD.tows - 1) / 2) * w;
      const n = Math.max(1, Math.ceil((tw.u1 - tw.u0) / segLen));
      for (let k = 0; k < n; k++) {
        const ua = tw.u0 + ((tw.u1 - tw.u0) * k) / n;
        const ub = tw.u0 + ((tw.u1 - tw.u0) * (k + 1)) / n;
        list.push({ off, ua, ub, key: c.sign > 0 ? ua : -ub });
      }
    });
    list.sort((p, q) => p.key - q.key);
    segs.push(...list);
    courseIndex.push({ start: startSeg, keys: Float32Array.from(list.map((sg) => sg.key)) });
  }
  const pos = new Float32Array(segs.length * 18);
  const nrm = new Float32Array(segs.length * 18);
  const { d, n } = ply;
  let v = 0;
  const put = (x, s) => {
    const phi = Math.PI / 2 + s / toolR;
    const sy = Math.sin(phi);
    const cz = Math.cos(phi);
    pos[v] = x; pos[v + 1] = radius * sy; pos[v + 2] = radius * cz;
    nrm[v] = 0; nrm[v + 1] = sy; nrm[v + 2] = cz;
    v += 3;
  };
  let ci = 0;
  for (const c of ply.courses) {
    const { start } = courseIndex[ci];
    const end = ci + 1 < courseIndex.length ? courseIndex[ci + 1].start : segs.length;
    for (let k = start; k < end; k++) {
      const sg = segs[k];
      const cx = c.origin[0] + n[0] * sg.off;
      const cs = c.origin[1] + n[1] * sg.off;
      const p = (u, side) => [cx + d[0] * u + n[0] * side, cs + d[1] * u + n[1] * side];
      const a0 = p(sg.ua, -half), a1 = p(sg.ua, half), b0 = p(sg.ub, -half), b1 = p(sg.ub, half);
      put(...a0); put(...b0); put(...b1);
      put(...a0); put(...b1); put(...a1);
    }
    ci++;
  }
  return { positions: pos, normals: nrm, courseIndex, segmentCount: segs.length };
}
