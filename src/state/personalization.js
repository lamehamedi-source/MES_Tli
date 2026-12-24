// User preferences and settings, saved in the database table "personalization" on the app's server
// (server/personalization.mjs, /api/personalization). Loaded once at start-up and applied to the UI; each change is
// saved back (one row per preference). Where there is no database (the published, read-only page), they are kept in
// this browser for the session instead (src/state/browserStore.js).
import { create } from 'zustand';
import { useUi } from './store.js';
import * as store from './browserStore.js';

const API = `${import.meta.env.BASE_URL}api/personalization`;
const BROWSER_KEY = 'prefs';

/**
 * The preferences: each key, how to read it from the UI state, and how to apply a saved value.
 * line: the line monitored. settings: the display toggles. labels: data shown
 * in the scene. cellSpeed: the weld cell's program speed. panels: which panels are collapsed. ordersFilter: the orders list filter.
 */
const PREFS = {
  // (the line is chosen once the site's lines are known: FactoryScene reads preferredLine)
  line: { read: (s) => s.lineSelection, apply: (v, s) => ({ preferredLine: v, ...(s.lineChoices.some((c) => c.id === v) ? { lineSelection: v } : {}) }) },
  // (only the settings the app still has: older saved ones, like the former showcase bike's, are left out)
  settings: { read: (s) => s.settings, apply: (v, s) => ({ settings: { ...s.settings, ...Object.fromEntries(Object.entries(v ?? {}).filter(([k]) => k in s.settings)) } }) },
  labels: { read: (s) => s.labels, apply: (v, s) => ({ labels: { ...s.labels, ...v } }) },
  cellSpeed: { read: (s) => s.cellSpeed, apply: (v) => ({ cellSpeed: Number(v) || 3 }) },
  panels: { read: (s) => s.panels, apply: (v, s) => ({ panels: { ...s.panels, ...v } }) },
  ordersFilter: { read: (s) => s.ordersFilter, apply: (v) => ({ ordersFilter: v }) },
};

/**
 * Where the preferences are: { loaded, storage: 'database' | 'browser', user, named, source, updatedAt, saving,
 * error }. storage 'browser' says why (error).
 */
export const usePrefs = create(() => ({ loaded: false, storage: null, user: '', named: false, source: 'app', updatedAt: null, saving: 0, error: '', saved: {} }));

async function call(method, path = '', body) {
  const res = await fetch(`${API}${path}`, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
  try { return JSON.parse(text); } catch { throw new Error('no personalization database on this server'); }
}

// the defaults: the UI's starting values (a preference not saved for a user is its default; the line stays as it is)
const s0 = useUi.getState();
const DEFAULTS = Object.fromEntries(Object.entries(PREFS).filter(([k]) => k !== 'line').map(([k, p]) => [k, p.read(s0)]));

let applying = false;
/** Put saved preferences into the UI state (and the scene, if it is built); the others back to their defaults. */
function apply(prefs) {
  const s = useUi.getState();
  const patch = {};
  for (const [k, p] of Object.entries(PREFS)) {
    const v = prefs[k] ?? DEFAULTS[k];
    if (v !== undefined) Object.assign(patch, p.apply(v, { ...s, ...patch }));
  }
  applying = true;
  useUi.setState(patch);
  applying = false;
  const f = useUi.getState().factory;
  if (f) {
    for (const [k, v] of Object.entries(useUi.getState().settings)) f.actions.set(k, v);
    f.actions.setCellSpeed(useUi.getState().cellSpeed);
  }
  usePrefs.setState({ saved: { ...prefs } });
}

let ready = null;
/** Load the preferences (once). Resolves with the saved values, applied to the UI. */
export function loadPersonalization() {
  return (ready ??= (async () => {
    let prefs = {};
    try {
      const r = await call('GET');
      prefs = r.prefs;
      usePrefs.setState({ loaded: true, storage: 'database', user: r.user, named: r.named, source: r.source, updatedAt: r.updatedAt, error: '' });
    } catch (e) {
      prefs = (await store.get(BROWSER_KEY)) ?? {};
      usePrefs.setState({ loaded: true, storage: 'browser', user: '', named: false, error: e.message });
    }
    apply(prefs);
    watch();
    return prefs;
  })());
}

// ---- saving: each preference that changes is written (debounced) as its own row ----
const timers = {};
async function save(key, value) {
  const { storage } = usePrefs.getState();
  usePrefs.setState((s) => ({ saving: s.saving + 1 }));
  try {
    if (storage === 'database') {
      const r = await call('PUT', `/${encodeURIComponent(key)}`, value);
      usePrefs.setState((s) => ({ updatedAt: r.updatedAt, error: '', saved: { ...s.saved, [key]: value } }));
    } else {
      const all = { ...((await store.get(BROWSER_KEY)) ?? {}), [key]: value };
      await store.put(BROWSER_KEY, all);
      usePrefs.setState((s) => ({ saved: { ...s.saved, [key]: value } }));
    }
  } catch (e) {
    usePrefs.setState({ error: `Not saved: ${e.message}` });
  } finally {
    usePrefs.setState((s) => ({ saving: s.saving - 1 }));
  }
}

let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  useUi.subscribe((s, prev) => {
    if (applying) return;
    for (const [key, p] of Object.entries(PREFS)) {
      const v = p.read(s);
      if (v === p.read(prev) || v == null) continue;
      if (JSON.stringify(v) === JSON.stringify(usePrefs.getState().saved[key])) continue;
      clearTimeout(timers[key]);
      timers[key] = setTimeout(() => save(key, p.read(useUi.getState())), 600);
    }
  });
}

/** Use another user's preferences (a user name; empty for anonymous). Applies them. */
export async function switchUser(name) {
  const r = await call('PUT', '/user', { name });
  usePrefs.setState({ user: r.user, named: r.named, source: r.source, updatedAt: r.updatedAt, error: '' });
  apply(r.prefs);
  return r;
}

/** Back to the defaults: delete this user's saved preferences (or this browser's), then reload the page. */
export async function resetPersonalization() {
  if (usePrefs.getState().storage === 'database') await call('DELETE');
  else await store.del(BROWSER_KEY);
  location.reload();
}
