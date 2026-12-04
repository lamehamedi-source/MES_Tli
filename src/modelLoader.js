// Loading of the scene's glTF models and textures using nothing but fetch() of the page's own files: no <img>
// loads and no data: or blob: URLs, which every host that serves the page allows.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const MODELS = `${import.meta.env.BASE_URL}models/`;
// The models ship as .glb; a build can point at .json copies (glTF JSON) for hosts that do not serve .glb.
export const MODEL_EXT = import.meta.env.VITE_MODEL_EXT || '.glb';

/** Problems loading textures so far, for an on-screen status. */
export const textureFailures = [];

const loader = new GLTFLoader();

/** Load models/<path><ext>, where path has no extension. */
export async function loadModel(path) {
  const url = `${MODELS}${path}${MODEL_EXT}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${path}${MODEL_EXT}: HTTP ${res.status}`);
  if (MODEL_EXT !== '.json') return loader.parseAsync(await res.arrayBuffer(), MODELS);
  // glTF JSON with its geometry as a base64 data: URI: rebuild the binary GLB in memory and parse that,
  // so no further request is made
  const json = await res.json();
  const buffer = json.buffers?.[0];
  const m = /^data:[^,]*;base64,(.*)$/.exec(buffer?.uri ?? '');
  if (!m) return loader.parseAsync(JSON.stringify(json), MODELS);
  delete buffer.uri;
  const bin = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  return loader.parseAsync(toGlb(json, bin), MODELS);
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

const textures = new Map();
/**
 * A texture from models/<path>, decoded with createImageBitmap. Returned at once and filled in when it arrives.
 * glTF UV convention: not flipped. color: sRGB colour data (false for data maps such as ORM).
 */
export function loadTexture(path, { color = true, repeat = false } = {}) {
  const key = `${path}|${color}|${repeat}`;
  if (!textures.has(key)) {
    const tex = new THREE.Texture();
    fetch(`${MODELS}${path}`)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
      .then((blob) => createImageBitmap(blob))
      .then((bitmap) => { tex.image = bitmap; tex.needsUpdate = true; })
      .catch((err) => textureFailures.push(`texture ${path}: ${err.message}`));
    tex.flipY = false;
    if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (color) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.set(key, tex);
  }
  return textures.get(key);
}
