// Hover and click on the line's assets and products (the bikes' components, battery parts) to see their data (name, part
// and serial numbers, where a component was installed, link to its service manual).
import * as THREE from 'three';

const HOVER = new THREE.Color(0x4fc3ff);
export const FIELDS = [
  ['description', 'What happens here'],
  ['package', 'Catalog package'],
  ['assetNumber', 'Asset number'],
  ['carrying', 'Carrying'],
  ['carrier', 'Carried by'],
  ['builtFor', 'Built for bike'],
  ['state', 'State'],
  ['esn', 'Frame serial number'],
  ['location', 'Location'],
  ['nextStop', 'Next stop'],
  ['buildStage', 'Build state'],
  ['section', 'Section'],
  ['partNumber', 'Part number'],
  ['serialNumber', 'Serial number'],
  ['status', 'Status'],
  ['lastInspection', 'Last inspection'],
  ['nextInspectionDue', 'Next inspection due'],
  ['operators', 'Operators'],
  ['taktTime', 'Takt time'],
  ['tooling', 'Tooling'],
  ['weldProgram', 'Weld program'],
  ['partOf', 'Part of'],
  ['orderNo', 'Production order'],
  ['installedAt', 'Installed at'],
  ['reference', 'Reference (part number)'],
  ['structure', 'Product structure'],
  ['tasks', 'Tasks'],
  ['notes', 'Notes'],
];

const css = `
.insp-tip { position: fixed; pointer-events: none; z-index: 10; padding: 4px 8px; border-radius: 4px;
  background: rgba(15,18,23,.9); color: #e8edf3; font: 12px/1.4 system-ui, sans-serif; white-space: nowrap;
  transform: translate(12px, 12px); display: none; }
.insp-tip small { color: #9aa6b2; }
.insp-panel { position: fixed; left: 16px; top: 16px; width: 320px; max-height: calc(100vh - 32px); overflow-y: auto; z-index: 10; display: none;
  background: rgba(20,24,30,.94); color: #e8edf3; border: 1px solid #343c47; border-radius: 8px;
  font: 13px/1.45 system-ui, sans-serif; box-shadow: 0 8px 24px rgba(0,0,0,.4); }
.insp-panel header { display: flex; align-items: start; gap: 8px; padding: 12px 14px 8px; border-bottom: 1px solid #2c333d; }
.insp-panel h2 { margin: 0; font-size: 15px; flex: 1; }
.insp-panel button { background: none; border: 0; color: #9aa6b2; font-size: 18px; line-height: 1; cursor: pointer; }
.insp-panel button:hover { color: #fff; }
.insp-panel dl { margin: 0; padding: 8px 14px; display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; }
.insp-panel dt { color: #9aa6b2; }
.insp-panel dd { margin: 0; overflow-wrap: anywhere; }
.insp-panel .actions { padding: 4px 14px 14px; }
.insp-panel a.booklet { display: inline-block; padding: 6px 10px; border-radius: 5px; background: #2563eb;
  color: #fff; text-decoration: none; font-weight: 600; }
.insp-panel a.booklet:hover { background: #1d4ed8; }
.insp-panel .badge { display: inline-block; margin-top: 4px; padding: 1px 6px; border-radius: 3px;
  background: #4a3b12; color: #ffd76a; font-size: 11px; font-weight: 600; }
.insp-panel .hidden-note { padding: 0 14px 10px; color: #9aa6b2; font-size: 12px; }
`;

// roots: objects to pick from. components: Map(id -> { meshes, materials }).
// panel: false leaves the details panel to the caller (the React app); picking, highlight and tooltip stay here.
export function createInspector({ camera, renderer, roots, components, data, panel: ownPanel = true }) {
  const style = document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  // listeners, removed by dispose() (the factory is rebuilt when another line is chosen)
  const off = [];
  const on = (target, type, fn) => { target.addEventListener(type, fn); off.push(() => target.removeEventListener(type, fn)); };
  const tip = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'insp-tip' }));
  const panel = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'insp-panel' }));

  // Remember each component material's base colour so highlights can be undone.
  for (const c of components.values()) {
    for (const m of c.materials.values()) m.userData.baseColor = m.color.clone();
  }

  let hovered = null;
  let selected = null;
  const listeners = [];

  function paint(id) {
    const c = components.get(id);
    if (!c) return;
    const k = id === selected ? 0.7 : id === hovered ? 0.4 : 0;
    for (const m of c.materials.values()) m.color.copy(m.userData.baseColor).lerp(HOVER, k);
  }

  const info = (id) => data[id] ?? { name: id };

  // ---- picking ----
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  // A hit counts only if it is on a part of the mesh the cutaway hasn't removed.
  function visibleAt(hit) {
    const planes = hit.object.material.clippingPlanes;
    return !planes || planes.every((p) => p.distanceToPoint(hit.point) >= 0);
  }

  // A mesh counts only if it and all its parents are visible (a bike's components not yet installed are hidden).
  function shown(o) {
    for (; o; o = o.parent) if (!o.visible) return false;
    return true;
  }

  function pick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    for (const hit of raycaster.intersectObjects(roots, true)) {
      if (!hit.object.isMesh || !shown(hit.object) || !visibleAt(hit)) continue;
      // The first visible surface decides: untagged parts (like the hub) block picks behind them.
      return hit.object.userData.componentId ?? null;
    }
    return null;
  }

  // ---- hover tooltip (raycast at most once per frame) ----
  let pending = null;
  on(renderer.domElement, 'pointermove', (e) => {
    if (e.buttons) { pending = null; return; } // dragging the camera
    pending = { x: e.clientX, y: e.clientY };
  });
  on(renderer.domElement, 'pointerleave', () => { pending = null; setHover(null); });

  function setHover(id, x, y) {
    if (id !== hovered) {
      const prev = hovered;
      hovered = id;
      if (prev) paint(prev);
      if (id) paint(id);
      renderer.domElement.style.cursor = id ? 'pointer' : '';
    }
    if (!id) { tip.style.display = 'none'; return; }
    const d = info(id);
    tip.replaceChildren(document.createTextNode(d.name));
    if (d.serialNumber) {
      tip.append(document.createElement('br'), Object.assign(document.createElement('small'), { textContent: `S/N ${d.serialNumber}` }));
    }
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.style.display = 'block';
  }

  // ---- click to select (ignore drags used to orbit the camera) ----
  let down = null;
  on(renderer.domElement, 'pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  on(renderer.domElement, 'pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    select(pick(e.clientX, e.clientY));
  });
  on(window, 'keydown', (e) => { if (e.key === 'Escape') select(null); });

  function select(id) {
    const prev = selected;
    selected = id;
    if (prev) paint(prev);
    if (id) paint(id);
    renderPanel();
    for (const fn of listeners) fn(id);
  }

  // True if every mesh of the component lies on the removed side of a cutaway plane.
  const box = new THREE.Box3();
  const corner = new THREE.Vector3();
  function fullyClipped(id) {
    const c = components.get(id);
    return !!c && c.meshes.every((mesh) => {
      const planes = mesh.material.clippingPlanes;
      if (!planes?.length) return false;
      box.setFromObject(mesh);
      return planes.some((p) => {
        for (let i = 0; i < 8; i++) {
          corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
          if (p.distanceToPoint(corner) > 1e-3) return false;
        }
        return true;
      });
    });
  }

  function renderPanel() {
    if (!ownPanel) return;
    if (!selected) { panel.style.display = 'none'; return; }
    const d = info(selected);
    const el = (tag, props = {}, ...children) => {
      const n = Object.assign(document.createElement(tag), props);
      n.append(...children);
      return n;
    };

    const close = el('button', { title: 'Close (Esc)', textContent: '×', onclick: () => select(null) });
    const title = el('div', { style: 'flex:1' }, el('h2', { textContent: d.name }));
    if (d.sample || Object.values(d).some((v) => typeof v === 'string' && v.startsWith('DEMO-'))) {
      title.append(el('span', { className: 'badge', textContent: 'SAMPLE DATA' }));
    }

    const dl = el('dl');
    for (const [key, label] of FIELDS) {
      if (!d[key]) continue;
      const value = Array.isArray(d[key])
        ? el('ol', { style: 'margin:0;padding-left:18px' }, ...d[key].map((t) => el('li', { textContent: t })))
        : document.createTextNode(String(d[key]));
      dl.append(el('dt', { textContent: label }), el('dd', {}, value));
    }

    const parts = [el('header', {}, title, close), dl];
    if (fullyClipped(selected)) {
      parts.push(el('div', { className: 'hidden-note', textContent: 'Hidden by the cutaway. Turn Cutaway off to see this part.' }));
    }
    if (d.inspectionBooklet) {
      parts.push(el('div', { className: 'actions' }, el('a', {
        className: 'booklet', href: d.inspectionBooklet, target: '_blank', rel: 'noopener noreferrer',
        textContent: 'Open service manual ↗',
      })));
    }
    panel.replaceChildren(...parts);
    panel.style.display = 'block';
  }

  function dispose() {
    off.forEach((fn) => fn());
    tip.remove();
    panel.remove();
    style.remove();
    renderer.domElement.style.cursor = '';
    listeners.length = 0;
  }

  return {
    dispose,
    select,
    get selected() { return selected; },
    onSelect(fn) { listeners.push(fn); },
    // Re-render the panel (e.g. after cutaway changes).
    refresh: renderPanel,
    // Call once per frame.
    update() {
      if (!pending) return;
      const { x, y } = pending;
      pending = null;
      setHover(pick(x, y), x, y);
    },
  };
}
