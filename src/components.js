// Pickable components: meshes tagged with userData.componentId, grouped by id, each component with its own copies of
// its materials (so hovering one component tints only it). Used for the showcase product and for the line's assets.

/** Collects meshes tagged with userData.componentId under root. → Map(id → { meshes, materials: Map(original → copy) }) */
export function collectComponents(root) {
  const components = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const id = o.userData.componentId;
    if (!id) return;
    if (!components.has(id)) components.set(id, { meshes: [], materials: new Map() });
    const c = components.get(id);
    if (!c.materials.has(o.material)) c.materials.set(o.material, o.material.clone());
    o.material = c.materials.get(o.material);
    c.meshes.push(o);
  });
  return components;
}
