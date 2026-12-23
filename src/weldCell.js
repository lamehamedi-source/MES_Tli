// Robot welding cell for battery cell connectors (sample design): a six-axis robot with a resistance spot-welding
// head welds the nickel connector strips onto a cell module held on a fixture table, inside a safety fence with a light
// curtain at the loading side. It plays a weld program generated from the module's weld spots: strip by strip, cell by
// cell, two spots per cell; then a vision check, and the module is unloaded and the next one loaded.
//
// Asset/product split: the cell is factory equipment (robot, weld head, table, fence, controller, camera). The module
// it welds is a product instance (src/products/battery.js) handed to it as the workpiece: the cell takes the weld spots
// from it and tells it how many are welded (api.setWelds).
//
// Built in a bay's local coordinates (floor at y = 0, the aisle toward +Z). Units are the scene's (1 unit = 1.1 m).
import * as THREE from 'three';
import { createSixAxisRobot } from './robot.js';
import { TOP_STRIPS } from './batteryGeometry.js';

const mat = {
  fence: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5, metalness: 0.3 }),
  mesh: new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.6, metalness: 0.4, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
  steel: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.4, metalness: 0.8 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x23272d, roughness: 0.5, metalness: 0.5 }),
  table: new THREE.MeshStandardMaterial({ color: 0x5a6470, roughness: 0.6, metalness: 0.4 }),
  esd: new THREE.MeshStandardMaterial({ color: 0x2c4f7c, roughness: 0.9 }),
  head: new THREE.MeshStandardMaterial({ color: 0x3d6fb6, roughness: 0.4, metalness: 0.4 }),
  copper: new THREE.MeshStandardMaterial({ color: 0xb87333, roughness: 0.3, metalness: 1 }),
  cabinet: new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.5, metalness: 0.2 }),
  curtain: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4, metalness: 0.3, emissive: 0x30ff60, emissiveIntensity: 0.6 }),
  spark: new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.95 }),
  screen: new THREE.MeshBasicMaterial({ color: 0x1d6fd1 }),
};
const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };
const cyl = (r, h, m, x = 0, y = 0, z = 0, seg = 16) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); c.position.set(x, y, z); return c; };
const smooth = (u) => u * u * (3 - 2 * u);

// layout (bay-local units)
const TABLE = new THREE.Vector3(0, 0.78, -0.35); // fixture top, where the module stands
const ROBOT_AT = new THREE.Vector3(0, 0, -1.45);
const PEDESTAL = 0.42;
const ROBOT_SCALE = 0.5; // a small robot (about 1.4 m reach)
const TIP = 0.3; // electrode tips below the flange, robot-model metres
const LIFT = 0.06; // units above a spot between welds

// timing (s of program time)
const T = { load: 5, home: 1.5, toStrip: 0.9, toCell: 0.45, toSpot: 0.22, down: 0.16, weld: 0.14, up: 0.14, inspect: 4, unload: 4 };
const WELD = { currentKA: 1.9, pulseMs: 4, forceN: 30 };

/** The spot-welding head, in the flange frame (robot-model metres): +Y away from the flange. */
function weldHead() {
  const g = new THREE.Group();
  g.add(cyl(0.06, 0.04, mat.dark, 0, 0.02, 0, 24));
  g.add(box(0.12, 0.16, 0.1, mat.head, 0, 0.12, 0));
  g.add(box(0.05, 0.06, 0.14, mat.dark, 0, 0.12, 0.09)); // transformer
  for (const x of [-0.012, 0.012]) {
    g.add(cyl(0.008, 0.1, mat.copper, x, 0.245, 0, 10));
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.012, 10), mat.copper);
    tip.rotation.x = Math.PI;
    tip.position.set(x, TIP - 0.006, 0);
    g.add(tip);
  }
  return g;
}

/** The weld program for the module's spots: the timeline and the listing. */
export function weldProgram(spots) {
  const timeline = [];
  let t = 0;
  const add = (type, dur, extra = {}) => { timeline.push({ type, t0: t, t1: t + dur, ...extra }); t += dur; };
  add('load', T.load);
  add('home', T.home);
  let prev = null;
  spots.forEach((s, i) => {
    const travel = !prev ? T.toStrip : prev.strip !== s.strip ? T.toStrip : prev.group !== s.group || prev.parallel !== s.parallel ? T.toCell : T.toSpot;
    add('move', travel, { i, from: prev ? i - 1 : null });
    add('down', T.down, { i });
    add('weld', T.weld, { i });
    add('up', T.up, { i });
    prev = s;
  });
  add('inspect', T.inspect);
  add('unload', T.unload);
  const pad = (n) => String(n).padStart(3, '0');
  const mm = (v) => (v * 1000).toFixed(1);
  const listing = [
    '; WELD PROGRAM VT-MOD-10S3P-TOP (sample)',
    `; Cell module 10S3P, 21700 cells; ${TOP_STRIPS.length} top strips, ${spots.length} spots`,
    `; Resistance spot weld: ${WELD.currentKA} kA, ${WELD.pulseMs} ms pulse, ${WELD.forceN} N electrode force`,
    'N010 LOAD MODULE ; light curtain clear, fixture clamps closed',
    'N020 MOVE P_HOME',
  ];
  let n = 30;
  TOP_STRIPS.forEach((st, si) => {
    listing.push(`; strip ${st.id}${st.terminal ? ` (${st.terminal} terminal)` : ''}: groups ${st.groups.map((g) => g + 1).join(' + ')}`);
    spots.forEach((s, k) => {
      if (s.strip !== si) return;
      listing.push(`N${pad(n)} SPOT ${st.id} G${s.group + 1}C${s.parallel + 1} X${mm(s.pos.x)} Z${mm(s.pos.z)} ; spot ${k + 1}`);
      n += 10;
    });
  });
  listing.push(`N${pad(n)} VISION CHECK ; strip position, spot marks`, `N${pad(n + 10)} MOVE P_HOME`, `N${pad(n + 20)} UNLOAD MODULE`, `; cycle ${t.toFixed(0)} s`);
  return { timeline, totalTime: t, listing, spots };
}

/**
 * workpiece: a product instance of ebike.cell-module (its api gives the spots and shows the welds).
 */
export function createWeldCell(workpiece) {
  const group = new THREE.Group();
  const spots = workpiece.api.spots;
  const program = weldProgram(spots);

  // ---- fence with a light curtain at the front opening ----
  const X0 = -2.2, X1 = 2.2, Z0 = -2.6, Z1 = 0.55, H = 1.9;
  const posts = [[X0, Z0], [0, Z0], [X1, Z0], [X0, Z1], [X1, Z1], [X0, (Z0 + Z1) / 2], [X1, (Z0 + Z1) / 2], [-0.7, Z1], [0.7, Z1]];
  for (const [x, z] of posts) group.add(box(0.06, H, 0.06, mat.fence, x, H / 2, z));
  const panel = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const p = box(len, H - 0.25, 0.01, mat.mesh, (x0 + x1) / 2, 0.15 + (H - 0.25) / 2, (z0 + z1) / 2);
    p.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    group.add(p);
    const rail = box(len, 0.04, 0.04, mat.fence, (x0 + x1) / 2, H, (z0 + z1) / 2);
    rail.rotation.y = p.rotation.y;
    group.add(rail);
  };
  panel(X0, Z0, X1, Z0);
  panel(X0, Z0, X0, Z1);
  panel(X1, Z0, X1, Z1);
  panel(X0, Z1, -0.7, Z1);
  panel(0.7, Z1, X1, Z1);
  for (const x of [-0.7, 0.7]) group.add(box(0.05, 1.5, 0.05, mat.curtain, x, 0.85, Z1 + 0.05));

  // ---- fixture table, controller, vision camera ----
  group.add(box(1.0, 0.04, 0.75, mat.table, TABLE.x, TABLE.y - 0.07, TABLE.z));
  for (const sx of [-0.45, 0.45]) for (const sz of [-0.32, 0.32]) group.add(box(0.05, TABLE.y - 0.09, 0.05, mat.steel, TABLE.x + sx, (TABLE.y - 0.09) / 2, TABLE.z + sz));
  group.add(box(0.5, 0.03, 0.4, mat.esd, TABLE.x, TABLE.y - 0.035, TABLE.z));
  for (const sx of [-0.15, 0.15]) group.add(box(0.03, 0.04, 0.12, mat.dark, TABLE.x + sx, TABLE.y - 0.01, TABLE.z)); // clamps
  const cabinet = box(0.6, 1.6, 0.45, mat.cabinet, 1.55, 0.8, -2.2);
  const hmi = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2), mat.screen);
  hmi.position.set(1.55, 1.25, -1.97);
  group.add(cabinet, hmi);
  group.add(box(0.04, 1.5, 0.04, mat.steel, -0.6, 0.75 + 0.5, TABLE.z - 0.3), box(0.6, 0.04, 0.04, mat.steel, -0.3, 2.0, TABLE.z - 0.3));
  group.add(box(0.08, 0.08, 0.12, mat.dark, 0, 1.94, TABLE.z - 0.3)); // camera over the table

  // ---- robot on its pedestal ----
  group.add(box(0.5, PEDESTAL, 0.5, mat.cabinet, ROBOT_AT.x, PEDESTAL / 2, ROBOT_AT.z));
  const head = weldHead();
  const robot = createSixAxisRobot({ tool: head, tcpLocal: new THREE.Vector3(0, TIP, 0), livery: 'white' });
  robot.root.scale.setScalar(ROBOT_SCALE);
  robot.root.position.set(ROBOT_AT.x, PEDESTAL, ROBOT_AT.z);
  group.add(robot.root);
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), mat.spark);
  spark.visible = false;
  group.add(spark);

  // ---- the workpiece on the fixture ----
  const holder = new THREE.Group();
  holder.position.copy(TABLE);
  holder.rotation.y = Math.PI / 2; // module length across the table, toward the robot
  holder.add(workpiece.object);
  group.add(holder);

  // targets: spot positions in the cell's frame
  const spotLocal = (i) => {
    const p = spots[i].pos.clone();
    workpiece.api.moduleFrame.updateWorldMatrix(true, false);
    group.updateWorldMatrix(true, false);
    return group.worldToLocal(workpiece.api.moduleFrame.localToWorld(p));
  };
  const homeLocal = TABLE.clone().add(new THREE.Vector3(0, 0.35, -0.25));

  const status = { phase: 'idle', strip: null, spot: 0, spots: spots.length, programTime: 0, totalTime: program.totalTime, welding: false };
  const targetQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1)));
  const target = new THREE.Vector3();
  let primed = false;
  let clock = 0;
  let lastT = null;
  let speed = 3;
  const stepAt = (tau) => program.timeline.find((s) => tau >= s.t0 && tau < s.t1) ?? program.timeline.at(-1);

  function update(t) {
    if (lastT !== null) clock += Math.max(0, t - lastT) * speed;
    lastT = t;
    const tau = clock % program.totalTime;
    const step = stepAt(tau);
    const u = THREE.MathUtils.clamp((tau - step.t0) / (step.t1 - step.t0), 0, 1);
    let tcp;
    let welded = 0;
    spark.visible = false;
    status.welding = false;
    holder.position.z = TABLE.z;
    workpiece.object.visible = true;
    switch (step.type) {
      case 'load':
        holder.position.z = TABLE.z + 0.9 * (1 - smooth(u));
        tcp = homeLocal.clone();
        status.phase = 'loading the next module';
        break;
      case 'home':
        tcp = homeLocal.clone().lerp(spotLocal(0).add(new THREE.Vector3(0, LIFT, 0)), smooth(u));
        status.phase = 'moving to the first strip';
        break;
      case 'move': {
        const to = spotLocal(step.i).add(new THREE.Vector3(0, LIFT, 0));
        const from = step.from === null ? homeLocal.clone() : spotLocal(step.from).add(new THREE.Vector3(0, LIFT, 0));
        tcp = from.lerp(to, smooth(u));
        welded = step.i;
        status.phase = 'moving';
        break;
      }
      case 'down': case 'weld': case 'up': {
        const s = spotLocal(step.i);
        const h = step.type === 'down' ? LIFT * (1 - smooth(u)) : step.type === 'up' ? LIFT * smooth(u) : 0;
        tcp = s.clone().add(new THREE.Vector3(0, h, 0));
        welded = step.type === 'down' ? step.i : step.i + 1;
        if (step.type === 'weld') {
          spark.visible = true;
          spark.position.copy(s);
          spark.scale.setScalar(0.6 + Math.random() * 0.9);
          status.welding = true;
        }
        status.phase = step.type === 'weld' ? 'welding' : step.type === 'down' ? 'electrodes down' : 'electrodes up';
        break;
      }
      case 'inspect':
        tcp = spotLocal(spots.length - 1).add(new THREE.Vector3(0, LIFT, 0)).lerp(homeLocal, smooth(u));
        welded = spots.length;
        status.phase = 'vision check of the welds';
        break;
      default: // unload
        tcp = homeLocal.clone();
        welded = spots.length;
        holder.position.z = TABLE.z + 0.9 * smooth(u);
        if (u > 0.95) workpiece.object.visible = false;
        status.phase = 'unloading the welded module';
    }
    workpiece.api.setWelds(welded);
    const cur = spots[Math.min(welded, spots.length - 1)];
    status.spot = welded;
    status.strip = step.type === 'load' || step.type === 'home' ? null : TOP_STRIPS[cur.strip].id;
    status.cell = `G${cur.group + 1}C${cur.parallel + 1}`;
    status.programTime = tau;

    target.copy(tcp);
    group.localToWorld(target);
    if (!primed) {
      robot.setJoints([0, -0.3, 0.9, 0, 0.9, 0]);
      robot.solveIK(target, targetQ, 120);
      primed = true;
    }
    let err = robot.solveIK(target, targetQ, 6);
    if (err > 0.002) err = robot.solveIK(target, targetQ, 16);
    status.ikError = err;
  }

  const clockText = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const summary = TOP_STRIPS.map((st, si) => `Strip ${st.id}${st.terminal ? ` (${st.terminal})` : ''}: groups ${st.groups.map((g) => g + 1).join(' + ')}, ${spots.filter((x) => x.strip === si).length} spots`);
  /** For the details panel: the build state now, and the program's strips. */
  function describe() {
    const st = status;
    const where = st.strip ? `strip ${st.strip} · spot ${st.spot}/${st.spots} · ` : '';
    return { buildStage: `${where}${st.phase} · ${clockText(st.programTime)} / ${clockText(st.totalTime)}`, details: summary };
  }

  return { group, update, status, program, describe, ready: robot.ready, setSpeed(v) { speed = v; } };
}
