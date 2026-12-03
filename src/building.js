// Factory building (walls, roof and concrete floor) assembled from the Open Industry Project's building modules
// (public/models/building, MIT; see NOTICE.md there). The modules are 10 m sections authored in metres:
// each runs along +X over [0, 10], stands on y = 0, has its outer face on z = 0 and its structure toward +Z.
// The whole building is built in metres inside a group scaled to this scene's units.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const SECTION = 10;   // m, one module
const WALL_H = 12;    // m, a full-height wall; the roof sits on top of it
const FLOOR_TINT = 0xe6e2db;
const BASE = `${import.meta.env.BASE_URL}models/building/`;
// The models ship as .glb; a build can point at .json copies (glTF JSON) for hosts that do not serve .glb.
const MODEL_EXT = import.meta.env.VITE_MODEL_EXT || '.glb';

// glTF material name -> texture set (BuildingPart_<set>_BaseColor.webp), as in the upstream renderer
const TEXTURE_SETS = {
  Wall_01: 'Wall_01',
  Wall_02: 'Wall_02',
  Framing_01: 'Framing_01',
  Framing_02: 'Framing_02',
  Window_Glass: 'Framing_01',
  Roof_01: 'Roof_01',
  Mat_Fan: 'Fan_A',
  Mat_Light: 'Light_A',
};

const MODULES = ['Wall_A', 'Wall_B', 'Wall_C', 'Wall_D', 'Roof_A', 'Roof_B', 'Dock_Wall_A', 'Personnel_Door'];

// Textures are read with fetch() and decoded with createImageBitmap, so loading needs nothing but plain requests
// for the page's own files (no <img> loads, no data: or blob: URLs), which every host that serves the page allows.
const textures = new Map();
const failures = [];
function texture(name, { color = true } = {}) {
  if (!textures.has(name)) {
    const tex = new THREE.Texture();
    fetch(`${BASE}textures/BuildingPart_${name}.webp`)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
      .then((blob) => createImageBitmap(blob))
      .then((bitmap) => { tex.image = bitmap; tex.needsUpdate = true; })
      .catch((err) => failures.push(`texture ${name}: ${err.message}`));
    tex.flipY = false; // glTF UV convention (and ImageBitmaps are never flipped)
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (color) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.set(name, tex);
  }
  return textures.get(name);
}

// Give the modules' materials their textures, once per material.
function dressMaterial(m) {
  if (m.userData.dressed) return;
  m.userData.dressed = true;
  const set = TEXTURE_SETS[m.name];
  if (set) {
    m.map = texture(`${set}_BaseColor`);
    m.color.set(0xffffff);
  }
  if (m.name === 'Window_Glass') {
    m.transparent = true;
    m.opacity = 0.4;
    m.depthWrite = false;
  }
  if (m.name === 'Mat_Light') {
    m.emissiveMap = texture('Light_A_Emissive');
    m.emissive.set(0xffffff);
    m.emissiveIntensity = 1.2;
  }
  m.side = THREE.FrontSide;
  m.needsUpdate = true;
}

// Each module's anchor: its bounding box minimum snapped to the 10 m grid (6 m vertically), since panels overhang
// the origin slightly and Roof_B floats above its base plane.
const snap = (v, step) => Math.round(v / step) * step;
function template(scene) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const anchor = new THREE.Vector3(snap(box.min.x, SECTION), snap(box.min.y, WALL_H / 2), snap(box.min.z, SECTION));
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    o.receiveShadow = false;
    o.raycast = () => {}; // the building is never picked
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) dressMaterial(m);
  });
  return { scene, anchor };
}

// A copy of a module with its anchor on the cell corner (x, y, z), turned by yaw.
function place(tpl, x, y, z, yaw) {
  const holder = new THREE.Group();
  holder.position.set(x, y, z);
  holder.rotation.y = yaw;
  const copy = tpl.scene.clone();
  copy.position.copy(tpl.anchor).negate();
  holder.add(copy);
  return holder;
}

// Concrete floor: a slab tile per 10 m cell under a large non-repeating cloud, with saw-cut joints every 5 m.
// The shader is adapted from the upstream renderer's floorMaterial.
function floorMaterial() {
  const map = texture('Floor_A_BaseColor');
  const macro = texture('FloorMacro_BaseColor', { color: false });
  const mat = new THREE.MeshStandardMaterial({ map, color: FLOOR_TINT, roughness: 0.85, metalness: 0.15 });
  const f = (n) => n.toFixed(6);
  const [periodA, periodB, turn, spacing, width, darken] = [37, 23, 0.52, SECTION / 2, 0.016, 0.5];
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorMacro = { value: macro };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uFloorMacro;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  vec2 floorP = vMapUv * ${f(SECTION)};
  vec2 floorQ = mat2(${f(Math.cos(turn))}, ${f(Math.sin(turn))}, ${f(-Math.sin(turn))}, ${f(Math.cos(turn))}) * floorP;
  diffuseColor.rgb *= 4.0 * texture2D(uFloorMacro, floorP / ${f(periodA)}).r * texture2D(uFloorMacro, floorQ / ${f(periodB)}).r;
  vec2 floorD = abs(fract(floorP / ${f(spacing)} + 0.5) - 0.5) * ${f(spacing)};
  vec2 floorW = max(fwidth(floorP), vec2(1e-4));
  vec2 floorJ = clamp((${f(width / 2)} - floorD) / floorW + 0.5, 0.0, 1.0) * min(vec2(1.0), ${f(width)} / floorW);
  diffuseColor.rgb *= 1.0 - ${f(darken)} * max(floorJ.x, floorJ.y);`);
  };
  mat.customProgramCacheKey = () => 'buildingFloor';
  return mat;
}

// Load one module. A .glb loads directly. A .json copy (glTF JSON) embeds its geometry as a base64 data: URI,
// which some hosts' security policy will not let a page fetch, so it is decoded here and handed to the loader as
// a blob: URL instead.
async function loadModel(loader, name) {
  const url = `${BASE}${name}${MODEL_EXT}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}${MODEL_EXT}: HTTP ${res.status}`);
  if (MODEL_EXT !== '.json') return loader.parseAsync(await res.arrayBuffer(), BASE);
  // glTF JSON with its geometry as a base64 data: URI: rebuild the binary GLB in memory and parse that,
  // so no further request is made
  const json = await res.json();
  const buffer = json.buffers?.[0];
  const m = /^data:[^,]*;base64,(.*)$/.exec(buffer?.uri ?? '');
  if (!m) return loader.parseAsync(JSON.stringify(json), BASE);
  delete buffer.uri;
  const bin = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  return loader.parseAsync(toGlb(json, bin), BASE);
}

// A binary glTF (GLB) from its JSON and its binary buffer: a 12-byte header, then a JSON chunk and a BIN chunk,
// each padded to 4 bytes.
function toGlb(json, bin) {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = Math.ceil(text.length / 4) * 4;
  const binLen = Math.ceil(bin.length / 4) * 4;
  const out = new ArrayBuffer(12 + 8 + jsonLen + 8 + binLen);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, out.byteLength, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  bytes.fill(0x20, 20, 20 + jsonLen);
  bytes.set(text, 20);
  const binAt = 20 + jsonLen;
  view.setUint32(binAt, binLen, true);
  view.setUint32(binAt + 4, 0x004e4942, true); // 'BIN'
  bytes.set(bin, binAt + 8);
  return out;
}

/**
 * lengthSections × widthSections: the footprint in 10 m sections (X × Z).
 * center: world position of the footprint's centre on the floor. unitsPerMeter: this scene's scale.
 * docksAtZ: world Z values where the left and right walls get a loading dock.
 * doorsAt: cells on the front (+Z) wall that get a personnel door, counted from the left.
 */
export function createBuilding({ lengthSections = 7, widthSections = 5, center, unitsPerMeter, docksAtZ = [], doorsAt = [1] }) {
  const L = lengthSections;
  const W = widthSections;
  const group = new THREE.Group();
  group.position.copy(center);
  group.scale.setScalar(unitsPerMeter);

  const x0 = (-L * SECTION) / 2;
  const z0 = (-W * SECTION) / 2;
  const x1 = -x0;
  const z1 = -z0;

  // Floor, a little wider than the footprint so it runs under the walls' feet.
  const over = 0.25;
  const floorGeo = new THREE.PlaneGeometry(L * SECTION + 2 * over, W * SECTION + 2 * over);
  const uv = floorGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (L + (2 * over) / SECTION), uv.getY(i) * (W + (2 * over) / SECTION));
  const floor = new THREE.Mesh(floorGeo, floorMaterial());
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.raycast = () => {};
  group.add(floor);

  // One group per wall run, so a run can hide when the camera is outside it; the roof on its own.
  const sides = { back: new THREE.Group(), front: new THREE.Group(), left: new THREE.Group(), right: new THREE.Group() };
  const roof = new THREE.Group();
  group.add(sides.back, sides.front, sides.left, sides.right, roof);

  const loader = new GLTFLoader();
  const ready = Promise.all(MODULES.map((name) => loadModel(loader, name).then((g) => [name, template(g.scene)])))
    .then((entries) => {
      const m = Object.fromEntries(entries);
      const dockCells = new Set(docksAtZ.map((wz) => Math.floor(((wz - center.z) / unitsPerMeter - z0) / SECTION)));

      for (let i = 0; i < L; i++) {
        // back wall (-Z) and front wall (+Z, facing the default camera): windows every other section
        sides.back.add(place(i % 2 ? m.Wall_B : m.Wall_A, x0 + i * SECTION, 0, z0, 0));
        const door = doorsAt.includes(i);
        sides.front.add(place(door ? m.Wall_D : i % 2 ? m.Wall_B : m.Wall_A, x0 + (i + 1) * SECTION, 0, z1, Math.PI));
        if (door) sides.front.add(place(m.Personnel_Door, x0 + (i + 1) * SECTION, 0, z1, Math.PI));
        // roof: eave sections along the front and back, plain sections in between
        roof.add(place(m.Roof_A, x0 + i * SECTION, WALL_H, z0, 0));
        roof.add(place(m.Roof_A, x0 + (i + 1) * SECTION, WALL_H, z1, Math.PI));
        for (let j = 1; j < W - 1; j++) roof.add(place(m.Roof_B, x0 + i * SECTION, WALL_H, z0 + j * SECTION, 0));
      }
      for (let j = 0; j < W; j++) {
        // left (-X) and right (+X) walls, with a loading dock where a line meets them, and the gable band above
        const wall = dockCells.has(j) ? m.Dock_Wall_A : m.Wall_A;
        sides.left.add(place(wall, x0, 0, z0 + (j + 1) * SECTION, Math.PI / 2));
        sides.right.add(place(wall, x1, 0, z0 + j * SECTION, -Math.PI / 2));
        sides.left.add(place(m.Wall_C, x0, WALL_H, z0 + (j + 1) * SECTION, Math.PI / 2));
        sides.right.add(place(m.Wall_C, x1, WALL_H, z0 + j * SECTION, -Math.PI / 2));
      }
    })
    .then(() => ({ ok: true }))
    .catch((err) => {
      console.warn('Building models could not be loaded:', err);
      return { ok: false, error: String(err?.message ?? err) };
    });

  const local = new THREE.Vector3();
  const options = { walls: true, roof: true };

  return {
    group,
    ready,
    /** Problems loading textures so far (models report through `ready`). */
    textureFailures: failures,
    options,
    /** World-space footprint, for framing cameras and placing things inside. */
    bounds: {
      minX: center.x + x0 * unitsPerMeter, maxX: center.x + x1 * unitsPerMeter,
      minZ: center.z + z0 * unitsPerMeter, maxZ: center.z + z1 * unitsPerMeter,
      eaveY: center.y + WALL_H * unitsPerMeter,
    },
    // Hide each wall run the camera is outside of, and the roof when the camera is above it, so the
    // inside always shows: a dollhouse view from outside, the full hall from inside.
    update(camera) {
      group.worldToLocal(local.copy(camera.position));
      sides.back.visible = options.walls && local.z > z0;
      sides.front.visible = options.walls && local.z < z1;
      sides.left.visible = options.walls && local.x > x0;
      sides.right.visible = options.walls && local.x < x1;
      roof.visible = options.roof && local.y < WALL_H;
    },
  };
}
