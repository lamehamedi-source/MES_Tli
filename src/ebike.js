// E-bike geometry (sample design, built in code from generic, public knowledge of how e-bikes are put together; not
// any manufacturer's design). Two variants share the parts: "city" (step-through frame, rigid fork, swept-back bar)
// and "trekking" (diamond frame, suspension fork, flat bar). Both have a mid-drive motor at the bottom bracket, a
// battery on the down tube, 28-inch wheels with disc brakes, a derailleur drivetrain, a display, lights, fenders, a
// rear rack and a kickstand.
//
// Bike frame: X forward (the line moves +X), Y up, Z to the rider's right (drivetrain side); origin at the bottom
// bracket. Built in metres inside a group scaled to scene units (1 unit = 1.1 m). Every mesh is tagged with the id
// of the component it belongs to (picking, details, build state).
import * as THREE from 'three';
import { collectComponents } from './components.js';
import { batteryMaterials, cellModule, bmsAndWiring, packCasing, inPackFrame } from './batteryGeometry.js';

export const UNITS_PER_METER = 1 / 1.1;
const deg = THREE.MathUtils.degToRad;

/** Where things are (metres, bike frame): axles, wheel size, frame points. */
export const GEO = {
  rearAxle: new THREE.Vector3(-0.445, 0.065, 0),
  frontAxle: new THREE.Vector3(0.672, 0.065, 0),
  wheelR: 0.351, // 700 × 40c tyre, outer radius
  headTop: new THREE.Vector3(0.528, 0.63, 0),
  headBottom: new THREE.Vector3(0.578, 0.47, 0),
  seatTop: new THREE.Vector3(-0.158, 0.52, 0),
};
/** Height of the bottom bracket above the ground with the wheels on. */
export const BB_HEIGHT = GEO.wheelR - GEO.rearAxle.y;

/** Component ids and names (the data panel and the routing use them). */
export const COMPONENTS = {
  frame: 'Frame', fork: 'Fork and headset', motor: 'Mid-drive motor', harness: 'Wiring harness and speed sensor',
  'wheel-front': 'Front wheel', 'wheel-rear': 'Rear wheel', crankset: 'Crankset and pedals', chain: 'Chain',
  cassette: 'Cassette', 'rear-derailleur': 'Rear derailleur', brakes: 'Hydraulic disc brakes', cockpit: 'Stem, handlebar and grips',
  display: 'Display and remote', saddle: 'Seatpost and saddle', battery: 'Battery pack', lights: 'Lights',
  fenders: 'Fenders', rack: 'Rear rack', kickstand: 'Kickstand',
};

const PAINT = { city: 0x6f8f72, trekking: 0x22416a };

function materials(variant) {
  return {
    paint: new THREE.MeshStandardMaterial({ color: PAINT[variant] ?? PAINT.trekking, roughness: 0.38, metalness: 0.45 }),
    black: new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.55, metalness: 0.3 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9, metalness: 0 }),
    tread: new THREE.MeshStandardMaterial({ color: 0x3a3127, roughness: 0.95, metalness: 0 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xb9c0c8, roughness: 0.3, metalness: 0.9 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.35, metalness: 0.85 }),
    chain: new THREE.MeshStandardMaterial({ color: 0x55595f, roughness: 0.4, metalness: 0.9 }),
    motor: new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.5, metalness: 0.5 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0x46c2a5, roughness: 0.4, metalness: 0.2 }),
    screen: new THREE.MeshStandardMaterial({ name: 'screen', color: 0x0b0d10, roughness: 0.2, metalness: 0.1, emissive: 0xffffff, emissiveIntensity: 0 }),
    lamp: new THREE.MeshStandardMaterial({ name: 'lamp', color: 0xeeeeee, roughness: 0.2, metalness: 0.2, emissive: 0xfff6dd, emissiveIntensity: 0 }),
    tail: new THREE.MeshStandardMaterial({ name: 'tail', color: 0x6a0b0b, roughness: 0.3, metalness: 0.2, emissive: 0xff2020, emissiveIntensity: 0 }),
    hose: new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.6, metalness: 0.1 }),
    saddle: new THREE.MeshStandardMaterial({ color: 0x2a221c, roughness: 0.7, metalness: 0.05 }),
  };
}

// ---- small geometry helpers (metres) ----

/** A straight tube between two points. */
function tube(a, b, r, m, r2 = r) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, dir.length(), 16), m);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}
/** A tube along a smooth curve through points. */
function bentTube(points, r, m, closed = false, segments = 48) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  return new THREE.Mesh(new THREE.TubeGeometry(curve, segments, r, 10, closed), m);
}
const v = (x, y, z = 0) => new THREE.Vector3(x, y, z);
function boxAt(w, h, d, m, x, y, z = 0) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  return b;
}
/** A disc (cylinder) whose axis runs along Z. */
function disc(r, thick, m, x, y, z, seg = 32) {
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, thick, seg), m);
  c.rotation.x = Math.PI / 2;
  c.position.set(x, y, z);
  return c;
}

// ---- parts ----

/** A wheel at the origin (axis along Z): tyre, rim, hub, 32 spokes, disc rotor on the left. Turned by group.rotation.z. */
function wheel(m, { rear = false } = {}) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.331, 0.02, 12, 64), m.rubber);
  const tread = new THREE.Mesh(new THREE.TorusGeometry(0.349, 0.006, 6, 64), m.tread);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.306, 0.011, 8, 64), m.alu);
  g.add(tyre, tread, rim);
  const hubLen = rear ? 0.13 : 0.1;
  g.add(disc(0.022, hubLen, m.alu, 0, 0, 0, 20), disc(0.032, 0.006, m.alu, 0, 0, hubLen / 2 - 0.006), disc(0.032, 0.006, m.alu, 0, 0, -hubLen / 2 + 0.006));
  // spokes: 16 per side, tangential (crossed), from the hub flanges to the rim
  const pos = [];
  for (let i = 0; i < 32; i++) {
    const side = i % 2 ? 1 : -1;
    const a = (i / 32) * Math.PI * 2;
    const hubA = a + (i % 4 < 2 ? 0.5 : -0.5);
    pos.push(0.03 * Math.cos(hubA), 0.03 * Math.sin(hubA), side * (hubLen / 2 - 0.006), 0.3 * Math.cos(a), 0.3 * Math.sin(a), side * 0.004);
  }
  const spokeGeo = new THREE.BufferGeometry();
  spokeGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const spokes = new THREE.LineSegments(spokeGeo, new THREE.LineBasicMaterial({ color: 0x9aa1a9 }));
  spokes.raycast = () => {};
  g.add(spokes);
  // disc rotor (left side, -Z), with cut-outs suggested by a darker ring
  g.add(disc(0.09, 0.002, m.steel, 0, 0, -hubLen / 2 - 0.004, 40), disc(0.055, 0.0025, m.black, 0, 0, -hubLen / 2 - 0.004, 24));
  return g;
}

/** Crankset at the bottom bracket: chainring on the right, two crank arms and pedals. Turned by rotation.z. */
function crankset(m) {
  const g = new THREE.Group();
  g.add(disc(0.077, 0.004, m.chain, 0, 0, 0.078, 48), disc(0.05, 0.005, m.black, 0, 0, 0.08, 24));
  for (const [side, a] of [[1, -Math.PI / 2], [-1, Math.PI / 2]]) {
    const end = v(0.17 * Math.cos(a), 0.17 * Math.sin(a), side * 0.095);
    g.add(tube(v(0, 0, side * 0.09), end, 0.011, m.black, 0.009));
    const pedal = boxAt(0.1, 0.018, 0.09, m.black, end.x, end.y, side * 0.155);
    g.add(pedal, tube(end, v(end.x, end.y, side * 0.11), 0.006, m.steel));
  }
  return g;
}

/** The chain loop on the right side: chainring top to cassette, back under through the derailleur pulleys. */
function chainLoop(m) {
  const r = GEO.rearAxle;
  const z = 0.078;
  const pts = [
    v(0, 0.077, z), v(-0.2, 0.093, z), v(r.x, r.y + 0.045, z), v(r.x - 0.045, r.y, z), v(r.x - 0.03, r.y - 0.04, z),
    v(r.x + 0.005, r.y - 0.075, z), v(r.x - 0.005, r.y - 0.135, z), v(-0.2, -0.085, z), v(0, -0.077, z), v(0.077, 0, z),
  ];
  return bentTube(pts, 0.004, m.chain, true, 120);
}

/** A saddle (top at the origin), nose toward +X. */
function saddleShape(m) {
  const g = new THREE.Group();
  const s = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 12), m.saddle);
  s.scale.set(1.35, 0.32, 0.85);
  s.position.set(-0.02, -0.025, 0);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 10), m.saddle);
  nose.scale.set(1.6, 0.35, 0.55);
  nose.position.set(0.1, -0.028, 0);
  g.add(s, nose, boxAt(0.12, 0.012, 0.04, m.steel, 0, -0.05, 0));
  return g;
}

/** The battery pack: casing (a bike on display can cut it open) with the module, BMS and wiring inside (src/batteryGeometry.js). Long axis along X. */
export function batteryPack({ cells = true } = {}) {
  const bm = batteryMaterials();
  const g = new THREE.Group();
  g.add(packCasing(bm));
  const inside = new THREE.Group();
  if (cells) {
    const { group } = cellModule(bm, { welded: true });
    group.add(bmsAndWiring(bm));
    inside.add(inPackFrame(group));
    inside.position.x = -0.03;
  }
  g.add(inside);
  return { group: g, inside, length: 0.4 };
}

/**
 * Build an e-bike. variant: 'city' | 'trekking'. detail 'full' (a bike on display) or 'line' (lighter, for the line).
 * Returns { group, components (id → { meshes }), wheels, crank, materials, shellMaterials, battery }.
 */
export function createEbike({ variant = 'trekking', shadows = true, detail = 'full' } = {}) {
  const m = materials(variant);
  const root = new THREE.Group();
  root.scale.setScalar(UNITS_PER_METER);
  const parts = new Map(); // component id → group
  const part = (id) => {
    if (!parts.has(id)) { const g = new THREE.Group(); g.name = id; parts.set(id, g); root.add(g); }
    return parts.get(id);
  };
  const { rearAxle: RA, frontAxle: FA, headTop: HT, headBottom: HB, seatTop: ST } = GEO;
  const city = variant === 'city';

  // ---- frame ----
  const frame = part('frame');
  frame.add(tube(HB.clone().add(v(0.005, -0.02)), HT.clone().add(v(-0.005, 0.02)), 0.022, m.paint)); // head tube
  frame.add(tube(v(0.06, 0.04), HB.clone().add(v(-0.01, 0.01)), 0.024, m.paint, 0.021)); // down tube
  frame.add(tube(v(-0.01, 0.03), ST, 0.018, m.paint)); // seat tube
  if (city) {
    // step-through: one low, curved tube from the seat tube to the head tube
    frame.add(bentTube([v(-0.07, 0.24), v(0.1, 0.2), v(0.35, 0.3), HB.clone().add(v(-0.03, 0.08))], 0.019, m.paint));
  } else {
    frame.add(tube(ST.clone().add(v(0.012, -0.05)), HT.clone().add(v(-0.01, -0.03)), 0.017, m.paint)); // top tube
  }
  for (const s of [-1, 1]) {
    frame.add(tube(v(-0.04, 0.0, s * 0.03), v(RA.x + 0.01, RA.y, s * 0.065), 0.011, m.paint, 0.009)); // chain stays
    frame.add(tube(ST.clone().add(v(0.0, -0.08, s * 0.02)), v(RA.x + 0.01, RA.y + 0.01, s * 0.065), 0.009, m.paint, 0.008)); // seat stays
    frame.add(boxAt(0.035, 0.03, 0.006, m.paint, RA.x, RA.y, s * 0.068)); // dropouts
  }
  frame.add(boxAt(0.07, 0.07, 0.11, m.paint, -0.01, 0.0, 0)); // motor mount (bottom bracket shell)

  // ---- fork ----
  const fork = part('fork');
  const crown = HB.clone().add(v(0.01, -0.04));
  fork.add(boxAt(0.05, 0.035, 0.14, city ? m.paint : m.black, crown.x, crown.y, 0));
  fork.add(tube(HB, HT.clone().add(v(-0.005, 0.05)), 0.0145, m.alu)); // steerer
  for (const s of [-1, 1]) {
    if (city) {
      fork.add(bentTube([v(crown.x, crown.y, s * 0.055), v(0.63, 0.25, s * 0.052), v(FA.x - 0.005, FA.y + 0.06, s * 0.052), v(FA.x, FA.y, s * 0.052)], 0.012, m.paint, false, 24));
    } else {
      const top = v(crown.x + 0.002, crown.y + 0.02, s * 0.055);
      const mid = v(0.627, 0.26, s * 0.055);
      fork.add(tube(top, mid, 0.017, m.alu)); // stanchions
      fork.add(tube(mid.clone().add(v(0.008, 0.06)), v(FA.x, FA.y + 0.01, s * 0.055), 0.022, m.black, 0.02)); // lowers
    }
  }
  if (!city) fork.add(boxAt(0.05, 0.04, 0.13, m.black, 0.633, 0.29, 0)); // fork arch

  // ---- motor (mid drive) and harness ----
  const motor = part('motor');
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.1, 32), m.motor);
  housing.rotation.x = Math.PI / 2;
  housing.position.set(0.02, -0.02, 0);
  motor.add(housing, boxAt(0.13, 0.08, 0.098, m.motor, 0.07, 0.02, 0), boxAt(0.06, 0.012, 0.101, m.stripe, 0.07, 0.05, 0));
  const harness = part('harness');
  harness.add(bentTube([v(0.12, 0.04, 0.035), v(0.35, 0.27, 0.03), v(0.52, 0.44, 0.03), v(0.57, 0.62, 0.035), v(0.6, 0.7, 0.03)], 0.004, m.hose, false, 40));
  harness.add(boxAt(0.02, 0.015, 0.012, m.black, RA.x + 0.05, RA.y + 0.02, -0.075)); // speed sensor at the rear disc

  // ---- wheels ----
  const wheels = [];
  for (const [id, at, rear] of [['wheel-front', FA, false], ['wheel-rear', RA, true]]) {
    const w = wheel(m, { rear });
    w.position.copy(at);
    part(id).add(w);
    wheels.push(w);
  }

  // ---- drivetrain ----
  const crank = crankset(m);
  part('crankset').add(crank);
  part('chain').add(chainLoop(m));
  const cassette = part('cassette');
  for (let i = 0; i < 9; i++) cassette.add(disc(0.022 + i * 0.0055, 0.0025, m.steel, RA.x, RA.y, 0.06 - i * 0.004, 28));
  const der = part('rear-derailleur');
  der.add(boxAt(0.03, 0.06, 0.015, m.black, RA.x - 0.02, RA.y - 0.04, 0.09));
  der.add(disc(0.012, 0.006, m.black, RA.x - 0.03, RA.y - 0.04, 0.078, 16), disc(0.012, 0.006, m.black, RA.x + 0.005, RA.y - 0.075 + 0.0 - 0.06, 0.078, 16));
  der.add(boxAt(0.012, 0.09, 0.006, m.black, RA.x - 0.012, RA.y - 0.085, 0.085));

  // ---- cockpit, display, brakes ----
  const cockpit = part('cockpit');
  const steerTop = HT.clone().add(v(-0.005, 0.06));
  const stemEnd = steerTop.clone().add(v(0.07, city ? 0.05 : 0.025));
  cockpit.add(tube(steerTop, stemEnd, 0.016, m.black));
  const barPts = city
    ? [v(-0.08, 0.02, -0.3), v(0.0, 0.01, -0.2), v(0.0, 0, 0), v(0.0, 0.01, 0.2), v(-0.08, 0.02, 0.3)]
    : [v(-0.03, 0.01, -0.31), v(0.0, 0.003, -0.15), v(0.0, 0, 0), v(0.0, 0.003, 0.15), v(-0.03, 0.01, 0.31)];
  const bar = bentTube(barPts.map((p) => p.add(stemEnd)), 0.011, m.black, false, 32);
  cockpit.add(bar);
  for (const s of [-1, 1]) {
    const end = barPts[s < 0 ? 0 : 4];
    cockpit.add(tube(end.clone().add(v(0.02, 0, -s * 0.11)), end.clone(), 0.016, m.rubber));
  }
  const display = part('display');
  const screenBox = boxAt(0.065, 0.012, 0.045, m.black, stemEnd.x + 0.015, stemEnd.y + 0.03, 0);
  screenBox.rotation.z = deg(25);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.048, 0.034), m.screen);
  screen.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
  screen.rotateX(deg(25));
  screen.position.set(stemEnd.x + 0.013, stemEnd.y + 0.037, 0);
  display.add(screenBox, screen, boxAt(0.03, 0.02, 0.025, m.black, barPts[1].x - 0.01, barPts[1].y + 0.012, barPts[1].z + 0.05));
  const brakes = part('brakes');
  for (const s of [-1, 1]) {
    const p = barPts[s < 0 ? 1 : 3];
    brakes.add(tube(p.clone().add(v(0.01, 0, s * 0.04)), p.clone().add(v(0.09, -0.02, s * 0.1)), 0.005, m.alu));
    brakes.add(boxAt(0.035, 0.025, 0.025, m.black, p.x, p.y + 0.01, p.z + s * 0.035));
  }
  brakes.add(boxAt(0.05, 0.04, 0.02, m.black, FA.x - 0.06, FA.y + 0.07, -0.07)); // front caliper
  brakes.add(boxAt(0.05, 0.04, 0.02, m.black, RA.x + 0.06, RA.y + 0.07, -0.08)); // rear caliper
  brakes.add(bentTube([stemEnd.clone().add(v(0, 0, -0.12)), v(0.58, 0.55, -0.06), v(0.62, 0.3, -0.07), v(FA.x - 0.06, FA.y + 0.09, -0.07)], 0.003, m.hose, false, 30));
  brakes.add(bentTube([stemEnd.clone().add(v(0, 0, 0.12)), v(0.5, 0.45, -0.03), v(0.2, 0.16, -0.035), v(-0.1, 0.06, -0.05), v(RA.x + 0.06, RA.y + 0.09, -0.08)], 0.003, m.hose, false, 40));

  // ---- saddle ----
  const seat = part('saddle');
  const postTop = ST.clone().add(v(-0.05, 0.2));
  seat.add(tube(ST.clone().add(v(0.01, -0.04)), postTop, 0.0136, m.alu));
  const sad = saddleShape(m);
  sad.position.copy(postTop).add(v(0.0, 0.055));
  seat.add(sad);

  // ---- battery on the down tube ----
  const bat = batteryPack({ cells: detail === 'full' });
  const dtA = v(0.06, 0.04), dtB = HB.clone().add(v(-0.01, 0.01));
  const dtDir = dtB.clone().sub(dtA).normalize();
  bat.group.position.copy(dtA).lerp(dtB, 0.47).addScaledVector(v(-dtDir.y, dtDir.x), 0.058);
  bat.group.rotation.z = Math.atan2(dtDir.y, dtDir.x);
  part('battery').add(bat.group);

  // ---- lights, fenders, rack, kickstand ----
  const lights = part('lights');
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.05, 20), m.black);
  head.rotation.z = -Math.PI / 2;
  head.position.copy(crown).add(v(0.05, 0.01));
  const lens = disc(0.021, 0.004, m.lamp, 0, 0, 0, 20);
  lens.rotation.set(0, Math.PI / 2, 0);
  lens.position.copy(head.position).add(v(0.026, 0));
  lights.add(head, lens);
  const rackEnd = v(RA.x - 0.2, 0.47);
  const tail = boxAt(0.012, 0.025, 0.06, m.tail, rackEnd.x - 0.01, rackEnd.y - 0.025, 0);
  lights.add(tail);

  const fenders = part('fenders');
  for (const [at, a0, len] of [[FA, deg(-10), deg(150)], [RA, deg(10), deg(165)]]) {
    const f = new THREE.Mesh(new THREE.TorusGeometry(0.372, 0.024, 6, 40, len), m.black);
    f.scale.z = 1.1;
    f.rotation.z = at === FA ? a0 : Math.PI - a0 - len;
    f.position.copy(at);
    fenders.add(f);
  }
  const rack = part('rack');
  for (const s of [-1, 1]) {
    rack.add(tube(v(-0.17, 0.46, s * 0.06), v(rackEnd.x, rackEnd.y, s * 0.06), 0.006, m.alu));
    rack.add(tube(v(rackEnd.x + 0.03, rackEnd.y, s * 0.06), v(RA.x, RA.y + 0.01, s * 0.075), 0.006, m.alu));
  }
  for (let i = 0; i < 4; i++) rack.add(tube(v(-0.2 - i * 0.08, 0.465, -0.06), v(-0.2 - i * 0.08, 0.465, 0.06), 0.004, m.alu));
  const kick = part('kickstand');
  kick.add(tube(v(-0.2, 0.0, -0.05), v(-0.32, -BB_HEIGHT + 0.01, -0.16), 0.008, m.black));

  // tag and shadows; then the component map (each component gets its own material copies, for hovering)
  for (const [id, g] of parts) {
    g.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.componentId = id;
      o.castShadow = shadows;
      o.receiveShadow = shadows;
    });
  }
  bat.inside.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  const components = collectComponents(root);
  // the materials in use, by name (the copies): a bike on display can light the display and lamps and cut the casing open
  const named = (name) => {
    const out = new Set();
    root.traverse((o) => { if (o.isMesh && o.material.name === name) out.add(o.material); });
    return [...out];
  };

  return {
    group: root, components, wheels, crank, parts, variant, battery: bat,
    shellMaterials: named('casing'), screens: named('screen'), lamps: named('lamp'), tailLamps: named('tail'),
  };
}
