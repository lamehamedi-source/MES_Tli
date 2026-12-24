// Products: the e-bikes built on the assembly line (sample designs). Two models share one routing and are built mixed
// on the same line: "City" (step-through frame, rigid fork) and "Trekking" (diamond frame, suspension fork). The
// product owns its geometry (src/ebike.js), its bill of materials and its routing: which operation installs which
// components. The line only moves the carrier; the build state shown on a bike follows from the operations done on it.
import * as THREE from 'three';
import { definePackage } from '../catalog/catalog.js';
import { createEbike, BB_HEIGHT, UNITS_PER_METER } from '../ebike.js';

/** Routing: operation, what it installs, and the build state once done (operation i at work centre i of the line). */
export const EBIKE_ROUTING = [
  { op: '0010', title: 'Frame & fork', installs: ['frame', 'fork', 'kickstand'], done: 'Frame and fork mounted' },
  { op: '0020', title: 'Drive unit & harness', installs: ['motor', 'harness'], done: 'Motor and harness fitted' },
  { op: '0030', title: 'Wheels & tyres', installs: ['wheel-front', 'wheel-rear', 'cassette'], done: 'Wheels fitted' },
  { op: '0040', title: 'Drivetrain', installs: ['crankset', 'chain', 'rear-derailleur'], done: 'Drivetrain fitted and adjusted' },
  { op: '0050', title: 'Brakes, cockpit & lights', installs: ['brakes', 'cockpit', 'display', 'lights', 'saddle'], done: 'Brakes bled, cockpit and lights fitted' },
  { op: '0060', title: 'Battery fitting & fenders', installs: ['battery', 'fenders', 'rack'], consumes: 'ebike.battery-pack', done: 'Battery fitted and paired' },
  { op: '0070', title: 'End-of-line test & packing', installs: [], done: 'Tested, ready for packing' },
];

const hitbox = new THREE.MeshBasicMaterial({ visible: false });

function defineBike({ id, name, variant, partNumber, description, bom }) {
  return definePackage({
    id, kind: 'product', name, category: 'E-bikes', partNumber, description, bom,
    routing: EBIKE_ROUTING,
    params: {
      // display: a bike on display (full detail, battery with its cells; none in the sample site); build: a bike in
      // work on the line (lighter)
      mode: { type: 'enum', options: ['display', 'build'], default: 'build' },
      shadows: { type: 'boolean', default: false },
      scale: { type: 'number', default: 1, min: 0.5, max: 3, label: 'Bike scale' },
    },
    tags: {
      opDone: { dir: 'out', stType: 'INT', desc: 'Operations completed (0..7)' },
    },
    // bike frame: X forward, Y up, the bottom bracket at the origin (the carrier's stand holds it there)
    build({ mode, shadows, scale }, ctx) {
      const routing = ctx.package?.routing ?? EBIKE_ROUTING;
      const object = new THREE.Group();
      object.scale.setScalar(scale);
      const bike = createEbike({ variant, shadows, detail: mode === 'display' ? 'full' : 'line' });
      object.add(bike.group);
      const api = { bike, opsDone: -1, wheelLift: BB_HEIGHT * UNITS_PER_METER };
      if (mode === 'display') return { object, api, components: bike.components };

      // in build: each installed component is picked on its own; an invisible box around the bike stands for the whole
      // bike, picked instead of the components once setWhole(true) (the line does so at its last station)
      bike.group.traverse((o) => { if (o.isLineSegments) o.raycast = () => {}; });
      const meshes = [];
      bike.group.traverse((o) => { if (o.isMesh && o.userData.componentId) meshes.push(o); });
      const hb = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.1, 0.7), hitbox);
      hb.position.set(0.1, 0.2, 0);
      object.add(hb);
      const none = () => {};
      let whole = null;
      Object.assign(api, {
        hitbox: hb,
        componentMeshes: meshes,
        /** Pick the bike as a whole (true) or component by component (false). */
        setWhole(on) {
          if (whole === on) return;
          whole = on;
          hb.raycast = on ? THREE.Mesh.prototype.raycast : none;
          for (const m of meshes) m.raycast = on ? none : THREE.Mesh.prototype.raycast;
        },
        /** The components installed by the first n operations of the routing. */
        installed: new Set(),
        /** Show the components installed by the first n operations of the routing (n = -1: just received). */
        setOpsDone(n) {
          if (api.opsDone === n) return;
          api.opsDone = n;
          const { installed } = api;
          installed.clear();
          routing.slice(0, Math.max(1, n + 1)).forEach((op) => (op.installs ?? []).forEach((c) => installed.add(c)));
          for (const [cid, g] of bike.parts) g.visible = installed.has(cid);
        },
      });
      return { object, api };
    },
  });
}

const BOM = (model) => [
  { item: `ebike.frame-${model}`, qty: 1, note: 'painted frame received at 0010' },
  { item: 'ebike.drive-unit', qty: 1, note: 'mid-drive motor, 85 Nm (sample value)' },
  { item: 'ebike.wheelset-28', qty: 1 },
  { item: 'ebike.drivetrain-9s', qty: 1 },
  { item: 'ebike.brake-set', qty: 1, note: 'hydraulic disc brakes' },
  { item: 'ebike.cockpit-kit', qty: 1 },
  { item: 'ebike.battery-pack', qty: 1, note: 'built on the battery line, consumed at 0060' },
];

export const EBIKE_CITY = defineBike({
  id: 'ebike.city', name: 'Voltaro City e-bike', variant: 'city', partNumber: 'DEMO-VT-CITY-28',
  description: 'Step-through city e-bike: mid-drive motor, 36 V 540 Wh battery on the down tube, 28" wheels, rigid fork, 9-speed, hydraulic disc brakes, lights, fenders and rack. Sample product.',
  bom: BOM('city'),
});

export const EBIKE_TREKKING = defineBike({
  id: 'ebike.trekking', name: 'Voltaro Trekking e-bike', variant: 'trekking', partNumber: 'DEMO-VT-TREK-28',
  description: 'Diamond-frame trekking e-bike: mid-drive motor, 36 V 540 Wh battery on the down tube, 28" wheels, suspension fork, 9-speed, hydraulic disc brakes, lights, fenders and rack. Sample product.',
  bom: BOM('trekking'),
});
