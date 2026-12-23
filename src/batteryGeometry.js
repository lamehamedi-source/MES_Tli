// Battery geometry shared by the e-bike's battery pack and the battery line's products (sample design): a 10S3P module
// of 21700 lithium-ion cells (36 V nominal, 3 × 5 Ah = 15 Ah, about 540 Wh) in a plastic cell holder, with nickel
// cell-connector strips welded on top. Built in metres.
//
// Module frame: cells standing (axis Y), series groups along X (group 0 = B−), parallel cells along Z; the origin at
// the module's centre.
import * as THREE from 'three';

export const CELL = { r: 0.0105, h: 0.07, pitch: 0.0215 };
export const SERIES = 10;
export const PARALLEL = 3;
const STRIP_T = 0.0006; // nickel strip thickness (doubled so it shows)

export const batteryMaterials = () => ({
  cell: new THREE.MeshStandardMaterial({ color: 0x2f6fb5, roughness: 0.35, metalness: 0.3 }),
  cellTop: new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.3, metalness: 0.9 }),
  holder: new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.7, metalness: 0.05 }),
  nickel: new THREE.MeshStandardMaterial({ color: 0xd8dbe0, roughness: 0.25, metalness: 1 }),
  spot: new THREE.MeshStandardMaterial({ color: 0x6b5a3a, roughness: 0.6, metalness: 0.6 }),
  bms: new THREE.MeshStandardMaterial({ color: 0x1f6b3a, roughness: 0.6, metalness: 0.2 }),
  chip: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4, metalness: 0.3 }),
  wireRed: new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.5 }),
  wireBlack: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 }),
  sense: new THREE.MeshStandardMaterial({ color: 0xe0c341, roughness: 0.5 }),
  casing: new THREE.MeshStandardMaterial({ name: 'casing', color: 0x24282e, roughness: 0.45, metalness: 0.35, side: THREE.DoubleSide }),
  stripe: new THREE.MeshStandardMaterial({ color: 0x46c2a5, roughness: 0.4, metalness: 0.2 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.55, metalness: 0.3 }),
});

/** Where a cell stands in the module (its centre). */
export const cellAt = (g, p) => new THREE.Vector3((g - (SERIES - 1) / 2) * CELL.pitch, 0, (p - (PARALLEL - 1) / 2) * CELL.pitch);

/** The top strips: B− on group 0, then pairs (1,2) … (7,8), then B+ on group 9. Each with the groups it joins. */
export const TOP_STRIPS = [[0], [1, 2], [3, 4], [5, 6], [7, 8], [9]].map((groups, i) => ({
  id: `S${String(i + 1).padStart(2, '0')}`, groups, terminal: i === 0 ? 'B−' : groups.length === 1 ? 'B+' : null,
}));

/**
 * The weld spots of the top strips in welding order: strip by strip, cell by cell, two spots per cell.
 * → [{ strip (index), group, parallel, pos (module frame, on the strip's top) }]
 */
export function weldSpots() {
  const spots = [];
  TOP_STRIPS.forEach((s, si) => {
    for (const g of s.groups) for (let p = 0; p < PARALLEL; p++) {
      for (const dx of [-0.0035, 0.0035]) {
        const c = cellAt(g, p);
        spots.push({ strip: si, group: g, parallel: p, pos: new THREE.Vector3(c.x + dx, CELL.h / 2 + STRIP_T + 0.0015, c.z) });
      }
    }
  });
  return spots;
}

/**
 * A cell module: cells in their holder, with the top strips and their weld spots (hidden until shown by setWelds).
 * → { group, setWelds(n) (show the strips and spot marks of the first n spots), spots, height }
 */
export function cellModule(m = batteryMaterials(), { welded = false } = {}) {
  const group = new THREE.Group();
  const cellGeo = new THREE.CylinderGeometry(CELL.r, CELL.r, CELL.h - 0.002, 16);
  const capGeo = new THREE.CylinderGeometry(CELL.r * 0.55, CELL.r * 0.55, 0.0015, 12);
  const cells = new THREE.InstancedMesh(cellGeo, m.cell, SERIES * PARALLEL);
  const caps = new THREE.InstancedMesh(capGeo, m.cellTop, SERIES * PARALLEL);
  const mx = new THREE.Matrix4();
  let i = 0;
  for (let g = 0; g < SERIES; g++) for (let p = 0; p < PARALLEL; p++) {
    const c = cellAt(g, p);
    cells.setMatrixAt(i, mx.makeTranslation(c.x, 0, c.z));
    caps.setMatrixAt(i, mx.makeTranslation(c.x, CELL.h / 2 - 0.0002, c.z));
    i++;
  }
  group.add(cells, caps);
  // holder frames at top and bottom
  const L = SERIES * CELL.pitch + 0.006;
  const W = PARALLEL * CELL.pitch + 0.006;
  for (const y of [-1, 1]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(L, 0.012, W), m.holder);
    frame.position.y = y * (CELL.h / 2 - 0.008);
    group.add(frame);
  }
  // top strips and spot marks
  const strips = TOP_STRIPS.map((s) => {
    const xs = s.groups.map((g) => cellAt(g, 0).x);
    const len = (Math.max(...xs) - Math.min(...xs)) + CELL.pitch * 0.8;
    const tab = s.terminal ? 0.012 : 0;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(len + tab, STRIP_T, PARALLEL * CELL.pitch - 0.004), m.nickel);
    mesh.position.set((Math.max(...xs) + Math.min(...xs)) / 2 + (s.terminal === 'B−' ? -tab / 2 : tab / 2), CELL.h / 2 + STRIP_T / 2 + 0.0008, 0);
    group.add(mesh);
    return mesh;
  });
  const spots = weldSpots();
  const marks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0012, 0.0012, 0.0004, 8), m.spot, spots.length);
  spots.forEach((s, k) => marks.setMatrixAt(k, mx.makeTranslation(s.pos.x, s.pos.y - 0.0012, s.pos.z)));
  group.add(marks);
  function setWelds(n) {
    const k = Math.max(0, Math.min(spots.length, Math.floor(n)));
    strips.forEach((mesh, si) => { mesh.visible = spots.some((s, j) => j < k && s.strip === si) || (k === 0 ? false : spots.findIndex((s) => s.strip === si) < k); });
    marks.count = k;
  }
  setWelds(welded ? spots.length : 0);
  return { group, setWelds, spots, height: CELL.h };
}

/** The BMS board and the wiring of a module (module frame): board at the B+ end, sense leads, main leads. */
export function bmsAndWiring(m) {
  const g = new THREE.Group();
  const endX = (SERIES / 2) * CELL.pitch + 0.014;
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.055, 0.06), m.bms);
  board.position.set(endX, 0, 0);
  g.add(board);
  for (const [y, z] of [[0.012, -0.012], [-0.01, 0.014], [0.0, 0.0]]) {
    const chip = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.01, 0.01), m.chip);
    chip.position.set(endX + 0.003, y, z);
    g.add(chip);
  }
  // sense leads: one per series group, from the strips to the board
  for (let k = 0; k < SERIES; k++) {
    const x = cellAt(k, 0).x;
    const pts = [new THREE.Vector3(x, CELL.h / 2 + 0.002, -PARALLEL * CELL.pitch / 2 - 0.001), new THREE.Vector3(x, CELL.h / 2 + 0.004, -PARALLEL * CELL.pitch / 2 - 0.004), new THREE.Vector3(endX, 0.02 - k * 0.003, -0.026)];
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.0006, 4), m.sense));
  }
  for (const [mat, z] of [[m.wireRed, 0.01], [m.wireBlack, -0.004]]) {
    const pts = [new THREE.Vector3(endX + 0.002, 0.02, z), new THREE.Vector3(endX + 0.025, 0.025, z), new THREE.Vector3(endX + 0.04, 0.0, z)];
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.0022, 6), mat));
  }
  return g;
}

/** The pack's casing (pack frame: long axis X, cells lying across Z): a rounded box with a lock and a stripe. */
export function packCasing(m, { L = 0.4, H = 0.08, W = 0.085 } = {}) {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.BoxGeometry(L, H, W), m.casing);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(H / 2, H / 2, W, 20, 1, false, 0, Math.PI), m.casing);
  cap.rotation.x = Math.PI / 2;
  cap.position.x = L / 2;
  const cap2 = cap.clone();
  cap2.rotation.y = Math.PI;
  cap2.position.x = -L / 2;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(L * 0.8, 0.008, W + 0.002), m.stripe);
  stripe.position.y = H / 2 - 0.012;
  const lock = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.025, 0.03), m.dark);
  lock.position.x = -L / 2 - 0.02;
  g.add(shell, cap, cap2, stripe, lock);
  return g;
}

/** A module laid in the pack frame (cells across Z): rotate the module frame's Y (cell axis) onto Z. */
export function inPackFrame(object) {
  const g = new THREE.Group();
  object.rotation.x = Math.PI / 2;
  g.add(object);
  return g;
}
