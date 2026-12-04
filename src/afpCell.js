// Robot-based automated fibre placement (AFP) cell, of the kind Coriolis Composites builds: a six-axis industrial
// robot carrying an 8-tow fibre placement head, on a linear rail, beside a positioner that turns a curved layup
// tool. It plays a generated AFP program (src/afpProgram.js) for an inlet fixed-structure panel: an 8-ply
// quasi-isotropic stack, course by course, with tows added and cut at each ply's boundary.
//
// Coordinated motion, as on the real cell: the positioner turns the tool so the head's contact point stays on top,
// the rail carries the robot along the tool, and the robot (inverse kinematics) holds the head normal to the surface
// and aligned with the fibre direction.
//
// Built in a bay's local coordinates (floor at FLOOR_Y, the aisle toward +Z). Units are the scene's (1 unit ≈ 1.1 m).
import * as THREE from 'three';
import { createSixAxisRobot } from './robot.js';
import { generateProgram, panelOutline, plyGeometry, HEAD } from './afpProgram.js';

const deg = THREE.MathUtils.degToRad;

const mat = {
  head: new THREE.MeshStandardMaterial({ color: 0x3d6fb6, roughness: 0.4, metalness: 0.4 }),
  headDark: new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.5, metalness: 0.5 }),
  heater: new THREE.MeshStandardMaterial({ color: 0x331100, emissive: 0xff5a1a, emissiveIntensity: 0 }),
  rail: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.4, metalness: 0.8 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.5, metalness: 0.5 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5, metalness: 0.3 }),
  tool: new THREE.MeshStandardMaterial({ color: 0x9aa7b4, roughness: 0.3, metalness: 0.85, side: THREE.DoubleSide }),
  roller: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 }),
  spool: new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.6, metalness: 0.2 }),
  shell: new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.4, metalness: 0.15 }),
  cabinet: new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.5, metalness: 0.2 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9fc3d8, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.35, depthWrite: false }),
  feed: new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.6, metalness: 0.1 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x1f5fa8, roughness: 0.45, metalness: 0.3 }),
};
// Each ply's carbon, with a slight difference between orientations so the plies read apart.
const plyMaterial = (angle) => new THREE.MeshStandardMaterial({
  color: { 45: 0x23252a, [-45]: 0x1b1c20, 0: 0x2b2d33, 90: 0x17181b }[angle] ?? 0x202226,
  roughness: 0.42, metalness: 0.25, side: THREE.DoubleSide,
});

// Cell layout (bay-local units)
const TOOL_Z = -0.8;           // positioner axis, along X, toward the back of the bay
const AXIS_Y_ABOVE_FLOOR = 0.9;
const TOOL_R = 1.0;            // tool surface radius (the inlet barrel's curvature)
const TOOL_L = 1.9;            // tool length along the axis
const RAIL_Z = 0.75;           // robot rail in front of the positioner
const RAIL_LEN = 5.2;           // linear axis along the bay (Coriolis cells run long tracks)
const ROBOT_SCALE = 1.0;       // scene units per robot-model metre (a heavy-payload robot, ~2.8 m reach here)
const PEDESTAL = 0.6;          // riser under the robot, so the wrist works the top of the tool without hitting its limit
const PLY_STEP = 0.003;        // radial step per ply (exaggerated so the plies show)
const HOLD = 6;                // s, the finished panel waits before the next cycle

// Panel: 8-ply quasi-isotropic stack, 0° along the tool axis; inner plies drop off toward the edges.
const STACK = [45, -45, 0, 90, 90, 0, -45, 45];
const INSET = [0, 0.02, 0.05, 0.08, 0.08, 0.05, 0.02, 0];

const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
const cyl = (r, h, m, seg = 24) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m);

// A segment of a cylinder whose axis is X: points at angle θ have y = r·sinθ, z = r·cosθ (θ = 90° is the top).
function arcSurface(r, length, thetaStart, thetaLength, segments = 32) {
  const g = new THREE.CylinderGeometry(r, r, length, segments, 1, true, thetaStart, thetaLength);
  g.rotateZ(Math.PI / 2);
  return g;
}

// The AFP head, in the robot flange frame (robot-model metres): +Y away from the flange toward the tool, +Z the
// direction of travel, the compaction roller across the tows. A compact head on a quick-change plate, fed by a
// flexible tow bundle entering at its back. Returns the head, its TCP (bottom of the roller) and the feed inlet.
function afpHead() {
  const g = new THREE.Group();
  // quick-change interface: robot-side plate and the head's coupling ring
  const plate = cyl(0.12, 0.04, mat.headDark);
  plate.position.y = 0.02;
  g.add(plate);
  const ring = cyl(0.1, 0.04, mat.accent);
  ring.position.y = 0.06;
  g.add(ring);
  // compact body, light shell
  const body = box(0.24, 0.3, 0.3, mat.shell);
  body.position.set(0, 0.23, -0.02);
  g.add(body);
  const band = box(0.245, 0.04, 0.305, mat.accent);
  band.position.set(0, 0.16, -0.02);
  g.add(band);
  // tow inlet at the back, where the feed bundle arrives
  const inlet = cyl(0.045, 0.12, mat.headDark, 16);
  inlet.rotation.x = deg(60);
  inlet.position.set(0, 0.16, -0.2);
  g.add(inlet);
  // cutters and the compaction roller at the nose
  const nose = box(0.17, 0.12, 0.14, mat.headDark);
  nose.position.set(0, 0.44, 0.03);
  g.add(nose);
  const roller = cyl(0.05, 0.13, mat.roller, 20);
  roller.rotation.z = Math.PI / 2;
  roller.position.set(0, 0.56, 0.06);
  g.add(roller);
  // heater (glows while laying), just ahead of the roller
  const heater = box(0.14, 0.05, 0.06, mat.heater);
  heater.position.set(0, 0.55, 0.14);
  g.add(heater);
  return { head: g, tcp: new THREE.Vector3(0, 0.61, 0.06), feedInlet: new THREE.Vector3(0, 0.12, -0.25), heater };
}

export function createAfpCell(floorY) {
  const group = new THREE.Group();
  const axisY = floorY + AXIS_Y_ABOVE_FLOOR;

  // ---- the program ----
  const program = generateProgram({
    plies: STACK.map((angle, i) => ({ angle, outline: panelOutline(0.8, 0.92, 0.22, INSET[i]) })),
  });
  const cycle = program.totalTime + HOLD;

  // ---- positioner: headstock, tailstock and the turning layup tool ----
  for (const sx of [-1, 1]) {
    const stock = box(0.35, AXIS_Y_ABOVE_FLOOR + 0.15, 0.6, mat.yellow);
    stock.position.set(sx * (TOOL_L / 2 + 0.3), floorY + (AXIS_Y_ABOVE_FLOOR + 0.15) / 2, TOOL_Z);
    group.add(stock);
  }
  const plinth = box(TOOL_L + 0.95, 0.08, 0.9, mat.rail);
  plinth.position.set(0, floorY + 0.04, TOOL_Z);
  group.add(plinth);

  const tool = new THREE.Group();
  tool.position.set(0, axisY, TOOL_Z);
  group.add(tool);
  const shaft = cyl(0.07, TOOL_L + 0.6, mat.dark);
  shaft.rotation.z = Math.PI / 2;
  tool.add(shaft);
  tool.add(new THREE.Mesh(arcSurface(TOOL_R, TOOL_L, deg(25), deg(130), 64), mat.tool));
  for (const x of [-TOOL_L / 2 + 0.05, -TOOL_L / 6, TOOL_L / 6, TOOL_L / 2 - 0.05]) {
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(TOOL_R - 0.01, TOOL_R - 0.01, 0.04, 24, 1, false, deg(25), deg(130)), mat.tool);
    rib.rotation.z = Math.PI / 2;
    rib.position.x = x;
    tool.add(rib);
  }

  // ---- the laminate: every tow of every ply, revealed in the order the head lays it ----
  const plies = program.plies.map((ply, i) => {
    const g = plyGeometry(ply, TOOL_R + PLY_STEP * (i + 1), TOOL_R);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
    geo.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(geo, plyMaterial(ply.angle));
    mesh.frustumCulled = false;
    tool.add(mesh);
    return { mesh, geo, ...g };
  });

  // ---- linear rail, carriage and robot ----
  const rail = box(RAIL_LEN + 0.6, 0.12, 0.8, mat.rail);
  rail.position.set(0, floorY + 0.06, RAIL_Z);
  group.add(rail);
  for (const sz of [-0.28, 0.28]) {
    const track = box(RAIL_LEN + 0.6, 0.04, 0.06, mat.dark);
    track.position.set(0, floorY + 0.14, RAIL_Z + sz);
    group.add(track);
  }
  // cable chain trough along the aisle side of the track
  const trough = box(RAIL_LEN + 0.6, 0.16, 0.2, mat.dark);
  trough.position.set(0, floorY + 0.08, RAIL_Z + 0.55);
  group.add(trough);

  // rail car: the robot on its riser and the creel cabinet travel together
  const carriage = new THREE.Group();
  carriage.position.set(0, floorY + 0.16, RAIL_Z);
  group.add(carriage);
  const car = box(2.1, 0.12, 0.95, mat.dark);
  car.position.set(-0.5, 0.06, 0);
  carriage.add(car);
  const riser = box(0.7, PEDESTAL, 0.7, mat.shell);
  riser.position.y = 0.12 + PEDESTAL / 2;
  carriage.add(riser);
  const riserBand = box(0.71, 0.06, 0.71, mat.accent);
  riserBand.position.y = 0.12 + PEDESTAL - 0.05;
  carriage.add(riserBand);

  // creel cabinet (climate-controlled for prepreg tows), reachable from the floor; spools behind a window
  const creel = new THREE.Group();
  creel.position.set(-1.1, 0.12, 0);
  carriage.add(creel);
  const cab = box(0.75, 1.35, 0.8, mat.cabinet);
  cab.position.y = 0.675;
  creel.add(cab);
  const cooler = box(0.6, 0.18, 0.6, mat.shell);
  cooler.position.y = 1.44;
  creel.add(cooler);
  const creelWindow = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 1.05), mat.glass);
  creelWindow.position.set(0, 0.7, 0.401);
  creel.add(creelWindow);
  for (let i = 0; i < 8; i++) {
    const sp = cyl(0.09, 0.07, mat.spool, 18);
    sp.rotation.x = Math.PI / 2;
    sp.position.set(i % 2 ? 0.13 : -0.13, 0.3 + Math.floor(i / 2) * 0.24, 0.3);
    creel.add(sp);
  }
  const outlet = cyl(0.05, 0.14, mat.headDark, 12);
  outlet.position.set(0.2, 1.42, 0);
  creel.add(outlet);
  const creelOutlet = new THREE.Object3D();
  creelOutlet.position.set(0.2, 1.5, 0);
  creel.add(creelOutlet);

  const { head, tcp, feedInlet, heater } = afpHead();
  const heaterMat = heater.material;
  const robot = createSixAxisRobot({ tool: head, tcpLocal: tcp, livery: 'white' });
  robot.root.scale.setScalar(ROBOT_SCALE);
  robot.root.position.y = 0.12 + PEDESTAL;
  carriage.add(robot.root);
  const inletPoint = new THREE.Object3D();
  inletPoint.position.copy(feedInlet);
  robot.links.tool.add(inletPoint);

  // head docking station with a spare head, for automatic head changes
  const dock = new THREE.Group();
  dock.position.set(-2.45, floorY, -1.35);
  group.add(dock);
  const stand = box(0.5, 0.9, 0.5, mat.shell);
  stand.position.y = 0.45;
  dock.add(stand);
  const cradle = box(0.56, 0.06, 0.56, mat.accent);
  cradle.position.y = 0.93;
  dock.add(cradle);
  const spare = afpHead().head;
  spare.rotation.x = Math.PI; // stored nose-down, coupling up
  spare.position.y = 0.96 + 0.6;
  dock.add(spare);

  // flexible tow feed bundle from the creel along the arm to the head, rebuilt as the arm moves
  const feed = new THREE.Mesh(new THREE.BufferGeometry(), mat.feed);
  feed.frustumCulled = false;
  group.add(feed);
  const wp = (obj, dy = 0) => group.worldToLocal(obj.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(0, dy, 0));
  function updateFeed() {
    const a = wp(creelOutlet);
    const pts = [
      a,
      a.clone().add(new THREE.Vector3(0.15, 0.35, 0)),
      wp(robot.links.shoulder, 0.35),
      wp(robot.links.elbow, 0.25),
      wp(robot.links.wristRot, 0.2),
      wp(inletPoint),
    ];
    feed.geometry.dispose();
    feed.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 64, 0.03, 8, false);
  }

  // Turn the robot base so its arm reaches toward the tool (-Z), from where the arm points at zero joints.
  group.updateMatrixWorld(true);
  robot.setJoints([0, 0, 0, 0, 0, 0]);
  {
    const b = robot.root.getWorldPosition(new THREE.Vector3());
    const tp = robot.tcp.getWorldPosition(new THREE.Vector3());
    // heading measured from +Z toward +X; turn it to point along -Z
    robot.root.rotation.y = Math.PI - Math.atan2(tp.x - b.x, tp.z - b.z);
  }

  // ---- motion ----
  const target = new THREE.Vector3();
  const targetQ = new THREE.Quaternion();
  const basis = new THREE.Matrix4();
  const ax = new THREE.Vector3();
  const ay = new THREE.Vector3(0, -1, 0); // head points straight down at the tool's top
  const az = new THREE.Vector3();
  let primed = false;
  const status = { ply: 0, angle: STACK[0], course: 0, courses: 0, phase: 'idle', towsOn: 0, programTime: 0, totalTime: program.totalTime };
  const smooth = (u) => u * u * (3 - 2 * u);
  const lerpYaw = (a, b, u) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * u; };

  // the timeline step at time τ (binary search)
  const steps = program.timeline;
  const stepAt = (tau) => {
    let lo = 0, hi = steps.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (steps[mid].t0 <= tau) lo = mid; else hi = mid - 1; }
    return steps[lo];
  };

  // reveal the laminate up to time τ: plies before the current one whole, the current one up to the head
  function reveal(tau, step) {
    const curPly = tau >= program.totalTime ? plies.length : step.ply;
    plies.forEach((p, i) => {
      if (i < curPly) { p.geo.setDrawRange(0, p.segmentCount * 6); return; }
      if (i > curPly) { p.geo.setDrawRange(0, 0); return; }
      const ply = program.plies[i];
      // courses finished before this step's course
      let ci = step.course;
      let count = ci < p.courseIndex.length ? p.courseIndex[ci].start : p.segmentCount;
      if (step.type === 'lay') {
        const c = step.ref;
        const u = c.uFrom + (c.uTo - c.uFrom) * ((tau - step.t0) / (step.t1 - step.t0));
        const key = c.sign > 0 ? u : -u;
        const keys = p.courseIndex[ci].keys;
        let lo = 0, hi = keys.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] <= key) lo = mid + 1; else hi = mid; }
        count += lo;
        status.towsOn = c.tows.filter((tw) => tw && u >= tw.u0 && u <= tw.u1).length;
      } else if (step.type === 'retract' || step.type === 'inspect') {
        count = ci + 1 < p.courseIndex.length ? p.courseIndex[ci + 1].start : p.segmentCount;
        status.towsOn = 0;
      } else {
        status.towsOn = 0;
      }
      p.geo.setDrawRange(0, count * 6);
      status.courses = ply.courses.length;
    });
  }

  let clock = 0;
  let lastT = null;
  let speed = 25;
  function update(t) {
    if (lastT !== null) clock += Math.max(0, t - lastT) * speed;
    lastT = t;
    const tau = clock % cycle;
    const done = tau >= program.totalTime;
    const step = stepAt(Math.min(tau, program.totalTime - 1e-6));
    const u = THREE.MathUtils.clamp((tau - step.t0) / (step.t1 - step.t0), 0, 1);

    // the head's contact point on the tool (x, s), its height above the laminate and its heading
    let x, s, yaw, lift;
    if (done) {
      ({ x, s, yaw } = step.at ?? step.to);
      lift = HEAD.lift * 4;
      status.phase = 'panel complete';
    } else if (step.type === 'move') {
      const k = smooth(u);
      x = THREE.MathUtils.lerp(step.from.x, step.to.x, k);
      s = THREE.MathUtils.lerp(step.from.s, step.to.s, k);
      yaw = lerpYaw(step.from.yaw, step.to.yaw, k);
      lift = HEAD.lift;
      status.phase = 'moving to next course';
    } else if (step.type === 'lay') {
      x = THREE.MathUtils.lerp(step.from.x, step.to.x, u);
      s = THREE.MathUtils.lerp(step.from.s, step.to.s, u);
      yaw = step.from.yaw;
      lift = 0;
      status.phase = 'laying';
    } else {
      ({ x, s, yaw } = step.at);
      lift = step.type === 'approach' ? HEAD.lift * (1 - smooth(u)) : step.type === 'retract' ? HEAD.lift * smooth(u) : HEAD.lift * 3;
      status.phase = { approach: 'approach', retract: 'cut and retract', inspect: 'inspecting ply' }[step.type];
    }
    reveal(done ? program.totalTime : tau, step);
    heaterMat.emissiveIntensity = status.phase === 'laying' ? 1.6 : 0;

    // positioner: turn the contact point to the top of the tool
    tool.rotation.x = s / TOOL_R;
    // rail: keep the robot opposite the contact point
    carriage.position.x = THREE.MathUtils.clamp(x, -RAIL_LEN / 2 + 1.5, RAIL_LEN / 2 - 0.4);
    group.updateWorldMatrix(true, false);
    carriage.updateMatrixWorld(true);

    // robot: TCP on the laminate's top, head pointing down, travel direction along the fibre
    const stackTop = TOOL_R + PLY_STEP * (Math.min(step.ply, plies.length - 1) + 1.5);
    target.set(x, axisY + stackTop + lift, TOOL_Z);
    group.localToWorld(target);
    // fibre direction in (x, s) → world at the top of the tool: s runs toward -Z there
    az.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();
    ax.crossVectors(ay, az).normalize();
    basis.makeBasis(ax, ay, az);
    targetQ.setFromRotationMatrix(basis);
    if (!primed) {
      robot.setJoints([0, -0.4, 0.8, 0, 0.9, 0]);
      robot.solveIK(target, targetQ, 120);
      primed = true;
    }
    let ikError = robot.solveIK(target, targetQ, 6);
    if (ikError > 0.002) ikError = robot.solveIK(target, targetQ, 16); // catch up after a fast move
    status.ikError = ikError; // remaining TCP position error, scene units
    updateFeed();

    status.ply = done ? STACK.length : step.ply + 1;
    status.angle = STACK[Math.min(step.ply, STACK.length - 1)];
    status.course = done ? 0 : step.course + 1;
    status.programTime = Math.min(tau, program.totalTime);
  }

  return {
    group,
    update,
    status,
    program,
    ready: robot.ready,
    setSpeed(v) { speed = v; },
  };
}
