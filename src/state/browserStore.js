// The one place this browser keeps data for the app: an IndexedDB database "smart-factory", store "files", keyed by
// path (factory/site.json, factory/lines/<id>.json, factory/packages/…, factory/models/…, config/rtfdt.xml, ui/line).
// The server is the source of truth: these are copies of what the app could not save there (read-only hosting) and
// the line last monitored. They last for one browser session: when a new session starts (a new tab or window, after
// the browser was closed), they are cleared and everything is read from the server again. Within a session, a reload
// keeps them.
const DB = 'smart-factory';
const STORE = 'files';
const SESSION_KEY = 'smart-factory-session';
// earlier versions kept data in these; they are removed
const LEGACY_DBS = ['smart-factory-3d', 'smart-factory-repo'];
const LEGACY_LOCAL = ['smart-factory-3d:rtfdt.xml', 'smart-factory-line'];

let dbp = null;
function open() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('no IndexedDB'));
  return (dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
async function tx(mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

/** True if this page load starts a new browser session (no marker in sessionStorage yet). */
function newSession() {
  try {
    if (sessionStorage.getItem(SESSION_KEY)) return false;
    sessionStorage.setItem(SESSION_KEY, new Date().toISOString());
    return true;
  } catch {
    return true; // no sessionStorage: every load is a new session
  }
}

// Once per page load: on a new session, drop every copy (and the legacy stores), so the server's files are used.
const ready = (async () => {
  if (!newSession()) return;
  await tx('readwrite', (s) => s.clear()).catch(() => {});
  for (const name of LEGACY_DBS) try { indexedDB.deleteDatabase(name); } catch { /* ignore */ }
  for (const key of LEGACY_LOCAL) try { localStorage.removeItem(key); } catch { /* ignore */ }
})();

export async function get(key) {
  await ready;
  return tx('readonly', (s) => s.get(key)).catch(() => undefined);
}
export async function put(key, value) {
  await ready;
  return tx('readwrite', (s) => s.put(value, key));
}
export async function del(key) {
  await ready;
  return tx('readwrite', (s) => s.delete(key)).catch(() => {});
}
/** The keys held, optionally under a prefix ('factory/'). */
export async function keys(prefix = '') {
  await ready;
  const all = (await tx('readonly', (s) => s.getAllKeys()).catch(() => [])) ?? [];
  return all.filter((k) => String(k).startsWith(prefix));
}
/** Forget the copies under a prefix (all of them by default): the server's files are used again. */
export async function clear(prefix = '') {
  for (const k of await keys(prefix)) await del(k);
}
