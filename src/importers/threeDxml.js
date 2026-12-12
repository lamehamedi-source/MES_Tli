// 3D XML importer (Dassault Systèmes .3dxml, as exported by CATIA / 3DEXPERIENCE / SOLIDWORKS for viewing).
//
// A .3dxml file is a ZIP archive: Manifest.xml names the root file, which holds the product structure
// (Reference3D = a part or product, Instance3D = a placed child with a RelativeMatrix, ReferenceRep = a part's
// geometry file, InstanceRep = which part owns which geometry). Geometry is in tessellated .3DRep XML files:
// nested Rep elements, each with a VertexBuffer (Positions, Normals) and Faces given as triangles, strips or fans.
//
// Supported: the tessellated (XML) form, assemblies of any depth with shared parts, per-rep and per-face colours.
// Not supported: CGR (binary, proprietary) geometry, exact B-rep/NURBS, PMI, materials beyond a flat colour.
// Those parts are reported in `warnings` and imported without geometry.
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';

const nums = (s) => (s ? s.trim().split(/[\s,;]+/).filter(Boolean).map(Number) : []);
// a list of index groups ("0 1 2 3,4 5 6"): strips and fans are comma-separated
const groups = (s) => (s ? s.split(',').map((g) => nums(g)).filter((g) => g.length >= 3) : []);
const kids = (el, name) => [...el.children].filter((c) => c.localName === name);
const kid = (el, name) => kids(el, name)[0] ?? null;
const text = (el, name) => kid(el, name)?.textContent.trim() ?? '';
const basename = (p) => p.replace(/^urn:3DXML:/i, '').split(/[/\\:]/).pop().toLowerCase();

function parseXml(str, what) {
  const doc = new DOMParser().parseFromString(str, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(`${what} is not valid XML: ${err.textContent.split('\n')[0]}`);
  return doc;
}

function colorOf(el) {
  const c = el && kid(el, 'SurfaceAttributes') && kid(kid(el, 'SurfaceAttributes'), 'Color');
  if (!c) return null;
  const f = (a, d) => (c.hasAttribute(a) ? Number(c.getAttribute(a)) : d);
  return { color: new THREE.Color(f('red', 0.8), f('green', 0.8), f('blue', 0.8)), alpha: f('alpha', 1) };
}

/** Triangle indices from a Face element: triangles, strips (alternating winding) and fans. */
function faceIndices(face) {
  const out = [...nums(face.getAttribute('triangles'))];
  for (const s of groups(face.getAttribute('strips'))) {
    for (let i = 2; i < s.length; i++) out.push(...(i % 2 ? [s[i - 1], s[i - 2], s[i]] : [s[i - 2], s[i - 1], s[i]]));
  }
  for (const f of groups(face.getAttribute('fans'))) {
    for (let i = 2; i < f.length; i++) out.push(f[0], f[i - 1], f[i]);
  }
  return out;
}

const materialCache = new Map();
function materialFor(c) {
  const key = c ? `${c.color.getHexString()}:${c.alpha}` : 'default';
  if (!materialCache.has(key)) {
    materialCache.set(key, new THREE.MeshStandardMaterial({
      color: c ? c.color : new THREE.Color(0.72, 0.74, 0.78), roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide,
      transparent: c ? c.alpha < 1 : false, opacity: c ? c.alpha : 1,
    }));
  }
  return materialCache.get(key);
}

/** Meshes from a Rep element and its nested Reps. inherited: the colour from an enclosing Rep. */
function repMeshes(rep, inherited, stats) {
  const meshes = [];
  const own = colorOf(rep) ?? inherited;
  const vb = kid(rep, 'VertexBuffer');
  const faces = kid(rep, 'Faces'); // the full-detail faces; PolygonalLOD children (coarser levels) are skipped
  if (vb && faces) {
    const pos = nums(text(vb, 'Positions'));
    const nrm = nums(text(vb, 'Normals'));
    // one geometry per colour, so faces with their own colour keep it
    const byColor = new Map();
    for (const face of kids(faces, 'Face')) {
      const c = colorOf(face) ?? own;
      const key = c ? `${c.color.getHexString()}:${c.alpha}` : 'default';
      if (!byColor.has(key)) byColor.set(key, { c, idx: [] });
      byColor.get(key).idx.push(...faceIndices(face));
    }
    for (const { c, idx } of byColor.values()) {
      if (!idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (nrm.length === pos.length) geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      geo.setIndex(idx);
      if (nrm.length !== pos.length) geo.computeVertexNormals();
      meshes.push(new THREE.Mesh(geo, materialFor(c)));
      stats.triangles += idx.length / 3;
    }
  }
  for (const child of kids(rep, 'Rep')) meshes.push(...repMeshes(child, own, stats));
  return meshes;
}

/** RelativeMatrix: the local X, Y, Z axes, then the translation (the upper 3×4 of a column-major transform). */
function matrixOf(s) {
  const m = nums(s);
  if (m.length !== 12) return new THREE.Matrix4();
  return new THREE.Matrix4().set(
    m[0], m[3], m[6], m[9],
    m[1], m[4], m[7], m[10],
    m[2], m[5], m[8], m[11],
    0, 0, 0, 1,
  );
}

/**
 * Parse a .3dxml file. Returns { object, name, parts, stats, warnings }:
 *   object: a Group in the file's own coordinates (usually millimetres, Z up)
 *   parts:  the product structure, flattened: { path, name, reference, depth, object } for every placed instance
 */
export function parse3DXML(buffer, fileName = 'model.3dxml') {
  const bytes = new Uint8Array(buffer);
  const warnings = [];
  const stats = { triangles: 0, references: 0, instances: 0, reps: 0, repsWithoutGeometry: 0 };

  // the archive's files, by lower-case basename (references inside the file use names, paths or urns)
  let files;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const all = unzipSync(bytes);
    files = new Map(Object.entries(all).map(([k, v]) => [basename(k), { path: k, data: v }]));
  } else if (/^\s*</.test(strFromU8(bytes.subarray(0, 64)).replace(/^\uFEFF/, ''))) {
    files = new Map([[basename(fileName), { path: fileName, data: bytes }]]); // a bare (unzipped) root file
  } else {
    throw new Error(`${fileName} is not a 3D XML file (neither a ZIP archive nor XML).`);
  }
  const read = (name) => {
    const f = files.get(basename(name));
    return f ? strFromU8(f.data) : null;
  };

  // root file: from the manifest, else the only .3dxml entry
  let rootName = null;
  const manifest = read('Manifest.xml');
  if (manifest) rootName = parseXml(manifest, 'Manifest.xml').getElementsByTagName('Root')[0]?.textContent.trim();
  if (!rootName) rootName = [...files.values()].find((f) => /\.3dxml$/i.test(f.path))?.path;
  const rootXml = rootName && read(rootName);
  if (!rootXml) throw new Error('No product structure found (no Manifest.xml root and no .3dxml entry in the archive).');
  const doc = parseXml(rootXml, rootName);

  const ps = doc.getElementsByTagName('ProductStructure')[0];
  if (!ps) throw new Error(`${rootName} has no <ProductStructure>.`);
  const byId = (tag) => new Map([...ps.getElementsByTagName(tag)].map((e) => [e.getAttribute('id'), e]));
  const refs = byId('Reference3D');
  const insts = [...ps.getElementsByTagName('Instance3D')];
  const repRefs = byId('ReferenceRep');
  const instReps = [...ps.getElementsByTagName('InstanceRep')];
  stats.references = refs.size;
  stats.instances = insts.length;
  stats.reps = repRefs.size;

  // geometry of each ReferenceRep, built once and cloned where a part is used again
  const repCache = new Map();
  function repGroup(id) {
    if (repCache.has(id)) return repCache.get(id).clone();
    const rr = repRefs.get(id);
    const g = new THREE.Group();
    g.name = rr?.getAttribute('name') ?? `rep-${id}`;
    if (rr) {
      const format = (rr.getAttribute('format') ?? '').toUpperCase();
      const file = rr.getAttribute('associatedFile') ?? '';
      let roots = [];
      if (format && format !== 'TESSELLATED') {
        warnings.push(`${g.name}: ${format} geometry is not supported (export with "tessellated" 3D XML); imported without geometry.`);
      } else if (kids(rr, 'Rep').length) {
        roots = kids(rr, 'Rep'); // geometry inside the root file
      } else {
        const xml = read(file);
        if (!xml) warnings.push(`${g.name}: geometry file ${file || '(none)'} is missing from the archive.`);
        else {
          const repDoc = parseXml(xml, file);
          const top = repDoc.documentElement;
          roots = [...top.getElementsByTagName('Root'), ...kids(top, 'Rep')];
          if (!roots.length) roots = [top];
        }
      }
      for (const r of roots) for (const m of repMeshes(r, null, stats)) g.add(m);
      if (!g.children.length) stats.repsWithoutGeometry++;
    }
    repCache.set(id, g);
    return g.clone();
  }

  const childrenOf = new Map();
  for (const i of insts) {
    const parent = text(i, 'IsAggregatedBy');
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(i);
  }
  const repsOf = new Map();
  for (const ir of instReps) {
    const owner = text(ir, 'IsAggregatedBy');
    if (!repsOf.has(owner)) repsOf.set(owner, []);
    repsOf.get(owner).push(text(ir, 'IsInstanceOf'));
  }
  const instantiated = new Set(insts.map((i) => text(i, 'IsInstanceOf')));
  const rootId = ps.getAttribute('root') || [...refs.keys()].find((id) => !instantiated.has(id)) || [...refs.keys()][0];
  if (!rootId) throw new Error('The product structure has no Reference3D.');

  const parts = [];
  const refName = (id) => refs.get(id)?.getAttribute('name') ?? `ref-${id}`;
  function build(refId, depth, path, seen) {
    const g = new THREE.Group();
    if (seen.has(refId)) { warnings.push(`Cycle in the product structure at ${refName(refId)}.`); return g; }
    const next = new Set(seen).add(refId);
    for (const repId of repsOf.get(refId) ?? []) g.add(repGroup(repId));
    for (const inst of childrenOf.get(refId) ?? []) {
      const childRef = text(inst, 'IsInstanceOf');
      const name = inst.getAttribute('name') || refName(childRef);
      const childPath = `${path}/${name}`;
      const child = build(childRef, depth + 1, childPath, next);
      child.name = name;
      child.applyMatrix4(matrixOf(text(inst, 'RelativeMatrix')));
      parts.push({ path: childPath, name, reference: refName(childRef), depth: depth + 1, object: child });
      g.add(child);
    }
    return g;
  }
  const object = build(rootId, 0, refName(rootId), new Set());
  object.name = refName(rootId);
  parts.unshift({ path: object.name, name: object.name, reference: object.name, depth: 0, object });
  if (!stats.triangles) warnings.push('No tessellated geometry was found in the file.');
  return { object, name: object.name, parts, stats, warnings };
}
