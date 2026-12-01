// A 7-station pulse line for LEAP final assembly. Each bay shows the engine
// at that stage of the build on an AGV cart, with operators, a workbench,
// a tool cart, a station monitor and an overhead sign. The sequence is
// illustrative, based on public descriptions of the LEAP lines (see README).
import * as THREE from 'three';
import { createEngine, collectComponents } from './engine.js';
import { createMannequin } from './mannequin.js';

const FLOOR_Y = -1.3;
const BAY_WIDTH = 6;     // along the line (world X)
const BAY_DEPTH = 7;     // across the line (world Z)
const LINE_Z = -11;      // line centre, behind the showcase engine
const UNITS_PER_METER = 1.8 / 1.98;

// Which engine components are installed by the end of each station.
// The hub (rotor/flow path) is always shown.
const CORE = ['hpc', 'combustor', 'hpt'];
const LPT = [...CORE, 'lpt', 'exhaust-plug'];
const FAN_MODULE = [...LPT, 'booster', 'ogv'];
const FAN = [...FAN_MODULE, 'fan', 'spinner'];
const DRESSED = [...FAN, 'core-cowl'];
const NACELLE = [...DRESSED, 'inlet-cowl', 'fan-cowl-lh', 'fan-cowl-rh', 'thrust-reverser-lh', 'thrust-reverser-rh'];

export const STATIONS = [
  { id: 'station-1', title: 'Core receiving & kitting', build: CORE },
  { id: 'station-2', title: 'LP turbine module', build: LPT },
  { id: 'station-3', title: 'Fan & booster module', build: FAN_MODULE },
  { id: 'station-4', title: 'Fan blades & spinner', build: FAN },
  { id: 'station-5', title: 'Externals dressing', build: DRESSED, externals: true },
  { id: 'station-6', title: 'Nacelle fit check', build: NACELLE, externals: true, cowlsOpen: true },
  { id: 'station-7', title: 'Final inspection & dispatch', build: NACELLE, externals: true },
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

// Yellow floor markings around a bay.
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

// AGV cart with a cradle under the fan case and a post under the core.
// Engine axis is at y = 0, intake at local x = -2.
function agvWithCradle() {
  const g = new THREE.Group();
  g.add(box(4.4, 0.12, 2.0, mat.agv, 0.2, FLOOR_Y + 0.06, 0));
  // Wheels / bumpers.
  for (const sx of [-1.8, 2.2]) for (const sz of [-0.85, 0.85]) g.add(box(0.25, 0.08, 0.15, mat.dark, sx, FLOOR_Y + 0.04, sz));
  // Arc saddle under the fan case (lathe y ≈ 1.0 → world x = -1.0).
  const arc = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.06, 8, 24, deg(110)), mat.cradle);
  // Torus arcs start at angle 0 in the XY plane: spin to centre the arc on the
  // bottom (-90°), then turn the plane to face along the engine axis.
  arc.rotation.set(0, Math.PI / 2, -deg(145));
  arc.position.set(-1.0, 0, 0);
  g.add(arc);
  // Post under the core (lathe y ≈ 3.0 → world x = 1.0), up to the core cowl.
  const postH = -0.5 - (FLOOR_Y + 0.12);
  g.add(box(0.14, postH, 0.14, mat.cradle, 1.0, FLOOR_Y + 0.12 + postH / 2, 0));
  g.add(box(0.4, 0.06, 0.4, mat.cradle, 1.0, -0.5 - 0.03, 0));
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

function monitor(n, title) {
  const g = new THREE.Group();
  g.add(box(0.06, 1.5, 0.06, mat.steel, 0, FLOOR_Y + 0.75, 0));
  g.add(box(0.5, 0.04, 0.5, mat.steel, 0, FLOOR_Y + 0.02, 0));
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 0.55),
    new THREE.MeshBasicMaterial({ map: textTexture([`STATION ${n}`, title, 'Status: in work'], { width: 512, height: 320 }) }),
  );
  screen.position.set(0, FLOOR_Y + 1.6, 0.04);
  g.add(box(0.96, 0.6, 0.06, mat.dark, 0, FLOOR_Y + 1.6, 0), screen);
  return g;
}

function overheadSign(n, title) {
  const g = new THREE.Group();
  const tex = textTexture([`STATION ${n}`, title]);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  sign.position.y = 3.4;
  g.add(sign);
  for (const x of [-1.5, 1.5]) g.add(box(0.02, 0.9, 0.02, mat.steel, x, 4.3, 0));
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

// Open the fan cowls on their top hinge, like a nacelle being serviced.
function openFanCowls(eng, angle = deg(40)) {
  // Lathe space: world up is lathe -X, so the hinge line is at x = -1.0.
  for (const [id, sign] of [['fan-cowl-lh', -1], ['fan-cowl-rh', 1]]) {
    const pivot = new THREE.Group();
    pivot.position.set(-1.0, 0, 0);
    pivot.rotation.y = sign * angle;
    eng.group.add(pivot);
    for (const mesh of eng.components.get(id).meshes) {
      pivot.add(mesh);
      mesh.position.set(1.0, 0, 0);
    }
  }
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

export function createAssemblyLine() {
  const group = new THREE.Group();
  group.position.z = LINE_Z;
  const operators = [];
  const stations = [];

  STATIONS.forEach((st, i) => {
    const n = i + 1;
    const cx = (i - (STATIONS.length - 1) / 2) * BAY_WIDTH;
    const bay = new THREE.Group();
    bay.position.x = cx;
    group.add(bay);

    bay.add(bayFloor(n), agvWithCradle());

    // Engine at this build stage.
    const eng = createEngine({ shadows: false });
    eng.group.rotation.z = -Math.PI / 2;
    eng.group.position.x = -2;
    for (const [id, c] of eng.components) {
      if (!st.build.includes(id)) for (const m of c.meshes) m.visible = false;
    }
    if (st.cowlsOpen) openFanCowls(eng);
    bay.add(eng.group);
    // Bay engines aren't picked blade by blade: an invisible box stands in.
    eng.group.traverse((o) => { if (o.isMesh) o.raycast = () => {}; });
    bay.add(box(4.6, 2.4, 2.4, mat.hitbox, 0.1, 0, 0));
    if (st.externals) bay.add(externals());

    const bench = workbench();
    bench.position.set(-0.5, 0, -BAY_DEPTH / 2 + 0.8);
    const cart = toolCart();
    cart.position.set(BAY_WIDTH / 2 - 0.8, 0, -BAY_DEPTH / 2 + 1.4);
    const screen = monitor(n, st.title);
    screen.position.set(BAY_WIDTH / 2 - 0.6, 0, BAY_DEPTH / 2 - 0.8);
    screen.rotation.y = -0.5;
    bay.add(bench, cart, screen, overheadSign(n, st.title));

    // Operators: one at the front of the engine, one at the back by the bench.
    for (const [x, z, ry] of [[-0.3, 1.9, Math.PI], [1.6, -1.8, 0.2]]) {
      const op = createMannequin();
      op.group.scale.setScalar(UNITS_PER_METER);
      op.group.position.set(x, FLOOR_Y, z);
      op.group.rotation.y = ry;
      bay.add(op.group);
      operators.push(op);
    }
    if (i < STATIONS.length - 1) bay.add(flowArrow(BAY_WIDTH / 2));

    // Everything in the bay belongs to the station when picking.
    bay.traverse((o) => { if (o.isMesh) o.userData.componentId = st.id; });

    stations.push({
      id: st.id,
      title: st.title,
      center: new THREE.Vector3(cx, 0, LINE_Z),
    });
  });

  group.add(crane(STATIONS.length * BAY_WIDTH));

  // No shadow casting on the line: the sun's shadow map covers the showcase engine.
  group.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  const components = collectComponents(group);

  return {
    group,
    components,
    stations,
    update(t) { operators.forEach((op, i) => op.update(t + i * 1.7)); },
  };
}
