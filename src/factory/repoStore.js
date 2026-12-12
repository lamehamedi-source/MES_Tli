// The factory repository, as the app reads and writes it: public/factory/ on the server (site.json, lines/<id>.json,
// packages/<id>.json with packages/index.json, models/<name>.3dxml). Writes go to the app's server (npm run dev /
// preview / serve, see server/factoryRepo.mjs). Where the hosting is read-only, changed files are kept in this browser
// instead and read from there first, so the factory looks the same after a reload, until the browser session ends:
// a new session reads everything from the server again.
//
// Where the server has the app's database (server/factoryDb.mjs), the site and lines come from there (GET
// /api/factory: the same documents as the files) and placed or removed items are saved as rows (/api/equipment);
// the catalog and 3D models stay files. Without it (the published page), the files are read as before.
import * as store from '../state/browserStore.js';

const BASE = import.meta.env.BASE_URL;

const urlOf = (rel) => `${BASE}factory/${rel.split('/').map(encodeURIComponent).join('/')}`;

// copies in this browser (one store for the app, cleared at the start of each browser session: src/state/browserStore.js)
const key = (rel) => `factory/${rel}`;
const idbGet = (rel) => store.get(key(rel));
const idbPut = (rel, value) => store.put(key(rel), value);
const idbDel = (rel) => store.del(key(rel));
const DELETED = '__deleted__';

/** Which repository files this browser holds instead of the server (for the UI). */
export async function browserCopies() {
  return (await store.keys('factory/')).map((k) => k.slice('factory/'.length));
}

/** Forget this browser's copies (the server's files are untouched). */
export const forgetBrowserCopies = () => store.clear('factory/');

/** Read a JSON file: this browser's copy if there is one, else the server's. → { doc, source: 'server' | 'browser' } */
export async function readJson(rel) {
  const saved = await idbGet(rel);
  if (saved === DELETED) throw new Error(`${rel} was deleted`);
  if (saved) return { doc: JSON.parse(saved), source: 'browser' };
  const res = await fetch(urlOf(rel), { cache: 'no-store' });
  if (!res.ok) throw new Error(`factory/${rel} could not be loaded (HTTP ${res.status})`);
  return { doc: await res.json(), source: 'server' };
}

/** A model file's bytes: this browser's copy, else the server's. */
export async function readModel(rel) {
  const saved = await idbGet(rel);
  if (saved && saved !== DELETED) return saved;
  const res = await fetch(urlOf(rel), { cache: 'no-store' });
  if (!res.ok) throw new Error(`factory/${rel} could not be loaded (HTTP ${res.status})`);
  return res.arrayBuffer();
}

/** A JSON document as text, with its "assets" list one instance per line (so the file reads like a table). */
export function formatDoc(doc) {
  const MARK = '"__LIST_assets__"';
  if (!Array.isArray(doc.assets)) return JSON.stringify(doc, null, 2) + '\n';
  let text = JSON.stringify({ ...doc, assets: '__LIST_assets__' }, null, 2);
  const body = doc.assets.length ? `[\n${doc.assets.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]` : '[]';
  text = text.replace(MARK, body);
  return text + '\n';
}

async function put(rel, body, type) {
  const res = await fetch(urlOf(rel), { method: 'PUT', headers: { 'Content-Type': type }, body });
  if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
}

/**
 * Save a file to the server, or to this browser where the server cannot write it. → { savedTo: 'server' | 'browser'
 * | 'none', reason? }. A rejected document (the server says what is wrong) is not kept anywhere.
 */
async function save(rel, body, type) {
  try {
    await put(rel, body, type);
    await idbDel(rel);
    return { savedTo: 'server' };
  } catch (e) {
    if (/^Not saved:/.test(e.message)) return { savedTo: 'none', reason: e.message };
    try { await idbPut(rel, body); } catch { return { savedTo: 'none', reason: `${e.message}; this browser cannot store it either` }; }
    return { savedTo: 'browser', reason: e.message };
  }
}

export const saveJson = (rel, doc) => save(rel, formatDoc(doc), 'application/json');
export const saveModel = (rel, bytes) => save(rel, bytes, 'application/octet-stream');

/** Save a package manifest; the server updates the catalog index (in this browser, its copy of the index is). */
export async function savePackage(manifest) {
  const r = await saveJson(`packages/${manifest.id}.json`, manifest);
  if (r.savedTo === 'browser') {
    const { doc } = await readJson('packages/index.json');
    const entry = { id: manifest.id, kind: manifest.kind, name: manifest.name, category: manifest.category, file: `packages/${manifest.id}.json`, geometry: manifest.geometry.kind, source: manifest.source };
    doc.packages = [...doc.packages.filter((p) => p.id !== manifest.id), entry];
    await idbPut('packages/index.json', JSON.stringify(doc));
  }
  return r;
}

/** Delete a file (an imported package, its model). */
export async function remove(rel) {
  try {
    const res = await fetch(urlOf(rel), { method: 'DELETE' });
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    await idbDel(rel);
    return { savedTo: 'server' };
  } catch (e) {
    try { await idbPut(rel, DELETED); } catch { return { savedTo: 'none', reason: e.message }; }
    if (rel.startsWith('packages/')) {
      const id = rel.replace(/^packages\/|\.json$/g, '');
      const { doc } = await readJson('packages/index.json');
      doc.packages = doc.packages.filter((p) => p.id !== id);
      await idbPut('packages/index.json', JSON.stringify(doc));
    }
    return { savedTo: 'browser', reason: e.message };
  }
}

async function api(method, path, body) {
  const res = await fetch(`${BASE}api/${path}`, {
    method, cache: 'no-store', credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
  try { return JSON.parse(text); } catch { throw new Error('no factory database on this server'); }
}

/** The site and lines from the factory database, or null where there is none (static hosting, no database). */
async function loadFromDatabase() {
  try {
    const r = await api('GET', 'factory');
    return r?.source === 'database' && r.site ? r : null;
  } catch { return null; }
}

/**
 * Add an item to the factory database. body: { packageId, lineId?, workCenterId?, position, rotationY?, params?,
 * idPrefix } → { row, savedTo: 'database' } or { savedTo: 'none', reason } (the server says why it refused).
 */
export async function addEquipment(body) {
  try { return { row: await api('POST', 'equipment', body), savedTo: 'database' }; } catch (e) { return { savedTo: 'none', reason: e.message }; }
}

/** Remove (deactivate) an item in the factory database. → { savedTo: 'database' } or { savedTo: 'none', reason } */
export async function removeEquipment(id) {
  try { await api('DELETE', `equipment/${encodeURIComponent(id)}`); return { savedTo: 'database' }; } catch (e) { return { savedTo: 'none', reason: e.message }; }
}

/**
 * Load the whole repository (storage: 'database' | 'files'): the site, every line (all are read: a feeder line needs the line it feeds, and the
 * line picker lists them) and the catalog index with its manifests.
 */
export async function loadRepository() {
  const fromDb = await loadFromDatabase();
  const problems = [];
  let site;
  let lines = {};
  const sources = {};
  if (fromDb) {
    ({ site, lines } = fromDb);
    sources['site.json'] = 'database';
    for (const l of site.lines) sources[l.file] = 'database';
  } else {
    const r = await readJson('site.json');
    site = r.doc;
    sources['site.json'] = r.source;
  }
  if (!fromDb) await Promise.all(site.lines.map(async (l) => {
    try {
      const { doc, source } = await readJson(l.file);
      lines[l.id] = doc;
      sources[l.file] = source;
    } catch (e) { problems.push(e.message); }
  }));
  const { doc: index } = await readJson('packages/index.json');
  const manifests = {};
  await Promise.all(index.packages.map(async (p) => {
    try { manifests[p.id] = (await readJson(p.file)).doc; } catch (e) { problems.push(e.message); }
  }));
  return { site, lines, index, manifests, problems, sources, storage: fromDb ? 'database' : 'files' };
}
