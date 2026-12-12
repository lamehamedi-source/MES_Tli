// The people (employees, roles, qualifications, stamps, crews, shifts, work-centre requirements), read once at
// start-up: from the app's database where the server has one (GET /api/people, the source of truth), else from the
// exported file factory/people.json (the published page). Both are the same document; src/people/peopleModel.js reads it.
import { create } from 'zustand';
import { indexPeople } from '../people/peopleModel.js';

const BASE = import.meta.env.BASE_URL;

/** { loaded, storage: 'database' | 'files' | null, ix (the indexed document), error } */
export const usePeople = create(() => ({ loaded: false, storage: null, ix: null, error: '' }));

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

let ready = null;
/** Load the people (once). Never fails: without data, the people views say why. */
export function loadPeople() {
  return (ready ??= (async () => {
    let doc = null;
    let storage = null;
    let error = '';
    try {
      const r = await getJson(`${BASE}api/people`);
      if (r?.source === 'database') { doc = r; storage = 'database'; }
    } catch { /* no database on this server: the file */ }
    if (!doc) {
      try { doc = await getJson(`${BASE}factory/people.json`); storage = 'files'; } catch (e) { error = e.message; }
    }
    usePeople.setState({ loaded: true, storage, ix: doc ? indexPeople(doc) : null, error });
    return doc;
  })());
}
