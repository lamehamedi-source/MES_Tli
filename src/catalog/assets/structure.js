// Asset packages: building and floor structure (building shell, bays, floor markings, signs, overhead crane).
import * as THREE from 'three';
import { definePackage } from '../catalog.js';
import { createBuilding } from '../../building.js';
import { mat, box, textTexture, UNITS_PER_METER } from './common.js';

definePackage({
  id: 'sf.building', kind: 'asset', name: 'Factory building', category: 'Structure',
  description: 'Steel building from Open Industry Project modules (walls, roof, docks, doors), on a 10 m grid.',
  params: {
    lengthSections: { type: 'number', default: 7, min: 1, max: 20, label: 'Length (10 m sections)' },
    widthSections: { type: 'number', default: 5, min: 1, max: 20, label: 'Width (10 m sections)' },
    docksAtZ: { type: 'string', default: '', label: 'Docks at world Z (comma-separated)' },
    doorsAt: { type: 'string', default: '1', label: 'Front doors at cells (comma-separated)' },
  },
  // ctx.position: where the instance stands (the building's footprint centre on the floor)
  build(p, ctx) {
    const list = (s) => s.split(',').map((v) => v.trim()).filter(Boolean).map(Number);
    const b = createBuilding({
      lengthSections: p.lengthSections, widthSections: p.widthSections, center: ctx.position ?? new THREE.Vector3(),
      unitsPerMeter: UNITS_PER_METER, docksAtZ: list(p.docksAtZ), doorsAt: list(p.doorsAt),
    });
    b.group.traverse((o) => { if (o.isMesh) o.raycast = () => {}; });
    return { object: b.group, api: b };
  },
});

definePackage({
  id: 'sf.bay-floor', kind: 'asset', name: 'Work bay floor marking', category: 'Structure',
  params: {
    width: { type: 'number', default: 6, unit: 'units' },
    depth: { type: 'number', default: 7, unit: 'units' },
    label: { type: 'string', default: '1', label: 'Painted bay number' },
  },
  build({ width, depth, label }) {
    const g = new THREE.Group();
    const w = width - 0.2;
    const floor = box(w, 0.02, depth, mat.bay, 0, 0.01, 0);
    floor.receiveShadow = true;
    const t = 0.08;
    // the stripes take the work centre's status colour (setStatus); their own material per bay
    const stripe = mat.stripe.clone();
    const stripes = [
      box(w, 0.025, t, stripe, 0, 0.012, depth / 2), box(w, 0.025, t, stripe, 0, 0.012, -depth / 2),
      box(t, 0.025, depth, stripe, -w / 2, 0.012, 0), box(t, 0.025, depth, stripe, w / 2, 0.012, 0)];
    g.add(floor, ...stripes);
    // a wider status band inside the stripes, shown while a status is set
    const band = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    const bandFrame = new THREE.Group();
    const bt = 0.25;
    for (const [sx, sz, x, z] of [[w, bt, 0, depth / 2 - bt / 2 - t], [w, bt, 0, -depth / 2 + bt / 2 + t], [bt, depth - 2 * t, -w / 2 + bt / 2 + t, 0], [bt, depth - 2 * t, w / 2 - bt / 2 - t, 0]]) {
      const m = band.clone();
      m.scale.set(sx - (sz === bt ? 2 * t : 0), sz, 1);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.024, z);
      m.raycast = () => {};
      bandFrame.add(m);
    }
    bandFrame.visible = false;
    g.add(bandFrame);
    const tag = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 0.8),
      new THREE.MeshStandardMaterial({ map: textTexture([label], { width: 256, height: 128, bg: '#323843' }), roughness: 0.8 }),
    );
    tag.rotation.x = -Math.PI / 2;
    tag.position.set(-width / 2 + 1.1, 0.03, depth / 2 - 0.6);
    g.add(tag);
    let current = null;
    return {
      object: g,
      api: {
        /** Show a status colour (CSS colour) on the bay's markings; null: the painted yellow again. */
        setStatus(color) {
          if (color === current) return;
          current = color;
          // the meshes' materials as they are now (the layout may have given them their own copies)
          for (const m of stripes) m.material.color.set(color ?? mat.stripe.color);
          bandFrame.visible = !!color;
          if (color) for (const m of bandFrame.children) m.material.color.set(color);
        },
      },
    };
  },
});

function arrowMesh() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.3, -0.18).lineTo(0.15, -0.18).lineTo(0.15, -0.35).lineTo(0.45, 0).lineTo(0.15, 0.35).lineTo(0.15, 0.18).lineTo(-0.3, 0.18).closePath();
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat.stripe);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.015;
  m.raycast = () => {};
  return m;
}

definePackage({
  id: 'sf.floor-arrow', kind: 'asset', name: 'Flow arrow (floor marking)', category: 'Structure',
  description: 'Painted arrow showing the flow direction (+X, turn the instance to point elsewhere).',
  params: { count: { type: 'number', default: 1, min: 1, max: 40 }, spacing: { type: 'number', default: 1.2 }, scale: { type: 'number', default: 1 } },
  build({ count, spacing, scale }) {
    const g = new THREE.Group();
    for (let i = 0; i < count; i++) { const a = arrowMesh(); a.position.x = i * spacing; a.scale.setScalar(scale); g.add(a); }
    return { object: g };
  },
});

definePackage({
  id: 'sf.overhead-sign', kind: 'asset', name: 'Overhead station sign', category: 'Structure',
  params: {
    heading: { type: 'string', default: 'STATION' },
    title: { type: 'string', default: '' },
    height: { type: 'number', default: 4.7, unit: 'units above floor' },
    hangFrom: { type: 'number', default: 6.05, unit: 'units above floor' },
  },
  build({ heading, title, height, hangFrom }) {
    const g = new THREE.Group();
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), new THREE.MeshBasicMaterial({ map: textTexture([heading, title]), side: THREE.DoubleSide }));
    sign.position.y = height;
    g.add(sign);
    for (const x of [-1.5, 1.5]) g.add(box(0.02, hangFrom - height - 0.45, 0.02, mat.steel, x, (hangFrom + height + 0.45) / 2, 0));
    return { object: g };
  },
});

definePackage({
  id: 'sf.bridge-crane', kind: 'asset', name: 'Overhead bridge crane', category: 'Equipment',
  description: 'Runway beams on columns along the line, with a bridge and hoist.',
  params: {
    length: { type: 'number', default: 42, unit: 'units' },
    span: { type: 'number', default: 7, unit: 'units' },
    columnSpacing: { type: 'number', default: 12, unit: 'units' },
    railHeight: { type: 'number', default: 6.1, unit: 'units above floor' },
  },
  tags: { hoistPosition: { dir: 'out', stType: 'REAL', desc: 'Bridge position along the runway' } },
  build({ length, span, columnSpacing, railHeight: y }) {
    const g = new THREE.Group();
    for (const z of [-span / 2, span / 2]) {
      g.add(box(length, 0.25, 0.25, mat.crane, 0, y, z));
      for (let x = -length / 2; x <= length / 2 + 0.01; x += columnSpacing) g.add(box(0.25, y, 0.25, mat.crane, x, y / 2, z));
    }
    const bridge = new THREE.Group();
    bridge.add(box(0.3, 0.3, span, mat.crane, 0, y + 0.25, 0), box(0.5, 0.4, 0.5, mat.dark, 0, y - 0.05, 0),
      box(0.02, 1.6, 0.02, mat.steel, 0, y - 1.05, 0), box(0.15, 0.2, 0.08, mat.steel, 0, y - 1.95, 0));
    g.add(bridge);
    return { object: g, api: { bridge } };
  },
});
