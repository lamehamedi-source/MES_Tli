// The factory repository, as the app reads and writes it: public/factory/ on the server (site.json, lines/<id>.json,
// packages/<id>.json with packages/index.json, models/<name>.3dxml). Writes go to the app's server (npm run dev /
// preview / serve, see server/factoryRepo.mjs). Where the hosting is read-only, changed files are kept in this browser
// (IndexedDB) instead and read from there first, so the factory looks the same after a reload.
const BASE = import.meta.env.BASE_URL;
const urlOf = (rel) => `${BASE}factory/${rel.split('/').map(encodeURIComponent).join('/')}`;

// ---- IndexedDB: one store, key = the file's path in the repository ----
let dbp = null;
function db() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('no IndexedDB'));
  return (dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('smart-factory-repo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('files', mode);
    const req = fn(tx.objectStore('files'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}
const idbGet = (key) => idb('readonly', (s) => s.get(key)).catch(() => undefined);
const idbPut = (key, value) => idb('readwrite', (s) => s.put(value, key));
const idbDel = (key) => idb('readwrite', (s) => s.delete(key)).catch(() => {});
const DELETED = '__deleted__';

/** Which files this browser holds instead of the server (for the UI). */
export async function browserCopies() {
  return (await idb('readonly', (s) => s.getAllKeys()).catch(() => [])) ?? [];
}

/** Forget this browser's copies (the server's files are untouched). */
export async function forgetBrowserCopies() {
  await idb('readwrite', (s) => s.clear()).catch(() => {});
}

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

/**
 * Load the whole repository: the site, every line (all are read: a feeder line needs the line it feeds, and the
 * line picker lists them) and the catalog index with its manifests.
 */
export async function loadRepository() {
  const { doc: site, source: siteSource } = await readJson('site.json');
  const lines = {};
  const problems = [];
  const sources = { 'site.json': siteSource };
  await Promise.all(site.lines.map(async (l) => {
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
  return { site, lines, index, manifests, problems, sources };
}
