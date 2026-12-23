// Application state (zustand). The scene writes live snapshots a few times a second; the adapters turn them into
// production orders and tags; React components read what they show.
import { create } from 'zustand';

/** UI: display settings, selections, panels. */
export const useUi = create((set) => ({
  settings: { cutaway: true, walls: true, roof: true, mannequin: true, orbit: false, fly: false, lineRunning: true, assist: 2 },
  cellSpeed: 3,
  view: 'showcase',
  labels: { orders: true, tags: true },
  selectedId: null,     // a component / station / AGV picked in the scene
  selectedOrder: null,  // a production order number
  listing: null,        // { title, lines } while the program listing is open
  configOpen: false,    // the Factory configuration dialog
  peopleOpen: null,     // the Employees window: { lineId?, employeeId? } while open
  opsOpen: null,        // the Operations window: { tab, lineId? } while open
  page: ['dashboard', 'tv'].includes(new URLSearchParams(location.search).get('view')) ? new URLSearchParams(location.search).get('view') : '3d', // '3d', 'dashboard' or 'tv'
  imports: 0,           // changes to the imported models (lists refresh on change)
  importProblems: [],   // what could not be loaded from the factory repository (files, packages)
  lineSelection: null,  // the line monitored (a line id from site.json) or 'all'; set when the repository loads
  preferredLine: null,  // the line saved in the user's preferences
  panels: { orders: innerWidth < 700, controls: innerWidth < 700 }, // collapsed panels
  ordersFilter: 'active', // the orders list: active, complete or all
  lineChoices: [],      // [{ id, name, type }] the lines of the site, and 'all'
  siteName: '',
  factoryStorage: null, // where the site and lines come from: 'database' (the app's server) or 'files'
  buildingStatus: { text: 'Building: loading…', error: false, visible: true },
  set: (patch) => set(patch),
}));

/** Show the 3D factory ('3d'), the dashboard ('dashboard') or TV mode ('tv'); kept in the URL (?view=dashboard|tv). */
export function setPage(page) {
  const url = new URL(location.href);
  if (page !== '3d') url.searchParams.set('view', page);
  else url.searchParams.delete('view');
  history.replaceState(null, '', url);
  useUi.setState({ page });
}

/** Live scene state, sampled from the factory. */
export const useLive = create(() => ({
  tick: 0,
  lineTime: 0,
  plan: null,           // the plan run's view (plan time, shift, per line: target, output, work-centre states)
  bike: { state: 'off', speed: 0, cadence: 0, motorW: 0, soc: 1, rangeKm: null, assist: 2 },
  takt: null,
  lines: [],
  cell: null,
  products: [],
}));

/** Production orders, their units (bikes, by serial) and their operation events. */
// parts: battery parts in work, by battery station → [{ id, name, op, unitSerial, orderNo, status, progress }]
// lines: the MES view of each pulse line (operations, feeder operations, numbering), set by configureMes
export const useOrders = create(() => ({ orders: {}, units: {}, parts: {}, events: [], lines: {} }));

/** Tag values: id → { value, quality: 'good' | 'stale' | 'bad', ts, source }. */
export const useTags = create(() => ({ tags: {}, mqtt: { state: 'off', detail: '' } }));
