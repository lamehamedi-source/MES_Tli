// Package catalog, on the Open Industry Project's model (PartPackage + scene instances): a package describes one kind
// of thing once (id, name, category, a typed parameter schema, the PLC/MQTT tags it exposes, and a build function);
// the layout and the line create instances of it by id with their own parameters.
//
// Two catalogs share this registry and stay apart:
//   kind 'asset'   — the factory: structure, equipment, tools, robots, AGVs, operators (src/catalog/assets)
//   kind 'product' — what the factory makes: the engine, nacelle parts, the AFP panel (src/products)
// Asset packages never build product geometry and product packages never build equipment: equipment exposes mount
// points (an AGV's carry point, a turntable's top, a fixture's cradle, the AFP cell's layup tool) and the line puts
// product instances on them.

// The catalog is stored on the server (public/factory/packages: one manifest per package, see applyManifest). The
// app's code holds the geometry builders: each built-in package below is registered with its builder and default
// data, and a server manifest that names that builder overrides the data (name, parameters, routing, ply book…) or
// defines a new package on the same builder (the LEAP-1B on the LEAP-1A's). Imported packages build from their 3D
// file (public/factory/models), read when an instance needs them.
const packages = new Map();
const builtins = new Map(); // the code's own definitions, by id (manifests are applied over these)

const PARAM_TYPES = ['number', 'boolean', 'string', 'enum', 'color'];
const TAG_TYPES = ['BOOL', 'INT', 'DINT', 'REAL', 'STRING'];

/**
 * Register a package.
 *   { id, kind: 'asset' | 'product', name, category, description?,
 *     params: { name: { type, default, label?, unit?, min?, max?, options? } },
 *     tags?:   { name: { dir: 'in' | 'out', stType, desc? } },   // the signals an instance exposes, like OIP tag params
 *     mounts?: { name: desc },                                    // where other instances can be put (asset packages)
 *     ...package-specific fields (a product's partNumber, bom, routing),
 *     build(params, ctx) → { object, api?, components? } }
 */
export function definePackage(pkg) {
  if (!pkg.id || !pkg.name || !pkg.category) throw new Error(`Package needs id, name and category: ${pkg.id}`);
  if (pkg.kind !== 'asset' && pkg.kind !== 'product') throw new Error(`${pkg.id}: kind must be 'asset' or 'product'`);
  if (typeof pkg.build !== 'function') throw new Error(`${pkg.id}: build(params) is missing`);
  if (packages.has(pkg.id)) throw new Error(`Package ${pkg.id} is defined twice`);
  for (const [k, spec] of Object.entries(pkg.params ?? {})) {
    if (!PARAM_TYPES.includes(spec.type)) throw new Error(`${pkg.id}.${k}: unknown param type ${spec.type}`);
    if (!('default' in spec)) throw new Error(`${pkg.id}.${k}: param needs a default`);
  }
  for (const [k, t] of Object.entries(pkg.tags ?? {})) {
    if (!['in', 'out'].includes(t.dir) || !TAG_TYPES.includes(t.stType)) throw new Error(`${pkg.id}.${k}: tag needs dir in|out and stType`);
  }
  const p = Object.freeze({ params: {}, tags: {}, mounts: {}, source: 'built-in', ...pkg });
  packages.set(p.id, p);
  if (p.source === 'built-in') builtins.set(p.id, p);
  return p;
}

// manifest fields that are data (everything else of a package is the builder's)
const DATA_FIELDS = ['name', 'category', 'description', 'partNumber', 'serialPrefix', 'bom', 'routing', 'plyBook', 'tags', 'mounts'];

/**
 * Apply a server manifest (public/factory/packages/<id>.json) to the catalog.
 *   geometry { kind: 'builder', builder }: the package builds with that built-in builder; the manifest's data replaces
 *     the built-in data, and its parameter specs are merged over the builder's (per parameter and per field).
 *   geometry { kind: '3dxml', ... }: an imported package, registered by the importer (registerImported).
 * Returns the package, or null for imported ones.
 */
export function applyManifest(m) {
  if (m.geometry?.kind !== 'builder') return null;
  const base = builtins.get(m.geometry.builder);
  if (!base) throw new Error(`${m.id}: no built-in builder ${m.geometry.builder}`);
  if (m.kind !== base.kind) throw new Error(`${m.id}: kind ${m.kind} does not match its builder (${base.kind})`);
  const params = {};
  for (const [k, spec] of Object.entries(base.params)) params[k] = { ...spec, ...(m.params?.[k] ?? {}) };
  for (const [k, spec] of Object.entries(m.params ?? {})) if (!(k in params)) params[k] = spec;
  const data = Object.fromEntries(DATA_FIELDS.filter((f) => f in m).map((f) => [f, m[f]]));
  const pkg = { ...base, ...data, id: m.id, kind: m.kind, params, builder: base.id, manifest: m, source: m.source === 'imported' ? 'imported' : m.id === base.id ? 'built-in' : 'server' };
  packages.delete(m.id);
  return definePackageQuiet(pkg);
}

/** Register a package built elsewhere (an imported 3D XML package), replacing any earlier one of that id. */
export function registerImported(pkg) {
  packages.delete(pkg.id);
  return definePackageQuiet({ ...pkg, source: 'imported' });
}

function definePackageQuiet(pkg) {
  for (const [k, spec] of Object.entries(pkg.params ?? {})) {
    if (!PARAM_TYPES.includes(spec.type)) throw new Error(`${pkg.id}.${k}: unknown param type ${spec.type}`);
    if (!('default' in spec)) throw new Error(`${pkg.id}.${k}: param needs a default`);
  }
  const p = Object.freeze({ params: {}, tags: {}, mounts: {}, ...pkg });
  packages.set(p.id, p);
  return p;
}

export function getPackage(id) {
  const p = packages.get(id);
  if (!p) throw new Error(`No package ${id} in the catalog`);
  return p;
}

export const hasPackage = (id) => packages.has(id);

/** Take a package out of the catalog (an imported package whose last instance was removed). */
export function removePackage(id) { packages.delete(id); }

/** Packages of one kind ('asset' or 'product'), for listings. */
export function listPackages(kind) {
  return [...packages.values()].filter((p) => !kind || p.kind === kind);
}

/**
 * An instance's parameters: the package defaults, overridden by the instance's values. As in OIP, values the schema
 * does not know are dropped (with a warning), and numbers are clamped to their range.
 */
export function resolveParams(pkg, params = {}) {
  const out = {};
  for (const [k, spec] of Object.entries(pkg.params)) {
    let v = k in params ? params[k] : spec.default;
    if (spec.type === 'number') {
      v = Number(v);
      if (!Number.isFinite(v)) v = spec.default;
      if (spec.min !== undefined) v = Math.max(spec.min, v);
      if (spec.max !== undefined) v = Math.min(spec.max, v);
    } else if (spec.type === 'boolean') v = Boolean(v);
    else if (spec.type === 'enum' && !spec.options.includes(v)) v = spec.default;
    else if (spec.type === 'string' || spec.type === 'color') v = String(v);
    out[k] = v;
  }
  const unknown = Object.keys(params).filter((k) => !(k in pkg.params));
  if (unknown.length) console.warn(`${pkg.id}: dropped unknown params ${unknown.join(', ')}`);
  return out;
}

/**
 * Create an instance: { id, packageId, kind, params, object, api, components }.
 * Every mesh is tagged with the instance id (for picking and data) unless the package tagged it itself, or
 * tagMeshes is false (an instance whose package tags its own components, like the showcase engine).
 */
export function instantiate(packageId, { id, params, ctx = {}, tagMeshes = true } = {}) {
  const pkg = getPackage(packageId);
  const resolved = resolveParams(pkg, params);
  const built = pkg.build(resolved, { instanceId: id, package: pkg, ...ctx });
  const object = built.object;
  object.name = id ?? pkg.id;
  object.userData.instanceId = id;
  object.userData.packageId = pkg.id;
  if (id && tagMeshes) object.traverse((o) => { if (o.isMesh && !o.userData.componentId) o.userData.componentId = id; });
  return { id, packageId: pkg.id, kind: pkg.kind, package: pkg, params: resolved, object, api: built.api ?? {}, components: built.components ?? null };
}
