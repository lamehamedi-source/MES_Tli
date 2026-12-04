// Robot-based automated fibre placement (AFP) cell, of the kind Coriolis Composites builds: an industrial robot
// carrying a fibre placement head, on a linear rail, beside a positioner that turns a curved layup tool. Here it lays
// up an inlet fixed-structure panel (a curved segment of the inlet barrel) course by course.
//
// Built in a bay's local coordinates (floor at FLOOR_Y, the bay centred on x = 0, the line's aisle toward +Z).
// Units are the scene's (1 unit ≈ 1.1 m). The motion is a simplified layup cycle: approach, lay a course along the
// tool, retract, index the positioner to the next course; the robot arm follows the head by inverse kinematics.
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;

const mat = {
  robot: new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.45, metalness: 0.2 }),
  joint: new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.5, metalness: 0.5 }),
  head: new THREE.MeshStandardMaterial({ color: 0x3d6fb6, roughness: 0.4, metalness: 0.4 }),
  rail: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.4, metalness: 0.8 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5, metalness: 0.3 }),
  tool: new THREE.MeshStandardMaterial({ color: 0x9aa7b4, roughness: 0.3, metalness: 0.85, side: THREE.DoubleSide }),
  ply: new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide }),
  roller: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 }),
  spool: new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.6, metalness: 0.2 }),
};

// Cell layout (bay-local units)
const TOOL_Z = -0.8;           // positioner axis, along X (toward the back of the bay)
const AXIS_Y_ABOVE_FLOOR = 0.9;
const TOOL_R = 1.0;            // tool surface radius (the inlet barrel's curvature)
const TOOL_L = 1.8;            // tool length along the axis
const ARC_START = deg(35);     // the panel spans 110° of the barrel, centred on the top
const ARC_LEN = deg(110);
const COURSES = 12;            // courses of tows across the panel
const RAIL_Z = 1.3;            // robot rail at the front, the robot reaching back over the tool
const RAIL_LEN = 3.6;
const L1 = 1.45;               // upper arm
const L2 = 1.35;               // forearm
const HEAD_LEN = 0.45;         // wrist to roller

// Cycle timing (seconds of line time)
const T_APPROACH = 0.5;
const T_LAY = 2.5;
const T_RETRACT = 0.5;
const T_INDEX = 0.7;
const T_COURSE = T_APPROACH + T_LAY + T_RETRACT + T_INDEX;
const T_UNLOAD = 4; // the finished panel waits, then a fresh tool cycle starts
const T_CYCLE = COURSES * T_COURSE + T_UNLOAD;

const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
const at = (obj, x, y, z) => { obj.position.set(x, y, z); return obj; };
const turned = (obj, x, y, z) => { obj.rotation.set(x, y, z); return obj; };
const cyl = (r, h, m, seg = 24) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m);

// A segment of a cylinder whose axis is X: points at angle θ have y = r·sinθ, z = r·cosθ (θ = 90° is the top).
function arcSurface(r, length, thetaStart, thetaLength, segments = 32) {
  const g = new THREE.CylinderGeometry(r, r, length, segments, 1, true, thetaStart, thetaLength);
  g.rotateZ(Math.PI / 2);
  return g;
}

export function createAfpCell(floorY) {
  const group = new THREE.Group();
  const axisY = floorY + AXIS_Y_ABOVE_FLOOR;

  // ---- positioner: headstock, tailstock and the turning layup tool ----
  for (const sx of [-1, 1]) {
    const stock = box(0.35, AXIS_Y_ABOVE_FLOOR + 0.15, 0.6, mat.yellow);
    stock.position.set(sx * (TOOL_L / 2 + 0.3), floorY + (AXIS_Y_ABOVE_FLOOR + 0.15) / 2, TOOL_Z);
    group.add(stock);
  }
  group.add(at(box(TOOL_L + 0.95, 0.08, 0.9, mat.rail), 0, floorY + 0.04, TOOL_Z));

  const tool = new THREE.Group();
  tool.position.set(0, axisY, TOOL_Z);
  group.add(tool);
  const shaft = cyl(0.07, TOOL_L + 0.6, mat.joint);
  shaft.rotation.z = Math.PI / 2;
  tool.add(shaft);
  tool.add(new THREE.Mesh(arcSurface(TOOL_R, TOOL_L, ARC_START - deg(6), ARC_LEN + deg(12), 48), mat.tool));
  // egg-crate support ribs from the shaft to the tool face
  for (const x of [-TOOL_L / 2 + 0.05, -TOOL_L / 6, TOOL_L / 6, TOOL_L / 2 - 0.05]) {
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(TOOL_R - 0.01, TOOL_R - 0.01, 0.04, 24, 1, false, ARC_START - deg(6), ARC_LEN + deg(12)), mat.tool);
    rib.rotation.z = Math.PI / 2;
    rib.position.x = x;
    tool.add(rib);
  }
  // one carbon strip per course, grown along the tool as the head lays it
  const dTheta = ARC_LEN / COURSES;
  const strips = [];
  for (let k = 0; k < COURSES; k++) {
    const strip = new THREE.Mesh(arcSurface(TOOL_R + 0.012, TOOL_L - 0.1, ARC_START + k * dTheta, dTheta * 1.02, 4), mat.ply);
    strip.visible = false;
    tool.add(strip);
    strips.push(strip);
  }

  // ---- linear rail and carriage ----
  const rail = box(RAIL_LEN + 0.6, 0.12, 0.7, mat.rail);
  rail.position.set(0, floorY + 0.06, RAIL_Z);
  group.add(rail);
  for (const sz of [-0.25, 0.25]) {
    const track = box(RAIL_LEN + 0.6, 0.04, 0.06, mat.joint);
    track.position.set(0, floorY + 0.14, RAIL_Z + sz);
    group.add(track);
  }
  const carriage = new THREE.Group();
  carriage.position.set(0, floorY + 0.16, RAIL_Z);
  group.add(carriage);
  carriage.add(at(box(0.9, 0.1, 0.8, mat.joint), 0, 0.05, 0));

  // ---- robot: base, turret (yaw), upper arm, forearm, wrist, AFP head ----
  const base = cyl(0.3, 0.35, mat.robot);
  base.position.y = 0.1 + 0.175;
  carriage.add(base);
  const turret = new THREE.Group();
  turret.position.y = 0.1 + 0.35;
  carriage.add(turret);
  turret.add(at(box(0.5, 0.3, 0.5, mat.robot), 0, 0.15, 0));
  const shoulderH = 0.3;
  const shoulder = new THREE.Group();
  shoulder.position.y = shoulderH;
  turret.add(shoulder);
  shoulder.add(turned(cyl(0.17, 0.5, mat.joint), Math.PI / 2, 0, 0));
  const upper = box(L1, 0.24, 0.26, mat.robot);
  upper.position.x = L1 / 2;
  shoulder.add(upper);
  const elbow = new THREE.Group();
  elbow.position.x = L1;
  shoulder.add(elbow);
  elbow.add(turned(cyl(0.14, 0.4, mat.joint), Math.PI / 2, 0, 0));
  const fore = box(L2, 0.18, 0.2, mat.robot);
  fore.position.x = L2 / 2;
  elbow.add(fore);
  // tow creel (spools) on the forearm, feeding the head
  for (const sx of [0.25, 0.55]) for (const sz of [-0.16, 0.16]) {
    const spool = cyl(0.08, 0.07, mat.spool, 16);
    spool.rotation.x = Math.PI / 2;
    spool.position.set(sx, 0.17, sz);
    elbow.add(spool);
  }
  const wrist = new THREE.Group();
  wrist.position.x = L2;
  elbow.add(wrist);
  wrist.add(turned(cyl(0.1, 0.26, mat.joint), Math.PI / 2, 0, 0));
  // the head runs along local +X (pointing at the tool), with the compaction roller across its tip
  const head = box(HEAD_LEN - 0.08, 0.26, 0.3, mat.head);
  head.position.x = (HEAD_LEN - 0.08) / 2;
  wrist.add(head);
  const roller = cyl(0.05, 0.3, mat.roller, 16);
  roller.rotation.x = Math.PI / 2;
  roller.position.x = HEAD_LEN - 0.05;
  wrist.add(roller);

  // ---- motion ----
  const shoulderWorld = () => floorY + 0.16 + 0.1 + 0.35 + shoulderH; // shoulder height in bay coordinates
  const target = new THREE.Vector3();

  // place the roller tip at `target` (bay coordinates) with the head pointing straight down
  function reach() {
    carriage.position.x = THREE.MathUtils.clamp(target.x, -RAIL_LEN / 2, RAIL_LEN / 2);
    const wx = target.x - carriage.position.x;
    const wz = target.z - RAIL_Z;
    const wy = target.y + HEAD_LEN - shoulderWorld();
    turret.rotation.y = Math.atan2(-wz, wx);
    const d = Math.hypot(wx, wz);
    const reachLen = Math.min(Math.hypot(d, wy), L1 + L2 - 1e-3);
    const cosE = THREE.MathUtils.clamp((reachLen * reachLen - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
    const e = Math.acos(cosE);
    const s = Math.atan2(wy, d) + Math.atan2(L2 * Math.sin(e), L1 + L2 * Math.cos(e));
    shoulder.rotation.z = s;
    elbow.rotation.z = -e;
    wrist.rotation.z = -Math.PI / 2 - (s - e);
  }

  const courseAngle = (k) => ARC_START + (k + 0.5) * dTheta;
  const smooth = (u) => u * u * (3 - 2 * u);
  const status = { course: 0, phase: 'idle', progress: 0 };

  function update(t) {
    const u = ((t % T_CYCLE) + T_CYCLE) % T_CYCLE;
    const topY = axisY + TOOL_R + 0.02;
    const k = Math.min(COURSES - 1, Math.floor(u / T_COURSE));
    const c = u - k * T_COURSE;
    const unloading = u >= COURSES * T_COURSE;
    const dir = k % 2 === 0 ? 1 : -1; // alternate the laying direction
    const xStart = -dir * (TOOL_L / 2 - 0.05);
    const xEnd = dir * (TOOL_L / 2 - 0.05);

    // the positioner turns the current course to the top, so the head always lays straight down
    let angle = courseAngle(k);
    if (!unloading && c > T_APPROACH + T_LAY + T_RETRACT && k < COURSES - 1) {
      angle += dTheta * smooth((c - T_APPROACH - T_LAY - T_RETRACT) / T_INDEX);
    }
    tool.rotation.x = (unloading ? deg(90) : angle) - deg(90);

    // carbon on the tool: every course before this one, plus this one as far as it has been laid
    for (let i = 0; i < COURSES; i++) {
      const strip = strips[i];
      let p = 0;
      if (unloading || i < k) p = 1;
      else if (i === k) p = c < T_APPROACH ? 0 : Math.min(1, (c - T_APPROACH) / T_LAY);
      strip.visible = p > 0;
      strip.scale.x = Math.max(p, 1e-3);
      const sDir = i % 2 === 0 ? 1 : -1;
      strip.position.x = -sDir * ((TOOL_L - 0.1) / 2) * (1 - p);
    }

    if (unloading) {
      target.set(0, topY + 0.6, TOOL_Z + 0.4);
      status.phase = 'panel complete';
    } else if (c < T_APPROACH) {
      target.set(xStart, topY + 0.35 * (1 - smooth(c / T_APPROACH)), TOOL_Z);
      status.phase = 'approach';
    } else if (c < T_APPROACH + T_LAY) {
      const p = (c - T_APPROACH) / T_LAY;
      target.set(THREE.MathUtils.lerp(xStart, xEnd, p), topY, TOOL_Z);
      status.phase = 'laying';
    } else if (c < T_APPROACH + T_LAY + T_RETRACT) {
      target.set(xEnd, topY + 0.35 * smooth((c - T_APPROACH - T_LAY) / T_RETRACT), TOOL_Z);
      status.phase = 'retract';
    } else {
      target.set(xEnd, topY + 0.35, TOOL_Z);
      status.phase = 'index';
    }
    reach();
    status.course = unloading ? COURSES : k + 1;
    status.progress = Math.min(1, u / (COURSES * T_COURSE));
  }

  update(0);
  return { group, update, status, courses: COURSES };
}
