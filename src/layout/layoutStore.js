// Load and save the factory layout (public/layout/factory.layout.json) and the files it imports (public/imports/).
// Saving goes to the app's server (npm run dev / preview / serve, see server/layoutFiles.mjs). Where the hosting is
// read-only, the layout and the imported files are kept in this browser (IndexedDB) instead, and loaded from there.
const BASE = import.meta.env.BASE_URL;
export const LAYOUT_URL = `${BASE}layout/factory.layout.json`;
const importUrl = (name) => `${BASE}imports/${encodeURIComponent(name)}`;

// ---- IndexedDB: one store, keys 'layout' and 'file:<name>' ----
let dbp = null;
function db() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('no IndexedDB'));
  return (dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('smart-factory-3d', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}
const idbGet = (key) => idb('readonly', (s) => s.get(key)).catch(() => undefined);
const idbPut = (key, value) => idb('readwrite', (s) => s.put(value, key));
const idbDel = (key) => idb('readwrite', (s) => s.delete(key)).catch(() => {});

/** The layout: this browser's saved copy if there is one, else the file. { layout, source: 'file' | 'browser' }. */
export async function loadLayoutFile() {
  const saved = await idbGet('layout');
  if (saved) return { layout: JSON.parse(saved), source: 'browser' };
  const res = await fetch(LAYOUT_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`The factory layout could not be loaded (HTTP ${res.status}).`);
  return { layout: await res.json(), source: 'file' };
}

/** The layout as text, one asset instance and one package per line (so the file reads like a table). */
export function formatLayout(layout) {
  const MARK = '"__LIST_%s__"';
  const lists = { assets: layout.assets, packages: layout.packages ?? [] };
  let text = JSON.stringify({ ...layout, assets: MARK.replace('%s', 'assets'), packages: MARK.replace('%s', 'packages') }, null, 2);
  for (const [key, list] of Object.entries(lists)) {
    const body = list.length ? `[\n${list.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]` : '[]';
    text = text.replace(JSON.stringify(MARK.replace('%s', key)), body);
  }
  return text + '\n';
}

/** Save the layout to the file, or to this browser where the server cannot write it. → { savedTo, reason } */
export async function saveLayoutFile(layout) {
  const text = formatLayout(layout);
  try {
    const res = await fetch(LAYOUT_URL, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    await idbDel('layout');
    return { savedTo: 'file' };
  } catch (e) {
    // the app only changes the layout by importing: with no imports left, the file is right as it is
    if (!layout.packages?.length) { await idbDel('layout'); return { savedTo: 'browser', reason: e.message }; }
    try { await idbPut('layout', text); } catch { return { savedTo: 'none', reason: `${e.message}; this browser cannot store it either` }; }
    return { savedTo: 'browser', reason: e.message };
  }
}

/** Save an imported file next to the layout (or in this browser). */
export async function saveImportFile(name, bytes) {
  try {
    const res = await fetch(importUrl(name), { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    return { savedTo: 'file' };
  } catch (e) {
    try { await idbPut(`file:${name}`, bytes); } catch { return { savedTo: 'none', reason: `${e.message}; this browser cannot store it either` }; }
    return { savedTo: 'browser', reason: e.message };
  }
}

/** An imported file's bytes: this browser's copy, else the server's. */
export async function readImportFile(name) {
  const saved = await idbGet(`file:${name}`);
  if (saved) return saved;
  const res = await fetch(importUrl(name), { cache: 'no-store' });
  if (!res.ok) throw new Error(`imports/${name} could not be loaded (HTTP ${res.status})`);
  return res.arrayBuffer();
}

export async function deleteImportFile(name) {
  await idbDel(`file:${name}`);
  await fetch(importUrl(name), { method: 'DELETE' }).catch(() => {});
}

/** Forget this browser's copy of the layout and its imported files (the file on the server is untouched). */
export async function forgetBrowserLayout() {
  await idb('readwrite', (s) => s.clear()).catch(() => {});
}
