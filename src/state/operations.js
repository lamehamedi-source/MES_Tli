// The operations sample data (plan clock, shift targets, stop reasons, planned stops, buffers, quality checks,
// inventory, demand, energy profiles, safety incidents), read once at start-up: from the app's database where the
// server has one (GET /api/operations, the source of truth), else from the exported file factory/operations.json
// (the published page). It is indexed with the shifts of the people data; src/operations/opsModel.js reads it.
import { create } from 'zustand';
import { indexOperations } from '../operations/opsModel.js';
import { loadPeople, usePeople } from './people.js';

const BASE = import.meta.env.BASE_URL;

/** { loaded, storage: 'database' | 'files' | null, ix (the indexed document), error } */
export const useOperations = create(() => ({ loaded: false, storage: null, ix: null, error: '' }));

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

let ready = null;
/** Load the operations data (once), after the people (for the shifts). Never fails. */
export function loadOperations() {
  return (ready ??= (async () => {
    let doc = null;
    let storage = null;
    let error = '';
    try {
      const r = await getJson(`${BASE}api/operations`);
      if (r?.source === 'database') { doc = r; storage = 'database'; }
    } catch { /* no database on this server: the file */ }
    if (!doc) {
      try { doc = await getJson(`${BASE}factory/operations.json`); storage = 'files'; } catch (e) { error = e.message; }
    }
    await loadPeople();
    let ix = null;
    try {
      if (doc) ix = indexOperations(doc, usePeople.getState().ix?.doc?.shifts ?? []);
    } catch (e) { error = e.message; }
    useOperations.setState({ loaded: true, storage, ix, error });
    return doc;
  })());
}
