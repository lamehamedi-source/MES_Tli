// LEAP final assembly: a 7-station engine pulse line, fed by a 4-station
// nacelle line behind it. AGVs carry the engines; every takt they all move
// one station forward together. A kit AGV brings the nacelle from the
// nacelle line to engine station 6. The sequence is illustrative, based on
// public descriptions of the LEAP lines (see README).
import * as THREE from 'three';
import { createEngine, collectComponents, nacellePanelGeometry, NACELLE_PANEL_IDS } from './engine.js';
import { createMannequin } from './mannequin.js';
import { createAfpCell } from './afpCell.js';

const FLOOR_Y = -1.3;
const BAY_WIDTH = 6;     // along the line (world X)
const BAY_DEPTH = 7;     // across the line (world Z)
const LINE_Z = -11;      // engine line centre, behind the showcase engine
const NACELLE_DZ = -12;  // nacelle line, relative to the engine line
const UNITS_PER_METER = 1.8 / 1.98;

// Pulse timing (seconds, sped up for the demo): work, then all AGVs move.
export const DWELL = 14;
const MOVE = 4;
export const TAKT = DWELL + MOVE;

// Which engine components are installed by the end of each station.
// The hub (rotor/flow path) is always shown.
const CORE = ['hpc', 'combustor', 'hpt'];
const LPT = [...CORE, 'lpt', 'exhaust-plug'];
const FAN_MODULE = [...LPT, 'booster', 'ogv'];
const FAN = [...FAN_MODULE, 'fan', 'spinner'];
const DRESSED = [...FAN, 'core-cowl'];
const NACELLE = [...DRESSED, ...NACELLE_PANEL_IDS];

export const STATIONS = [
  { id: 'station-1', title: 'Core receiving & kitting', build: CORE, done: 'HP core module received' },
  { id: 'station-2', title: 'LP turbine module', build: LPT, done: 'LP turbine installed' },
  { id: 'station-3', title: 'Fan & booster module', build: FAN_MODULE, done: 'Fan & booster module mated' },
  { id: 'station-4', title: 'Fan blades & spinner', build: FAN, done: 'Fan blades & spinner fitted' },
  { id: 'station-5', title: 'Externals dressing', build: DRESSED, done: 'Externals & core cowl fitted' },
  { id: 'station-6', title: 'Nacelle fit check', build: NACELLE, done: 'Nacelle fitted' },
  { id: 'station-7', title: 'Final inspection & dispatch', build: NACELLE, done: 'Inspected, ready for test cell' },
];
const NACELLE_INSTALL_STATION = 5; // index of station 6

export const NACELLE_STATIONS = [
  { id: 'nacelle-0', title: 'AFP layup · inlet panel', label: 'N0', kind: 'afp' },
  { id: 'nacelle-1', title: 'Inlet cowl assembly', label: 'N1', kind: 'inlet' },
  { id: 'nacelle-2', title: 'Fan cowl assembly', label: 'N2', kind: 'fanCowls' },
  { id: 'nacelle-3', title: 'Thrust reverser assembly', label: 'N3', kind: 'reversers' },
  { id: 'nacelle-4', title: 'Nacelle kit check & dispatch', label: 'N4', kind: 'kit' },
];

const mat = {
  bay: new THREE.MeshStandardMaterial({ color: 0x323843, roughness: 0.85 }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 }),
  agv: new THREE.MeshStandardMaterial({ color: 0xe07b1a, roughness: 0.5, metalness: 0.3 }),
  cradle: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.45, metalness: 0.4 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.4, metalness: 0.8 }),
  benchTop: new THREE.MeshStandardMaterial({ color: 0x5a6470, roughness: 0.6, metalness: 0.4 }),
  toolCart: new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.45, metalness: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1d2128, roughness: 0.5, metalness: 0.4 }),
  harness: new THREE.MeshStandardMaterial({ color: 0x2f6f4f, roughness: 0.5, metalness: 0.2 }),
  tube: new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.3, metalness: 0.9 }),
  crane: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5, metalness: 0.4 }),
  nacelle: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.35, metalness: 0.1, side: THREE.DoubleSide }),
  beacon: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x30ff60, emissiveIntensity: 1 }),
  lidar: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.6 }),
  hitbox: new THREE.MeshBasicMaterial({ visible: false }),
};

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

function textTexture(lines, { width = 1024, height = 256, bg = '#14181e', fg = '#ffffff', accent = '#f2c230' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 18, height);
  ctx.textBaseline = 'middle';
  const [big, ...small] = lines;
  const maxWidth = width - 72;
  // Shrink the font until the text fits the width.
  const fit = (text, size, weight = '') => {
    do ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    while (ctx.measureText(text).width > maxWidth && --size > 8);
  };
  ctx.fillStyle = accent;
  fit(big, Math.round(height * 0.3), 'bold');
  ctx.fillText(big, 48, height * (small.length ? 0.3 : 0.5));
  ctx.fillStyle = fg;
  const lineH = small.length > 1 ? 0.2 : 0.22;
  small.forEach((t, i) => {
    fit(t, Math.round(height * (small.length > 1 ? 0.15 : 0.2)));
    ctx.fillText(t, 48, height * (0.62 + i * lineH));
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Yellow floor markings around a bay, with its label painted at the front.
function bayFloor(n) {
  const g = new THREE.Group();
  const floor = box(BAY_WIDTH - 0.2, 0.02, BAY_DEPTH, mat.bay, 0, FLOOR_Y + 0.01, 0);
  floor.receiveShadow = true;
  g.add(floor);
  const t = 0.08;
  g.add(box(BAY_WIDTH - 0.2, 0.025, t, mat.stripe, 0, FLOOR_Y + 0.012, BAY_DEPTH / 2));
  g.add(box(BAY_WIDTH - 0.2, 0.025, t, mat.stripe, 0, FLOOR_Y + 0.012, -BAY_DEPTH / 2));
  g.add(box(t, 0.025, BAY_DEPTH, mat.stripe, -(BAY_WIDTH - 0.2) / 2, FLOOR_Y + 0.012, 0));
  g.add(box(t, 0.025, BAY_DEPTH, mat.stripe, (BAY_WIDTH - 0.2) / 2, FLOOR_Y + 0.012, 0));
  // Station number painted on the floor at the front of the bay.
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(1.6, 0.8),
    new THREE.MeshStandardMaterial({ map: textTexture([`${n}`], { width: 256, height: 128, bg: '#323843' }), roughness: 0.8 }),
  );
  label.rotation.x = -Math.PI / 2;
  label.position.set(-BAY_WIDTH / 2 + 1.1, FLOOR_Y + 0.03, BAY_DEPTH / 2 - 0.6);
  g.add(label);
  return g;
}

function deg(d) { return THREE.MathUtils.degToRad(d); }

function workbench() {
  const g = new THREE.Group();
  const h = 0.85 * UNITS_PER_METER;
  g.add(box(2.4, 0.06, 0.8, mat.benchTop, 0, FLOOR_Y + h, 0));
  for (const x of [-1.1, 1.1]) for (const z of [-0.33, 0.33]) g.add(box(0.06, h, 0.06, mat.steel, x, FLOOR_Y + h / 2, z));
  g.add(box(2.4, 0.9, 0.04, mat.dark, 0, FLOOR_Y + h + 0.45, -0.38)); // tool board
  // A few parts on the bench.
  g.add(box(0.3, 0.12, 0.25, mat.steel, -0.6, FLOOR_Y + h + 0.09, 0.05));
  g.add(box(0.5, 0.08, 0.3, mat.toolCart, 0.4, FLOOR_Y + h + 0.07, 0.1));
  return g;
}

function toolCart() {
  const g = new THREE.Group();
  g.add(box(0.7, 0.8, 0.45, mat.toolCart, 0, FLOOR_Y + 0.5, 0));
  for (let i = 0; i < 4; i++) g.add(box(0.66, 0.012, 0.01, mat.dark, 0, FLOOR_Y + 0.3 + i * 0.18, 0.228));
  g.add(box(0.06, 0.06, 0.06, mat.dark, 0, FLOOR_Y + 0.07, 0));
  return g;
}

// Externals: accessory gearbox under the fan case, harnesses and tubes along the core.
function externals() {
  const g = new THREE.Group();
  g.add(box(0.7, 0.22, 0.35, mat.steel, -0.6, -0.72, 0.35)); // accessory gearbox (world coords, engine-relative)
  g.add(box(0.18, 0.18, 0.18, mat.dark, -0.95, -0.72, 0.6));
  for (const [r, a, m] of [[0.62, 30, mat.harness], [0.62, 150, mat.tube], [0.6, -60, mat.tube], [0.63, 210, mat.harness]]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.6, 8), m);
    t.rotation.z = Math.PI / 2;
    t.position.set(0.4, r * Math.sin(deg(a)), r * Math.cos(deg(a)));
    g.add(t);
  }
  return g;
}

function crane(lineLength) {
  const g = new THREE.Group();
  const y = 4.8;
  for (const z of [-BAY_DEPTH / 2, BAY_DEPTH / 2]) {
    g.add(box(lineLength, 0.25, 0.25, mat.crane, 0, y, z));
    for (let x = -lineLength / 2; x <= lineLength / 2 + 0.01; x += BAY_WIDTH * 2) {
      g.add(box(0.25, y - FLOOR_Y, 0.25, mat.crane, x, (y + FLOOR_Y) / 2, z));
    }
  }
  // Bridge with a hoist, parked over station 4.
  g.add(box(0.3, 0.3, BAY_DEPTH, mat.crane, 0, y + 0.25, 0));
  g.add(box(0.5, 0.4, 0.5, mat.dark, 0, y - 0.05, 0));
  const cable = box(0.02, 1.6, 0.02, mat.steel, 0, y - 1.05, 0);
  const hook = box(0.15, 0.2, 0.08, mat.steel, 0, y - 1.95, 0);
  g.add(cable, hook);
  return g;
}

function flowArrow(x) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.3, -0.18).lineTo(0.15, -0.18).lineTo(0.15, -0.35).lineTo(0.45, 0).lineTo(0.15, 0.35).lineTo(0.15, 0.18).lineTo(-0.3, 0.18).closePath();
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat.stripe);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, FLOOR_Y + 0.015, BAY_DEPTH / 2 + 0.5);
  return m;
}

function monitor(heading, title) {
  const g = new THREE.Group();
  g.add(box(0.06, 1.5, 0.06, mat.steel, 0, FLOOR_Y + 0.75, 0));
  g.add(box(0.5, 0.04, 0.5, mat.steel, 0, FLOOR_Y + 0.02, 0));
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 0.55),
    new THREE.MeshBasicMaterial({ map: textTexture([heading, title, 'Status: in work'], { width: 512, height: 320 }) }),
  );
  screen.position.set(0, FLOOR_Y + 1.6, 0.04);
  g.add(box(0.96, 0.6, 0.06, mat.dark, 0, FLOOR_Y + 1.6, 0), screen);
  return g;
}

function overheadSign(heading, title, y = 3.4) {
  const g = new THREE.Group();
  const tex = textTexture([heading, title]);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  sign.position.y = y;
  g.add(sign);
  for (const x of [-1.5, 1.5]) g.add(box(0.02, 4.75 - y - 0.45, 0.02, mat.steel, x, (4.75 + y + 0.45) / 2, 0));
  return g;
}

// AGV: a low cart with a status beacon and a lidar puck. Returns the beacon
// mesh so its light can show whether the AGV is moving.
function agv(length, width) {
  const g = new THREE.Group();
  g.add(box(length, 0.12, width, mat.agv, 0, FLOOR_Y + 0.06, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(box(0.25, 0.08, 0.15, mat.dark, sx * (length / 2 - 0.2), FLOOR_Y + 0.04, sz * (width / 2 - 0.15)));
  }
  // Black-and-yellow bumpers at both ends.
  for (const sx of [-1, 1]) g.add(box(0.06, 0.1, width, mat.cradle, sx * (length / 2 + 0.03), FLOOR_Y + 0.07, 0));
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 12), mat.beacon);
  beacon.position.set(length / 2 - 0.25, FLOOR_Y + 0.18, width / 2 - 0.25);
  const lidar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 16), mat.lidar);
  lidar.position.set(length / 2 - 0.25, FLOOR_Y + 0.16, -(width / 2 - 0.25));
  g.add(beacon, lidar);
  return { group: g, beacon };
}

// Arc saddle under a nacelle or fan case, centred on the engine axis (y = 0).
function saddle(x, radius = 1.12) {
  const arc = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.06, 8, 24, deg(110)), mat.cradle);
  // Torus arcs start at angle 0 in the XY plane: spin to centre the arc on the
  // bottom (-90°), then turn the plane to face along the engine axis.
  arc.rotation.set(0, Math.PI / 2, -deg(145));
  arc.position.set(x, 0, 0);
  return arc;
}

// Engine-carrying AGV with a saddle under the fan case and a post under the core.
// Engine axis is at y = 0, intake at local x = -2.
function engineAgv() {
  const { group, beacon } = agv(4.4, 2.0);
  group.children.forEach((c) => { c.position.x += 0.2; });
  group.add(saddle(-1.0));
  const postH = -0.5 - (FLOOR_Y + 0.12);
  group.add(box(0.14, postH, 0.14, mat.cradle, 1.0, FLOOR_Y + 0.12 + postH / 2, 0));
  group.add(box(0.4, 0.06, 0.4, mat.cradle, 1.0, -0.5 - 0.03, 0));
  return { group, beacon };
}

// Nacelle panels placed like on the engine (axis along X, lip at local x = 0).
function nacellePanels(ids) {
  const g = new THREE.Group();
  g.rotation.z = -Math.PI / 2;
  const meshes = {};
  for (const id of ids) {
    meshes[id] = new THREE.Mesh(nacellePanelGeometry(id), mat.nacelle);
    g.add(meshes[id]);
  }
  return { group: g, meshes };
}

// Hinge the fan cowls on their top line so they can swing open.
// Lathe space: world up is lathe -X, so the hinge line is at x = -1.0.
function hingeFanCowls(eng) {
  return [['fan-cowl-lh', -1], ['fan-cowl-rh', 1]].map(([id, sign]) => {
    const pivot = new THREE.Group();
    pivot.position.set(-1.0, 0, 0);
    eng.group.add(pivot);
    for (const mesh of eng.components.get(id).meshes) {
      pivot.add(mesh);
      mesh.position.set(1.0, 0, 0);
    }
    return { pivot, sign };
  });
}

function addOperators(bay, spots, operators) {
  for (const [x, z, ry] of spots) {
    const op = createMannequin();
    op.group.scale.setScalar(UNITS_PER_METER);
    op.group.position.set(x, FLOOR_Y, z);
    op.group.rotation.y = ry;
    bay.add(op.group);
    operators.push(op);
  }
}

// Bench, tool cart, monitor and overhead sign shared by every bay.
function furnishBay(bay, heading, title) {
  const bench = workbench();
  bench.position.set(-0.5, 0, -BAY_DEPTH / 2 + 0.8);
  const cart = toolCart();
  cart.position.set(BAY_WIDTH / 2 - 0.8, 0, -BAY_DEPTH / 2 + 1.4);
  const screen = monitor(heading, title);
  screen.position.set(BAY_WIDTH / 2 - 0.6, 0, BAY_DEPTH / 2 - 0.8);
  screen.rotation.y = -0.5;
  bay.add(bench, cart, screen, overheadSign(heading, title));
}

const ease = (t) => t * t * (3 - 2 * t);
const approach = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-dt * rate));

// x of a pulse-line slot: -1 is the incoming buffer, 0..6 the stations, 7 the exit.
const slotX = (slot) => (slot - (STATIONS.length - 1) / 2) * BAY_WIDTH;

// data: the inspector's data object; AGV entries are written into it as they change.
export function createAssemblyLine({ data = {} } = {}) {
  const group = new THREE.Group();
  group.position.z = LINE_Z;
  const operators = [];
  const stations = [];
  const changed = new Set();

  // ---- engine line bays (static) ----
  STATIONS.forEach((st, i) => {
    const n = i + 1;
    const bay = new THREE.Group();
    bay.position.x = slotX(i);
    group.add(bay);
    bay.add(bayFloor(n));
    furnishBay(bay, `STATION ${n}`, st.title);
    addOperators(bay, [[-0.3, 1.9, Math.PI], [1.6, -1.8, 0.2]], operators);
    if (i < STATIONS.length - 1) bay.add(flowArrow(BAY_WIDTH / 2));
    bay.traverse((o) => { if (o.isMesh) o.userData.componentId = st.id; });
    stations.push({ id: st.id, title: st.title, center: new THREE.Vector3(slotX(i), 0, LINE_Z) });
  });

  // Incoming buffer and exit zones at both ends of the line.
  for (const [slot, heading, title] of [[-1, 'INCOMING', 'HP core modules'], [STATIONS.length, 'OUTGOING', 'To test cell']]) {
    const zone = new THREE.Group();
    zone.position.x = slotX(slot);
    zone.add(bayFloor(slot < 0 ? 'IN' : 'OUT'), overheadSign(heading, title));
    zone.add(flowArrow(slot < 0 ? BAY_WIDTH / 2 : -BAY_WIDTH / 2));
    group.add(zone);
  }
  group.add(crane(STATIONS.length * BAY_WIDTH));

  // ---- engine AGVs (one per station plus one in the incoming buffer) ----
  const products = [];
  const PRODUCT_COUNT = STATIONS.length + 1;
  for (let k = 0; k < PRODUCT_COUNT; k++) {
    const id = `agv-${k + 1}`;
    const root = new THREE.Group();
    const cart = engineAgv();
    const eng = createEngine({ shadows: false });
    eng.group.rotation.z = -Math.PI / 2;
    eng.group.position.x = -2;
    const ext = externals();
    const cowls = hingeFanCowls(eng);
    // Engines aren't picked blade by blade: an invisible box stands in.
    eng.group.traverse((o) => { if (o.isMesh) o.raycast = () => {}; });
    root.add(cart.group, eng.group, ext, box(4.6, 2.4, 2.4, mat.hitbox, 0.1, 0, 0));
    root.traverse((o) => { if (o.isMesh) o.userData.componentId = id; });
    group.add(root);
    products.push({ id, k, root, eng, ext, cowls, beacon: cart.beacon, stage: -1, cowlAngle: 0, info: '' });
  }

  // ---- nacelle line ----
  const nacelleLine = new THREE.Group();
  nacelleLine.position.z = NACELLE_DZ;
  group.add(nacelleLine);
  const kitStationX = slotX(NACELLE_INSTALL_STATION);
  const nacelleX = (i) => kitStationX - (NACELLE_STATIONS.length - 1 - i) * BAY_WIDTH;
  let turntable = null;
  const nacelleBays = {};
  let afp = null;
  NACELLE_STATIONS.forEach((st, i) => {
    const bay = new THREE.Group();
    bay.position.x = nacelleX(i);
    nacelleLine.add(bay);
    nacelleBays[st.id] = bay;
    bay.add(bayFloor(st.label));
    furnishBay(bay, `NACELLE ${st.label}`, st.title);
    // the AFP cell needs one operator, clear of the robot's reach; the other stations two
    addOperators(bay, st.kind === 'afp' ? [[-2.4, 2.6, Math.PI * 0.8]] : [[-0.6, 1.9, Math.PI], [1.8, -1.6, 0.4]], operators);
    if (i < NACELLE_STATIONS.length - 1) bay.add(flowArrow(BAY_WIDTH / 2));

    if (st.kind === 'afp') {
      // Robot AFP cell laying up the inlet fixed-structure panel on a curved tool.
      afp = { cell: createAfpCell(FLOOR_Y), id: st.id, base: { ...data[st.id] } };
      bay.add(afp.cell.group);
    } else if (st.kind === 'inlet') {
      // Inlet cowl, lip down, on a slowly turning assembly table.
      turntable = new THREE.Group();
      turntable.add(new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.35, 48), mat.steel));
      turntable.children[0].position.y = FLOOR_Y + 0.175;
      const inlet = new THREE.Mesh(nacellePanelGeometry('inlet-cowl'), mat.nacelle);
      inlet.position.y = FLOOR_Y + 0.36;
      turntable.add(inlet);
      bay.add(turntable);
    } else if (st.kind === 'fanCowls' || st.kind === 'reversers') {
      // Left and right halves on fixtures, spread apart for access.
      const fan = st.kind === 'fanCowls';
      const ids = fan ? ['fan-cowl-lh', 'fan-cowl-rh'] : ['thrust-reverser-lh', 'thrust-reverser-rh'];
      const x0 = fan ? -1.0 : -2.06; // centre the panels in the bay
      ids.forEach((pid, j) => {
        const z = j === 0 ? 0.8 : -0.8; // LH half is on +Z
        const { group: panels } = nacellePanels([pid]);
        panels.position.set(x0, 0, z);
        bay.add(panels);
        for (const x of [-0.35, 0.35]) {
          const s = saddle(x);
          s.position.z = z;
          bay.add(s);
        }
        bay.add(box(1.2, 0.06, 1.6, mat.steel, 0, FLOOR_Y + 0.03, z));
      });
      if (!fan) {
        // Thrust reverser actuators.
        for (const z of [-1.0, 1.0]) for (const y of [-0.5, 0, 0.5]) {
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8), mat.steel);
          rod.rotation.z = Math.PI / 2;
          rod.position.set(0, y, z * 1.9);
          bay.add(rod);
        }
      }
    }
    bay.traverse((o) => { if (o.isMesh) o.userData.componentId = st.id; });
    stations.push({ id: st.id, title: st.title, center: new THREE.Vector3(nacelleX(i), 0, LINE_Z + NACELLE_DZ) });
  });

  // Kit AGV: carries a full nacelle from N4 to engine station 6.
  const kit = new THREE.Group();
  const kitCart = agv(3.2, 2.0);
  const kitPanels = nacellePanels(NACELLE_PANEL_IDS);
  kitPanels.group.position.x = -1.3;
  kit.add(kitCart.group, kitPanels.group, saddle(-0.6), saddle(0.6), box(3.0, 2.4, 2.4, mat.hitbox, 0, 0, 0));
  kit.traverse((o) => { if (o.isMesh) o.userData.componentId = 'nacelle-kit-agv'; });
  kit.position.set(kitStationX, 0, NACELLE_DZ);
  group.add(kit);
  const KIT_PARK_Z = -BAY_DEPTH / 2 - 2.1; // in the aisle behind station 6

  group.add(arrowPath(kitStationX + 1.9, NACELLE_DZ + BAY_DEPTH / 2, KIT_PARK_Z));

  // No shadow casting on the lines: the sun's shadow map covers the showcase engine.
  group.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  const components = collectComponents(group);

  function setData(id, entry) {
    const key = JSON.stringify(entry);
    if (data[id]?._key === key) return;
    data[id] = { ...entry, _key: key };
    changed.add(id);
  }

  function setBeacon(mesh, moving, t) {
    const m = mesh.material;
    m.emissive.setHex(moving ? 0xffa000 : 0x30ff60);
    m.emissiveIntensity = moving ? (Math.sin(t * 14) > 0 ? 2.2 : 0.15) : 0.9;
  }

  function applyBuild(p, stage) {
    if (p.stage === stage) return;
    p.stage = stage;
    const build = STATIONS[stage].build;
    for (const [cid, c] of p.eng.components) {
      const visible = build.includes(cid);
      for (const m of c.meshes) m.visible = visible;
    }
    p.ext.visible = stage >= 4;
  }

  // t: line time in seconds (stops while the line is paused).
  let lastT = 0;
  function update(t, dt) {
    lastT = t;
    changed.clear();
    operators.forEach((op, i) => op.update(t + i * 1.7));
    if (turntable) turntable.rotation.y = t * 0.15;
    if (afp) {
      afp.cell.update(t);
      const st = afp.cell.status;
      const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
      setData(afp.id, {
        ...afp.base,
        buildStage: st.phase === 'panel complete'
          ? `Panel complete · ${clock(st.totalTime)} program`
          : st.mode === 'pp'
          ? `Pick & place · ${st.phase} · ${clock(st.programTime)} / ${clock(st.totalTime)}`
          : `Ply ${st.ply}/8 (${st.angle > 0 ? '+' : ''}${st.angle}°) · course ${st.course}/${st.courses} · ${st.phase}` +
            (st.phase === 'laying' ? ` · tows on ${st.towsOn}/8` : '') + ` · ${clock(st.programTime)} / ${clock(st.totalTime)}`,
        layup: afp.cell.program.plies.map((p) =>
          `Ply ${p.index + 1}: ${p.angle > 0 ? '+' : ''}${p.angle}°, ${p.courses.length} courses, ${(p.towLength / (1.8 / 1.98)).toFixed(0)} m of tow`),
      });
    }

    const cycle = Math.floor(t / TAKT);
    const u = t - cycle * TAKT;
    const moving = u >= DWELL;
    const progress = moving ? 1 : u / DWELL;
    const travel = moving ? ease((u - DWELL) / MOVE) : 0;

    for (const p of products) {
      const slot = ((p.k + cycle) % PRODUCT_COUNT) - 1; // -1 .. 6
      const generation = Math.floor((p.k + cycle) / PRODUCT_COUNT);
      p.root.position.x = THREE.MathUtils.lerp(slotX(slot), slotX(slot + 1), travel);

      // Parts appear halfway through the work at each station.
      const stage = slot < 0 ? 0 : Math.max(0, moving || progress >= 0.5 ? slot : slot - 1);
      applyBuild(p, stage);

      const cowlsOpen = slot === NACELLE_INSTALL_STATION && !moving && progress >= 0.5 && progress < 0.85;
      p.cowlAngle = approach(p.cowlAngle, cowlsOpen ? deg(40) : 0, 3, dt);
      for (const { pivot, sign } of p.cowls) pivot.rotation.y = sign * p.cowlAngle;
      setBeacon(p.beacon, moving, t);

      // live state for data displays (orders, labels): which engine, where, how far
      p.state = {
        agvId: p.id,
        serial: 560100 + generation * PRODUCT_COUNT + p.k, // unique, increasing engine number
        slot, moving, travel, progress, stage,
        stationId: slot >= 0 ? STATIONS[slot].id : null,
        stationTitle: slot >= 0 ? STATIONS[slot].title : 'Incoming buffer',
        nextStationId: slot + 1 < STATIONS.length ? STATIONS[slot + 1].id : null,
        done: STATIONS[stage].done,
      };
      const here = slot >= 0 ? `Station ${slot + 1} · ${STATIONS[slot].title}` : 'Incoming buffer';
      const next = slot + 1 < STATIONS.length ? `Station ${slot + 2} · ${STATIONS[slot + 1].title}` : 'Test cell';
      setData(p.id, {
        name: `AGV ${p.k + 1}`,
        sample: true,
        description: 'Automated guided vehicle carrying an engine along the pulse line. Every takt, all AGVs move one station forward together.',
        esn: `DEMO-ESN-${560100 + generation * PRODUCT_COUNT + p.k}`,
        location: moving ? `Moving to ${next}` : here,
        buildStage: STATIONS[stage].done,
      });
    }

    // Kit AGV timeline within the takt: out to station 6, hand over the
    // nacelle at the install point, then back to N4 where a new kit is built.
    let kz = NACELLE_DZ;
    let kitMoving = false;
    let status = 'At N4 · nacelle kit ready';
    if (!moving) {
      if (u < 4) { kz = THREE.MathUtils.lerp(NACELLE_DZ, KIT_PARK_Z, ease(u / 4)); kitMoving = true; status = 'Moving to Station 6 with nacelle kit'; }
      else if (u < DWELL / 2) { kz = KIT_PARK_Z; status = 'At Station 6 · handing over nacelle'; }
      else if (u < DWELL / 2 + 4) { kz = THREE.MathUtils.lerp(KIT_PARK_Z, NACELLE_DZ, ease((u - DWELL / 2) / 4)); kitMoving = true; status = 'Returning to N4 (empty)'; }
      else if (u < DWELL / 2 + 5) status = 'At N4 · loading next kit';
    }
    kit.position.z = kz;
    kitPanels.group.visible = moving || u < DWELL / 2 || u >= DWELL / 2 + 5;
    setBeacon(kitCart.beacon, kitMoving, t);
    setData('nacelle-kit-agv', {
      name: 'Nacelle kit AGV',
      sample: true,
      description: 'Carries a complete nacelle kit (inlet cowl, fan cowls, thrust reverser halves) from nacelle station N4 to engine station 6 once per takt.',
      location: status,
    });
  }

  update(0, 0); // fill in the AGV data before anything reads it
  return {
    group, components, stations, changed, update, afp: afp?.cell ?? null,
    // the products on the line: each engine (the order data belongs to it), the AGV carrying it, and live state
    products: products.map((p) => ({ agvId: p.id, engine: p.eng.group, state: () => p.state })),
    // nacelle stations: their bays (labels anchor on the parts in them) and the takt timing they work to
    nacelleBays,
    takt: () => ({ cycle: Math.floor(lastT / TAKT), inTakt: lastT % TAKT, dwell: DWELL, takt: TAKT }),
  };
}

// Dashed arrows on the floor marking the kit AGV's route.
function arrowPath(x, z0, z1) {
  const g = new THREE.Group();
  const n = Math.max(2, Math.floor(Math.abs(z1 - z0) / 1.2));
  for (let i = 0; i <= n; i++) {
    const a = flowArrow(0);
    a.position.set(x, FLOOR_Y + 0.015, THREE.MathUtils.lerp(z0, z1, i / n));
    a.rotation.z = -Math.PI / 2; // point toward +Z (the engine line)
    a.scale.setScalar(0.6);
    g.add(a);
  }
  return g;
}
