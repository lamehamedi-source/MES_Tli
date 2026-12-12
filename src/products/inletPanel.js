// Product: inlet fixed-structure panel, a carbon-prepreg laminate laid up by the AFP cell at N0 (sample design).
// The product owns what the part is: its ply book (8-ply quasi-isotropic stack with drop-offs, then a woven
// doubler), its materials and the laminate geometry. The AFP cell (an asset, src/afpCell.js) owns how it is made:
// it turns this ply book into a fibre placement program and reports, course by course, how much of each ply is laid.
import * as THREE from 'three';
import { definePackage } from '../catalog/catalog.js';
import { panelOutline, plyGeometry } from '../afpProgram.js';

// 0° along the tool axis; inner plies drop off toward the edges.
const STACK = [45, -45, 0, 90, 90, 0, -45, 45];
const INSET = [0, 0.02, 0.05, 0.08, 0.08, 0.05, 0.02, 0];
const OUTLINE = { halfX: 0.8, halfS: 0.92, chamfer: 0.22 };
// one complete pre-cut ply placed by the gripper after the AFP plies
const DOUBLER = { id: 'D01', material: 'WOVEN PREPREG 0/90 (doubler)', sizeX: 0.32, sizeS: 0.27, x: 0.05, s: 0.12 };

// Each ply's carbon, with a slight difference between orientations so the plies read apart.
const plyMaterial = (angle) => new THREE.MeshStandardMaterial({
  color: { 45: 0x23252a, [-45]: 0x1b1c20, 0: 0x2b2d33, 90: 0x17181b }[angle] ?? 0x202226,
  roughness: 0.42, metalness: 0.25, side: THREE.DoubleSide,
});

function wovenTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const over = ((x + y) % 4) < 2;
    g.fillStyle = over ? '#4a4f58' : '#23252a';
    g.fillRect(x * 8, y * 8, 8, 8);
    g.fillStyle = over ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
    g.fillRect(x * 8 + 1, y * 8 + 1, over ? 6 : 2, over ? 2 : 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let woven = null;
const wovenMaterial = () => (woven ??= new THREE.MeshStandardMaterial({ map: wovenTexture(), roughness: 0.32, metalness: 0.35, side: THREE.DoubleSide }));

/**
 * A patch of a cylinder surface: around the axis by ±halfArc (radians) and along it by ±halfLen, as a grid.
 * place(a, z) gives each point; the patch faces outward. Shared with the cell's gripper face.
 */
export function cylinderPatch(halfArc, halfLen, place, nu = 24, nv = 12) {
  const pos = [];
  const idx = [];
  const uv = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = place(-halfArc + (2 * halfArc * i) / nu, -halfLen + (2 * halfLen * j) / nv);
    pos.push(p.x, p.y, p.z);
    uv.push(i / nu, j / nv);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** The ply book with each ply's outline worked out (outline inset by the ply's drop-off), for the AFP program. */
export function resolvePlyBook(book) {
  const o = book.outline ?? OUTLINE;
  return {
    ...book,
    plies: book.plies.map((p) => ({ ...p, outline: p.outline ?? panelOutline(o.halfX, o.halfS, o.chamfer, p.inset ?? 0) })),
    doubler: book.doubler ?? DOUBLER,
  };
}

export const INLET_PANEL = definePackage({
  id: 'leap.inlet-fs-panel',
  kind: 'product',
  name: 'Inlet fixed-structure panel',
  category: 'Composite parts',
  partNumber: 'DEMO-NAC-IN-FS-001',
  description: 'Carbon prepreg panel of the inlet fixed structure: 8 AFP plies (quasi-isotropic, with drop-offs) and one woven doubler. Sample design.',
  params: {},
  // the ply book (data, as in the server manifest): what the AFP cell lays, in unrolled tool coordinates (x along
  // the axis, s around it): the panel outline, each ply's angle and inset (drop-off), and the pre-cut doubler
  plyBook: {
    outline: OUTLINE,
    plies: STACK.map((angle, i) => ({ angle, inset: INSET[i] })),
    doubler: DOUBLER,
  },
  materials: { ply: plyMaterial, woven: wovenMaterial },
  /**
   * The laminate is built on the layup tool once the cell has made its program: call api.layOn(program, toolR, plyStep).
   * Until then the product has no geometry (the panel does not exist before it is laid).
   */
  build(_params, ctx) {
    const doubler = ctx.package?.plyBook?.doubler ?? DOUBLER;
    const object = new THREE.Group();
    const api = {
      plies: [],
      doubler: null,
      layOn(program, toolR, plyStep) {
        api.plies = program.plies.map((ply, i) => {
          const g = plyGeometry(ply, toolR + plyStep * (i + 1), toolR);
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
          geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
          geo.setDrawRange(0, 0);
          const mesh = new THREE.Mesh(geo, plyMaterial(ply.angle));
          mesh.frustumCulled = false;
          mesh.userData.componentId = object.userData.instanceId;
          object.add(mesh);
          // how much of the ply is laid, in tow segments (the cell reports it course by course)
          return { courseIndex: g.courseIndex, segmentCount: g.segmentCount, setLaid: (n) => geo.setDrawRange(0, n * 6) };
        });
        const r = toolR + plyStep * (program.plies.length + 1.5); // on top of the last ply
        api.doublerRadius = r;
        api.doubler = new THREE.Mesh(
          cylinderPatch(doubler.sizeS / toolR, doubler.sizeX, (a, z) => {
            const phi = Math.PI / 2 + doubler.s / toolR + a;
            return new THREE.Vector3(doubler.x + z, r * Math.sin(phi), r * Math.cos(phi));
          }),
          wovenMaterial(),
        );
        api.doubler.visible = false;
        api.doubler.userData.componentId = object.userData.instanceId;
        object.add(api.doubler);
      },
    };
    return { object, api };
  },
});
