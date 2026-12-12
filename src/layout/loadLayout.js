// Build the factory from asset instances (the site's and the chosen lines' files in public/factory): create every instance from the catalog,
// parent it, place it. Returns the instances by id. Products are not in the layout: the lines put them on mounts.
import * as THREE from 'three';
import { instantiate } from '../catalog/index.js';

/**
 * ctx(asset): extra build context for an instance (the AFP cell's workpiece).
 * selectable(id): whether a work centre or top-level asset can be picked (has data to show).
 */
export function loadLayout(layout, { ctx = () => ({}), selectable = () => true } = {}) {
  const root = new THREE.Group();
  root.name = 'factory-layout';
  const instances = new Map();
  for (const a of layout.assets) {
    if (instances.has(a.id)) throw new Error(`Layout: duplicate instance id ${a.id}`);
    if (a.parent && !instances.has(a.parent)) throw new Error(`Layout: ${a.id} comes before its parent ${a.parent}`);
    const position = new THREE.Vector3().fromArray(a.position ?? [0, 0, 0]);
    const inst = instantiate(a.packageId, { id: a.id, params: a.params, ctx: { position, ...ctx(a) } });
    inst.parent = a.parent ?? null;
    inst.object.position.copy(position);
    inst.object.rotation.y = a.rotationY ?? 0;
    (a.parent ? instances.get(a.parent).object : root).add(inst.object);
    instances.set(a.id, inst);
  }
  // Picking: equipment inside a work centre is picked as the work centre (its data covers the bay); product meshes
  // keep their own ids. No shadow casting on the lines (the sun's shadow map covers the showcase engine).
  const top = (id) => { let i = instances.get(id); while (i.parent) i = instances.get(i.parent); return i.id; };
  for (const inst of instances.values()) {
    if (inst.parent) continue;
    const pick = selectable(inst.id);
    inst.object.traverse((o) => {
      if (!o.isMesh) return;
      if (inst.packageId !== 'sf.building') o.castShadow = false;
      const cid = o.userData.componentId;
      if (cid === undefined || instances.has(cid)) {
        if (pick) o.userData.componentId = top(cid ?? inst.id);
        else delete o.userData.componentId;
      }
    });
  }
  return { root, instances, get: (id) => instances.get(id) };
}
