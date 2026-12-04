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

// After the AFP plies the robot changes to the ply gripper and places one complete pre-cut prepreg ply (a woven
// doubler) from the kit table onto the panel, then changes back.
const PICK_PLACE = {
  id: 'D01', material: 'WOVEN PREPREG 0/90 (doubler)',
  sizeX: 0.32, sizeS: 0.27, // half-sizes along the tool axis and around it
  x: 0.05, s: 0.12,         // centre on the panel (unrolled coordinates)
  durations: { change: 16, pick: 10, place: 12 },
};
const DOUBLER_R = TOOL_R + PLY_STEP * 9.5; // on top of ply 8
const GRIP_R = DOUBLER_R + 0.0015;         // gripper face curvature: the tool's, at the doubler's top
const FACE_Y = 0.42;                       // gripper face below the flange (robot-model metres)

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

// Woven (2x2 twill) carbon prepreg look for the complete ply.
function wovenTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const over = ((x + y) % 4) < 2;
    g.fillStyle = over ? '#4a4f58' : '#23252a';
    g.fillRect(x * 8, y * 8, 8, 8);
    g.fillStyle = over ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
    g.fillRect(x * 8 + 1, y * 8 + 1, over ? 6 : 2, over ? 2 : 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const wovenMat = new THREE.MeshStandardMaterial({ map: wovenTexture(), roughness: 0.32, metalness: 0.35, side: THREE.DoubleSide });
const filmMat = new THREE.MeshStandardMaterial({ color: 0xe8e0b0, roughness: 0.6 });

// A patch of a cylinder surface: around the axis by ±halfArc (radians) and along it by ±halfLen, as a grid.
// place(a, z) gives each point; the patch faces outward.
function patch(halfArc, halfLen, place, nu = 24, nv = 12) {
  const pos = [];
  const idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = place(-halfArc + (2 * halfArc * i) / nu, -halfLen + (2 * halfLen * j) / nv);
    pos.push(p.x, p.y, p.z);
  }
  const uv = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) uv.push(i / nu, j / nv);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Ply gripper (robot-model metres, flange frame like the AFP head: +Y toward the part). Its local Z runs along the
// tool axis and its curved vacuum face matches the tool, so it conforms a complete ply to the panel. Returns the
// gripper, its TCP (centre of the face) and the ply it carries (hidden until picked).
function plyGripper() {
  const g = new THREE.Group();
  const plate = cyl(0.12, 0.04, mat.headDark);
  plate.position.y = 0.02;
  g.add(plate);
  const ring = cyl(0.1, 0.04, mat.accent);
  ring.position.y = 0.06;
  g.add(ring);
  const mast = box(0.12, 0.18, 0.12, mat.shell);
  mast.position.y = 0.17;
  g.add(mast);
  for (const x of [-0.17, 0.17]) {
    const beam = box(0.05, 0.05, 2 * PICK_PLACE.sizeX + 0.06, mat.shell);
    beam.position.set(x, 0.29, 0);
    g.add(beam);
  }
  const cross = box(0.4, 0.05, 0.08, mat.accent);
  cross.position.y = 0.26;
  g.add(cross);
  const halfArc = (PICK_PLACE.sizeS + 0.03) / GRIP_R;
  const halfLen = PICK_PLACE.sizeX + 0.03;
  // face point at angle a around the gripper's Z axis, curving away (+Y) like the tool below it
  const face = (r, dy) => (a, z) => new THREE.Vector3(r * Math.sin(a), FACE_Y + dy + r - r * Math.cos(a), z);
  const faceMesh = new THREE.Mesh(patch(halfArc, halfLen, face(GRIP_R, -0.004)), mat.accent); // blue vacuum foam
  g.add(faceMesh);
  // struts from the frame to the vacuum zones
  for (const a of [-0.6, 0, 0.6]) for (const z of [-0.6, 0.6]) {
    const p = face(GRIP_R, 0)(a * halfArc, z * halfLen);
    const strut = cyl(0.015, p.y - 0.3, mat.rail, 8);
    strut.position.set(p.x, (p.y + 0.3) / 2, p.z);
    g.add(strut);
  }
  const carried = new THREE.Mesh(
    patch(PICK_PLACE.sizeS / GRIP_R, PICK_PLACE.sizeX, face(GRIP_R, 0.0015)),
    wovenMat,
  );
  carried.visible = false;
  g.add(carried);
  return { gripper: g, tcp: new THREE.Vector3(0, FACE_Y, 0), carried };
}

export function createAfpCell(floorY) {
  const group = new THREE.Group();
  const axisY = floorY + AXIS_Y_ABOVE_FLOOR;

  // ---- the program ----
  const program = generateProgram({
    plies: STACK.map((angle, i) => ({ angle, outline: panelOutline(0.8, 0.92, 0.22, INSET[i]) })),
    pickPlace: PICK_PLACE,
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

  // ---- end effectors: the AFP head and the ply gripper, each on the flange or in its dock slot ----
  const { head, tcp: AFP_TCP, feedInlet, heater } = afpHead();
  const heaterMat = heater.material;
  const { gripper, tcp: GRIP_TCP, carried } = plyGripper();
  const robot = createSixAxisRobot({ livery: 'white' }); // TCP = flange; tool points are converted below
  robot.root.scale.setScalar(ROBOT_SCALE);
  robot.root.position.y = 0.12 + PEDESTAL;
  carriage.add(robot.root);
  const inletPoint = new THREE.Object3D();
  inletPoint.position.copy(feedInlet);
  head.add(inletPoint); // the feed bundle stays connected to the head

  // flange-down orientation with the effector's Z along the tool axis (world X), as stored in a dock
  const DOWN = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0)));
  // dock stands beside the left end of the track: AFP head slot (front) and gripper slot (back)
  const GRIP_LEN = FACE_Y + GRIP_R * (1 - Math.cos((PICK_PLACE.sizeS + 0.03) / GRIP_R));
  const slots = {};
  for (const [name, z, len, w] of [['afp', -0.15, AFP_TCP.y, 0.5], ['gripper', -1.05, GRIP_LEN, 0.8]]) {
    const stand = box(w * 0.7, 0.9, 0.5, mat.shell);
    stand.position.set(-2.1, floorY + 0.45, z);
    group.add(stand);
    const cradle = box(w, 0.06, 0.6, mat.accent);
    cradle.position.set(-2.1, floorY + 0.93, z);
    group.add(cradle);
    const slot = new THREE.Group();
    slot.position.set(-2.1, floorY + 0.96 + len, z);
    slot.quaternion.copy(DOWN);
    group.add(slot);
    slots[name] = slot;
  }
  const effectors = { afp: head, gripper };
  let mounted = null;
  function mount(name) {
    if (mounted === name) return;
    for (const [n, eff] of Object.entries(effectors)) {
      const parent = n === name ? robot.links.tool : slots[n];
      if (eff.parent !== parent) parent.add(eff);
      eff.position.set(0, 0, 0);
      eff.quaternion.identity();
    }
    mounted = name;
  }
  mount('afp');

  // kit table with pre-cut complete plies on backing film
  const TABLE = new THREE.Vector3(2.25, floorY + 0.85, -0.95);
  const tableTop = box(0.9, 0.05, 0.8, mat.shell);
  tableTop.position.copy(TABLE).y -= 0.025;
  group.add(tableTop);
  for (const sx of [-0.4, 0.4]) for (const sz of [-0.35, 0.35]) {
    const leg = box(0.05, 0.82, 0.05, mat.rail);
    leg.position.set(TABLE.x + sx, floorY + 0.41, TABLE.z + sz);
    group.add(leg);
  }
  const KIT_PLIES = 5;
  const PLY_T = 0.006; // ply on its film, thickened so the stack shows
  let topPly = null;
  for (let i = 0; i < KIT_PLIES; i++) {
    const film = box(2 * PICK_PLACE.sizeX + 0.04, 0.002, 2 * PICK_PLACE.sizeS + 0.04, filmMat);
    film.position.set(TABLE.x, TABLE.y + i * PLY_T + 0.001, TABLE.z);
    group.add(film);
    const ply = box(2 * PICK_PLACE.sizeX, PLY_T - 0.002, 2 * PICK_PLACE.sizeS, wovenMat);
    ply.position.set(TABLE.x, TABLE.y + i * PLY_T + 0.002 + (PLY_T - 0.002) / 2, TABLE.z);
    group.add(ply);
    topPly = ply;
  }
  const PICK_TCP = new THREE.Vector3(TABLE.x, TABLE.y + KIT_PLIES * PLY_T, TABLE.z);

  // the placed doubler on the panel (tool frame, like the plies)
  const placed = new THREE.Mesh(
    patch(PICK_PLACE.sizeS / TOOL_R, PICK_PLACE.sizeX, (a, z) => {
      const phi = Math.PI / 2 + PICK_PLACE.s / TOOL_R + a;
      return new THREE.Vector3(PICK_PLACE.x + z, DOUBLER_R * Math.sin(phi), DOUBLER_R * Math.cos(phi));
    }),
    wovenMat,
  );
  placed.visible = false;
  tool.add(placed);

  // flexible tow feed bundle from the creel along the arm to the head (straight to the head when it is docked)
  const feed = new THREE.Mesh(new THREE.BufferGeometry(), mat.feed);
  feed.frustumCulled = false;
  group.add(feed);
  const wp = (obj, dy = 0) => group.worldToLocal(obj.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(0, dy, 0));
  function updateFeed() {
    const a = wp(creelOutlet);
    const end = wp(inletPoint);
    const pts = mounted === 'afp'
      ? [a, a.clone().add(new THREE.Vector3(0.15, 0.35, 0)), wp(robot.links.shoulder, 0.35), wp(robot.links.elbow, 0.25), wp(robot.links.wristRot, 0.2), end]
      : [a, a.clone().add(new THREE.Vector3(0.1, 0.35, 0)), a.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.5, 0)), end];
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
  const ay = new THREE.Vector3(0, -1, 0); // tools point straight down
  const az = new THREE.Vector3();
  let primed = false;
  const status = { mode: 'afp', ply: 0, angle: STACK[0], course: 0, courses: 0, phase: 'idle', towsOn: 0, programTime: 0, totalTime: program.totalTime };
  const smooth = (u) => u * u * (3 - 2 * u);
  const lerpYaw = (a, b, u) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * u; };

  // the timeline step at time τ (binary search)
  const steps = program.timeline;
  const stepAt = (tau) => {
    let lo = 0, hi = steps.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (steps[mid].t0 <= tau) lo = mid; else hi = mid - 1; }
    return steps[lo];
  };
  const ppSteps = steps.filter((st) => st.pp);
  const [change1, pickStep, placeStep, change2] = ppSteps;
  const at = (st, frac) => st.t0 + (st.t1 - st.t0) * frac;
  const EV = { release: 2 / 6, attach: 5 / 6, grip: 0.75 };

  // reveal the laminate up to time τ: plies before the current one whole, the current one up to the head
  function reveal(tau, step) {
    const curPly = tau >= program.totalTime || step.pp ? plies.length : step.ply;
    status.towsOn = 0;
    plies.forEach((p, i) => {
      if (i < curPly) { p.geo.setDrawRange(0, p.segmentCount * 6); return; }
      if (i > curPly) { p.geo.setDrawRange(0, 0); return; }
      const ply = program.plies[i];
      const ci = step.course;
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
      }
      p.geo.setDrawRange(0, count * 6);
      status.courses = ply.courses.length;
    });
  }

  // flange position for a tool point p (cell-local) with the tool's TCP offset, given the current axes
  const flangeFor = (p, tcp) => p.clone().sub(ax.clone().multiplyScalar(tcp.x)).sub(ay.clone().multiplyScalar(tcp.y)).sub(az.clone().multiplyScalar(tcp.z));
  const setAxes = (yaw) => { az.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize(); ax.crossVectors(ay, az).normalize(); };
  // the AFP head's flange target at contact point (x, s) with heading yaw and lift above the laminate
  const afpFlange = (x, yaw, lift, plyIdx) => {
    setAxes(yaw);
    const top = TOOL_R + PLY_STEP * (Math.min(plyIdx, plies.length - 1) + 1.5);
    return flangeFor(new THREE.Vector3(x, axisY + top + lift, TOOL_Z), AFP_TCP);
  };
  const slotFlange = (name, up = 0) => slots[name].position.clone().add(new THREE.Vector3(0, up, 0));
  // smooth piecewise path through flange waypoints, equal time per leg
  const along = (pts, u) => {
    const n = pts.length - 1;
    const k = Math.min(n - 1, Math.floor(u * n));
    return pts[k].clone().lerp(pts[k + 1], smooth(u * n - k));
  };
  const UP = 0.35;
  const lastAfp = change1.from; // where the AFP head finished (x, s, yaw)
  const firstCourse = steps.find((st) => st.type === 'approach').at;
  const panelTcp = () => new THREE.Vector3(PICK_PLACE.x, axisY + GRIP_R, TOOL_Z);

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

    // which effector is on the flange, and the complete ply's whereabouts, follow from the program time
    mount(tau < at(change1, EV.release) ? 'afp' : tau < at(change1, EV.attach) ? null
      : tau < at(change2, EV.release) ? 'gripper' : tau < at(change2, EV.attach) ? null : 'afp');
    carried.visible = tau >= at(pickStep, EV.grip) && tau < at(placeStep, EV.grip);
    placed.visible = tau >= at(placeStep, EV.grip);
    topPly.visible = tau < at(pickStep, EV.grip);

    let flange;
    let x = lastAfp.x;
    let s = lastAfp.s;
    status.mode = 'afp';
    if (done) {
      // back to the start of the next panel
      const k = smooth(Math.min(1, (tau - program.totalTime) / HOLD));
      setAxes(0);
      flange = slotFlange('afp', UP).lerp(afpFlange(firstCourse.x, firstCourse.yaw, HEAD.lift * 4, 0), k);
      setAxes(lerpYaw(0, firstCourse.yaw, k));
      s = THREE.MathUtils.lerp(PICK_PLACE.s, firstCourse.s, k);
      x = flange.x;
      status.phase = 'panel complete';
    } else if (step.pp) {
      status.mode = 'pp';
      setAxes(0);
      if (step === change1) {
        const start = afpFlange(lastAfp.x, lastAfp.yaw, HEAD.lift * 3, plies.length - 1);
        setAxes(0);
        flange = along([start, slotFlange('afp', UP), slotFlange('afp'), slotFlange('afp', UP), slotFlange('gripper', UP), slotFlange('gripper'), slotFlange('gripper', UP)], u);
        setAxes(lerpYaw(lastAfp.yaw, 0, Math.min(1, u * 6)));
        status.phase = u < EV.release ? 'head change: parking the AFP head' : 'head change: taking the ply gripper';
      } else if (step === pickStep) {
        const atTable = flangeFor(PICK_TCP, GRIP_TCP);
        flange = along([slotFlange('gripper', UP), atTable.clone().add(new THREE.Vector3(0, UP, 0)), atTable, atTable.clone().add(new THREE.Vector3(0, UP, 0))], u);
        status.phase = u < EV.grip ? `picking ply ${PICK_PLACE.id} from the kit table` : `ply ${PICK_PLACE.id} held by vacuum`;
      } else if (step === placeStep) {
        const atTable = flangeFor(PICK_TCP, GRIP_TCP);
        const atPanel = flangeFor(panelTcp(), GRIP_TCP);
        flange = along([atTable.clone().add(new THREE.Vector3(0, UP, 0)), atPanel.clone().add(new THREE.Vector3(0, UP, 0)), atPanel, atPanel.clone().add(new THREE.Vector3(0, UP, 0))], u);
        s = THREE.MathUtils.lerp(lastAfp.s, PICK_PLACE.s, smooth(Math.min(1, u * 2)));
        status.phase = u < EV.grip ? `placing ply ${PICK_PLACE.id} on the panel` : `ply ${PICK_PLACE.id} placed, vacuum off`;
      } else {
        const abovePanel = flangeFor(panelTcp(), GRIP_TCP).add(new THREE.Vector3(0, UP, 0));
        flange = along([abovePanel, slotFlange('gripper', UP), slotFlange('gripper'), slotFlange('gripper', UP), slotFlange('afp', UP), slotFlange('afp'), slotFlange('afp', UP)], u);
        s = PICK_PLACE.s;
        status.phase = u < EV.release ? 'head change: parking the ply gripper' : 'head change: taking the AFP head';
      }
      x = flange.x;
    } else {
      // AFP: the head's contact point on the tool (x, s), its height above the laminate and its heading
      let yaw, lift;
      if (step.type === 'move') {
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
      // the first approach of a panel comes down from the hold height
      if (step.type === 'approach' && step.ply === 0 && step.course === 0) lift = HEAD.lift * 4 * (1 - smooth(u));
      flange = afpFlange(x, yaw, lift, step.ply);
    }
    reveal(done ? program.totalTime : tau, step);
    heaterMat.emissiveIntensity = status.phase === 'laying' ? 1.6 : 0;

    // positioner: turn the working point to the top of the tool
    tool.rotation.x = s / TOOL_R;
    // rail: keep the robot opposite its work
    carriage.position.x = THREE.MathUtils.clamp(x, -RAIL_LEN / 2 + 1.5, RAIL_LEN / 2 - 0.4);
    group.updateWorldMatrix(true, false);
    carriage.updateMatrixWorld(true);

    // robot: flange pose (head down, Z along the heading)
    target.copy(flange);
    group.localToWorld(target);
    basis.makeBasis(ax, ay, az);
    targetQ.setFromRotationMatrix(basis);
    if (!primed) {
      robot.setJoints([0, -0.4, 0.8, 0, 0.9, 0]);
      robot.solveIK(target, targetQ, 120);
      primed = true;
    }
    let ikError = robot.solveIK(target, targetQ, 6);
    if (ikError > 0.002) ikError = robot.solveIK(target, targetQ, 16); // catch up after a fast move
    status.ikError = ikError; // remaining flange position error, scene units
    updateFeed();

    status.ply = done || step.pp ? STACK.length : step.ply + 1;
    status.angle = STACK[Math.min(step.ply, STACK.length - 1)];
    status.course = done || step.pp ? 0 : step.course + 1;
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
