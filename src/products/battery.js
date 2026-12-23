// Products: the battery parts built on the battery line (sample designs), from cells to the finished pack, and the
// tote and kit that carry them. Geometry: src/batteryGeometry.js (a 10S3P module of 21700 cells). Built in metres,
// scaled to scene units; each sits with its base at y = 0 on the mount point it is put on.
import * as THREE from 'three';
import { definePackage } from '../catalog/catalog.js';
import { batteryMaterials, cellModule, bmsAndWiring, packCasing, inPackFrame, CELL, SERIES, PARALLEL } from '../batteryGeometry.js';

const UPM = 1 / 1.1;
const scaled = (g) => { const o = new THREE.Group(); o.scale.setScalar(UPM); o.add(g); return o; };
const boxM = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };
const toteMat = new THREE.MeshStandardMaterial({ color: 0x2a5d9f, roughness: 0.6, metalness: 0.05 });
const foamMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.95 });
const chargerMat = new THREE.MeshStandardMaterial({ color: 0x202328, roughness: 0.5, metalness: 0.2 });

/** A cell module resting on its base (module frame lifted by half its height). */
function moduleOnBase(m, welded) {
  const mod = cellModule(m, { welded });
  mod.group.position.y = CELL.h / 2;
  const g = new THREE.Group();
  g.add(mod.group);
  return { g, mod };
}

/** The pack's inside (pack frame: long axis X): the module lying, BMS and wiring; base at y = 0. */
function packInside(m) {
  const { group } = cellModule(m, { welded: true });
  group.add(bmsAndWiring(m));
  const lying = inPackFrame(group);
  lying.position.y = (PARALLEL * CELL.pitch) / 2 + 0.006;
  return lying;
}

export const CELL_TRAY = definePackage({
  id: 'ebike.cell-tray', kind: 'product', name: 'Cell tray (graded cells)', category: 'Battery parts', partNumber: 'DEMO-CELL-21700-TRAY',
  description: '30 lithium-ion 21700 cells (3.6 V, 5 Ah), graded by voltage and internal resistance for one module.',
  serialPrefix: 'CT',
  params: {},
  build() {
    const m = batteryMaterials();
    const g = new THREE.Group();
    g.add(boxM(SERIES * CELL.pitch + 0.03, 0.012, PARALLEL * CELL.pitch + 0.03, toteMat, 0, 0.006, 0));
    const { g: cells } = moduleOnBase(m, false);
    cells.position.y = 0.012;
    cells.children[0].children.filter((o) => o.geometry?.type === 'BoxGeometry').forEach((o) => { o.visible = false; });
    g.add(cells);
    return { object: scaled(g) };
  },
});

export const CELL_MODULE = definePackage({
  id: 'ebike.cell-module', kind: 'product', name: 'Cell module 10S3P', category: 'Battery parts', partNumber: 'DEMO-MOD-10S3P',
  description: '30 cells in a cell holder: 10 groups in series, 3 cells in parallel (36 V, 15 Ah). "Stacked": cells in the holder; "welded": nickel connector strips welded on.',
  serialPrefix: 'CM',
  params: { stage: { type: 'enum', options: ['stacked', 'welded'], default: 'stacked' } },
  build({ stage }) {
    const m = batteryMaterials();
    const { g, mod } = moduleOnBase(m, stage === 'welded');
    return {
      object: scaled(g),
      api: {
        spots: mod.spots,
        /** Show the strips and weld marks of the first n weld spots (the weld cell calls this). */
        setWelds: (n) => mod.setWelds(n),
        /** Where the module's frame is, in the product object (for the weld cell's spot targets). */
        moduleFrame: mod.group,
      },
    };
  },
});

export const BATTERY_PACK = definePackage({
  id: 'ebike.battery-pack', kind: 'product', name: 'Battery pack 36 V 540 Wh', category: 'Battery parts', partNumber: 'DEMO-BP-36V-540',
  description: 'Down-tube battery pack: the 10S3P module with its battery management system (BMS), wiring and sealed casing. "Wired": module, BMS and wiring; "sealed": in its casing.',
  serialPrefix: 'BP',
  params: { stage: { type: 'enum', options: ['wired', 'sealed'], default: 'sealed' } },
  build({ stage }) {
    const m = batteryMaterials();
    const g = new THREE.Group();
    const H = 0.08;
    if (stage === 'wired') {
      g.add(packInside(m));
      // lower half-shell as an assembly tray
      g.add(boxM(0.4, 0.004, 0.085, m.casing, 0, 0.002, 0));
    } else {
      const c = packCasing(m, { H });
      c.position.y = H / 2;
      g.add(c);
    }
    return { object: scaled(g) };
  },
});

/** The parts the battery line's milk run carries, by id (the line file's milkRun stops load and unload them). */
const TOTE_SLOTS = ['module-stacked', 'module-welded', 'pack-wired', 'pack-sealed'];

export const BATTERY_TOTE = definePackage({
  id: 'ebike.battery-tote', kind: 'product', name: 'Battery parts tote (milk run)', category: 'Battery parts', partNumber: 'DEMO-TOTE-BAT',
  description: 'ESD tote with four places: a stacked module, a welded module, a wired pack and a sealed pack, carried between the battery work centres.',
  params: {},
  build() {
    const m = batteryMaterials();
    const g = new THREE.Group();
    const TW = 1.0, TD = 0.5;
    g.add(boxM(TW, 0.02, TD, toteMat, 0, 0.01, 0));
    for (const z of [-TD / 2, TD / 2]) g.add(boxM(TW, 0.12, 0.012, toteMat, 0, 0.06, z));
    for (const x of [-TW / 2, TW / 2]) g.add(boxM(0.012, 0.12, TD, toteMat, x, 0.06, 0));
    const parts = new Map();
    const place = (id, obj, x) => { obj.position.set(x, 0.02, 0); g.add(obj); parts.set(id, obj); };
    place('module-stacked', moduleOnBase(m, false).g, -0.36);
    place('module-welded', moduleOnBase(m, true).g, -0.12);
    const wired = new THREE.Group();
    wired.add(packInside(m));
    wired.rotation.y = Math.PI / 2;
    place('pack-wired', wired, 0.12);
    const sealed = packCasing(m);
    sealed.position.y = 0.04;
    const sealedG = new THREE.Group();
    sealedG.add(sealed);
    sealedG.rotation.y = Math.PI / 2;
    place('pack-sealed', sealedG, 0.36);
    return {
      object: scaled(g),
      api: {
        slots: TOTE_SLOTS,
        /** Show the parts aboard (a set of ids). */
        showParts(on) { for (const [id, o] of parts) o.visible = on.has(id); },
      },
    };
  },
});

export const BATTERY_KIT = definePackage({
  id: 'ebike.battery-kit', kind: 'product', name: 'Battery kit', category: 'Battery parts', partNumber: 'DEMO-BAT-KIT-001',
  description: 'One tested and charged battery pack with its charger and keys, for one bike: delivered to the battery fitting station.',
  bom: [
    { item: 'ebike.battery-pack', qty: 1, note: 'tested and charged to 30 % for shipping' },
    { item: 'ebike.charger-4a', qty: 1 },
    { item: 'ebike.key-set', qty: 1 },
  ],
  params: {},
  build() {
    const m = batteryMaterials();
    const g = new THREE.Group();
    g.add(boxM(0.6, 0.02, 0.4, toteMat, 0, 0.01, 0), boxM(0.56, 0.05, 0.36, foamMat, 0, 0.045, 0));
    const pack = packCasing(m);
    pack.position.set(-0.04, 0.11, -0.06);
    g.add(pack);
    g.add(boxM(0.16, 0.05, 0.09, chargerMat, 0.17, 0.095, 0.1));
    return { object: scaled(g) };
  },
});
