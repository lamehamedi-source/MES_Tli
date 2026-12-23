// Import a 3D XML file into the catalog: the file becomes a package (a factory asset or a product, as chosen), so it
// is placed and picked like any other catalog item. The app saves the file (public/factory/models) and the package's
// manifest (public/factory/packages) on the server; at start-up the manifest brings the package back (importPackage).
import * as THREE from 'three';
import { registerImported, hasPackage } from '../catalog/catalog.js';
import { UNITS_PER_METER } from '../catalog/assets/common.js';
import { parse3DXML } from './threeDxml.js';

export const LENGTH_UNITS = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 };
const slug = (s) => s.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'model';

/**
 * file: a File (or { name, arrayBuffer() }). kind: 'asset' | 'product'. units: the file's length unit. zUp: the file
 * is Z-up (CATIA's default), so it is turned to this scene's Y-up. Returns the new package and the parse report.
 */
export async function import3DXML(file, { kind = 'product', units = 'mm', zUp = true, category, id: wantedId, name, taken = hasPackage } = {}) {
  const bytes = await file.arrayBuffer();
  const parsed = parse3DXML(bytes, file.name);
  const scale = LENGTH_UNITS[units] * UNITS_PER_METER;

  // the model in scene units, Y up, centred on its footprint and standing on y = 0
  const template = new THREE.Group();
  const model = parsed.object;
  model.scale.setScalar(scale);
  if (zUp) model.rotation.x = -Math.PI / 2;
  template.add(model);
  template.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(template);
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  template.updateMatrixWorld(true);
  const size = box.getSize(new THREE.Vector3()).divideScalar(UNITS_PER_METER); // metres

  // the parts picked one by one: the first level of the product structure (or the whole model if it has none)
  const topParts = parsed.parts.filter((p) => p.depth === 1);
  const pickParts = topParts.length > 0 && topParts.length <= 200;
  const structure = parsed.parts.slice(0, 80).map((p) => `${'· '.repeat(p.depth)}${p.name}${p.reference !== p.name ? ` (${p.reference})` : ''}`);
  if (parsed.parts.length > 80) structure.push(`… ${parsed.parts.length - 80} more`);

  // a stable id from the file name (unique in the catalog), so a saved layout finds the package again
  let id = wantedId;
  if (!id) { id = `import.${slug(file.name)}`; for (let k = 2; taken(id); k++) id = `import.${slug(file.name)}-${k}`; }
  const pkg = registerImported({
    id, kind, name: name || parsed.name || file.name, category: category ?? (kind === 'asset' ? 'Imported equipment' : 'Imported products'),
    description: `Imported from ${file.name} (3D XML, ${units}, ${zUp ? 'Z' : 'Y'} up).`,
    params: {},
    build(_params, ctx) {
      const object = template.clone(true);
      // tag the first-level parts with their own ids (instance id + part name); the rest picks as the whole
      const partIds = [];
      if (pickParts && ctx.instanceId) {
        const clones = object.children[0].children;
        topParts.forEach((p, i) => {
          const pid = `${ctx.instanceId}/${i + 1}-${slug(p.name)}`;
          const node = clones.find((c) => c.name === p.name && !c.userData.partId) ?? null;
          if (!node) return;
          node.userData.partId = pid;
          node.traverse((o) => { if (o.isMesh) o.userData.componentId = pid; });
          partIds.push({ id: pid, name: p.name, reference: p.reference });
        });
      }
      return { object, api: { partIds } };
    },
  });
  const report = {
    file: file.name, name: pkg.name, parts: parsed.parts.length, ...parsed.stats, warnings: parsed.warnings,
    sizeMeters: [size.x, size.y, size.z].map((v) => Math.round(v * 100) / 100), structure,
  };
  // the package's manifest, as stored on the server (public/factory/packages/<id>.json)
  const manifest = {
    format: 1, id, kind, name: pkg.name, category: pkg.category, description: pkg.description, params: {}, tags: {}, mounts: {},
    geometry: { kind: '3dxml', file: `models/${modelFileName(id)}`, originalName: file.name, units, zUp },
    source: 'imported',
    report: { parts: report.parts, triangles: report.triangles, sizeMeters: report.sizeMeters },
  };
  return { pkg, bytes, report, manifest };
}

/** The model file of an imported package, in public/factory/models. */
export const modelFileName = (id) => `${id.replace(/^import\./, '')}.3dxml`;
