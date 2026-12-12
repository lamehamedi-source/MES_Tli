// Product: LEAP-1A engine build (sample). The product owns its geometry (src/engine.js), its bill of materials and
// its routing: which operation installs which modules, and at which work centre. The line only moves the carrier;
// the build state shown on an engine follows from the operations completed on it.
import * as THREE from 'three';
import { definePackage } from '../catalog/catalog.js';
import { createEngine, NACELLE_PANEL_IDS } from '../engine.js';

const CORE = ['hpc', 'combustor', 'hpt'];
const LPT = ['lpt', 'exhaust-plug'];
const FAN_MODULE = ['booster', 'ogv'];
const FAN = ['fan', 'spinner'];

/** Routing: operation, what it installs, and the build state once done. The line file maps operations to its work centres
 * (in routing order). The server manifest (public/factory/packages/leap.leap-1a.json) can override it. */
export const LEAP_ROUTING = [
  { op: '0010', title: 'Core receiving & kitting', installs: CORE, done: 'HP core module received' },
  { op: '0020', title: 'LP turbine module', installs: LPT, done: 'LP turbine installed' },
  { op: '0030', title: 'Fan & booster module', installs: FAN_MODULE, done: 'Fan & booster module mated' },
  { op: '0040', title: 'Fan blades & spinner', installs: FAN, done: 'Fan blades & spinner fitted' },
  { op: '0050', title: 'Externals dressing', installs: ['core-cowl', 'externals'], done: 'Externals & core cowl fitted' },
  { op: '0060', title: 'Nacelle fit check', installs: NACELLE_PANEL_IDS, consumes: 'leap.nacelle-kit', done: 'Nacelle fitted' },
  { op: '0070', title: 'Final inspection & dispatch', installs: [], done: 'Inspected, ready for test cell' },
];

const mat = {
  steel: new THREE.MeshStandardMaterial({ color: 0x8c949e, roughness: 0.4, metalness: 0.8 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1d2128, roughness: 0.5, metalness: 0.4 }),
  harness: new THREE.MeshStandardMaterial({ color: 0x2f6f4f, roughness: 0.5, metalness: 0.2 }),
  tube: new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.3, metalness: 0.9 }),
  hitbox: new THREE.MeshBasicMaterial({ visible: false }),
};
const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };

// Externals (part of the engine): accessory gearbox under the fan case, harnesses and tubes along the core.
// Engine frame: axis along X at y = 0, intake toward -X.
function externals() {
  const g = new THREE.Group();
  g.add(box(0.7, 0.22, 0.35, mat.steel, -0.6, -0.72, 0.35), box(0.18, 0.18, 0.18, mat.dark, -0.95, -0.72, 0.6));
  for (const [r, a, m] of [[0.62, 30, mat.harness], [0.62, 150, mat.tube], [0.6, -60, mat.tube], [0.63, 210, mat.harness]]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.6, 8), m);
    t.rotation.z = Math.PI / 2;
    const rad = THREE.MathUtils.degToRad(a);
    t.position.set(0.4, r * Math.sin(rad), r * Math.cos(rad));
    g.add(t);
  }
  return g;
}

// Hinge the fan cowls on their top line so they can swing open (lathe space: world up is lathe -X).
function hingeFanCowls(eng) {
  return [['fan-cowl-lh', -1], ['fan-cowl-rh', 1]].map(([id, sign]) => {
    const pivot = new THREE.Group();
    pivot.position.set(-1.0, 0, 0);
    eng.group.add(pivot);
    for (const mesh of eng.components.get(id).meshes) { pivot.add(mesh); mesh.position.set(1.0, 0, 0); }
    return { pivot, sign };
  });
}

export const LEAP_1A = definePackage({
  id: 'leap.leap-1a',
  kind: 'product',
  name: 'LEAP-1A engine',
  category: 'Engines',
  partNumber: 'DEMO-LEAP1A-BUILD',
  description: 'Turbofan engine build: HP core, LP turbine, fan and booster modules, externals and nacelle. Sample product.',
  bom: [
    { item: 'leap.hp-core', qty: 1, note: 'received at 0010' },
    { item: 'leap.lpt-module', qty: 1 },
    { item: 'leap.fan-module', qty: 1 },
    { item: 'leap.fan-blade', qty: 18 },
    { item: 'leap.externals-kit', qty: 1 },
    { item: 'leap.nacelle-kit', qty: 1, note: 'built on the nacelle line, consumed at 0060' },
  ],
  routing: LEAP_ROUTING,
  params: {
    // display: the showcase engine (whole, components selectable one by one); build: an engine in work on the line
    mode: { type: 'enum', options: ['display', 'build'], default: 'build' },
    shadows: { type: 'boolean', default: false },
    scale: { type: 'number', default: 1, min: 0.5, max: 1.5, label: 'Engine scale' },
  },
  tags: {
    opDone: { dir: 'out', stType: 'INT', desc: 'Operations completed (0..7)' },
  },
  // engine frame: axis along X at y = 0, the engine's origin 2 units behind the intake, so (0,0,0) sits over its middle
  // ctx.package: this package (or one built on it, like the LEAP-1B): its routing says what each operation installs
  build({ mode, shadows, scale }, ctx) {
    const routing = ctx.package?.routing ?? LEAP_ROUTING;
    const object = new THREE.Group();
    object.scale.setScalar(scale);
    // the showcase (display) has every blade, for the cutaway; engines in build on the line are lighter
    const eng = createEngine({ shadows, detail: mode === 'display' ? 'full' : 'line' });
    eng.group.rotation.z = -Math.PI / 2;
    eng.group.position.x = -2;
    object.add(eng.group);
    const api = { lp: eng.lp, hp: eng.hp, engine: eng, opsDone: -1 };
    if (mode === 'display') return { object, api, components: eng.components };

    // in build: the engine is picked as a whole (an invisible box stands in), so drop the component ids
    eng.group.traverse((o) => { if (o.isMesh) { delete o.userData.componentId; o.raycast = () => {}; } });
    const ext = externals();
    object.add(ext, box(4.6, 2.3, 2.4, mat.hitbox, 0.1, 0.05, 0));
    const cowls = hingeFanCowls(eng);
    const modules = new Map([...eng.components].map(([id, c]) => [id, c.meshes]));
    modules.set('externals', [ext]);
    let cowlAngle = 0;
    Object.assign(api, {
      /** Show the modules installed by the first n operations of the routing (n = -1: just received). */
      setOpsDone(n) {
        if (api.opsDone === n) return;
        api.opsDone = n;
        const installed = new Set(['hub']);
        routing.slice(0, Math.max(1, n + 1)).forEach((op) => (op.installs ?? []).forEach((id) => installed.add(id)));
        for (const [id, meshes] of modules) for (const m of meshes) m.visible = installed.has(id);
      },
      /** Open the fan cowls toward `target` radians (eased), for the nacelle fit check. */
      easeCowls(target, dt) {
        cowlAngle += (target - cowlAngle) * (1 - Math.exp(-dt * 3));
        for (const { pivot, sign } of cowls) pivot.rotation.y = sign * cowlAngle;
      },
    });
    return { object, api };
  },
});
