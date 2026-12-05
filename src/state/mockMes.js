// Mock MES feed: production orders built from the engines moving down the pulse line. Each engine is one
// unit (an SFC / serialized unit) of a production order of 4 engines; its operations are the 7 stations. Events
// (arrived, work done, left for test) are recorded as the units move. All values are sample data.
import { useOrders } from './store.js';

export const UNITS_PER_ORDER = 4;
export const OPERATIONS = [
  { op: '0010', station: 'station-1', title: 'Core receiving & kitting' },
  { op: '0020', station: 'station-2', title: 'LP turbine module' },
  { op: '0030', station: 'station-3', title: 'Fan & booster module' },
  { op: '0040', station: 'station-4', title: 'Fan blades & spinner' },
  { op: '0050', station: 'station-5', title: 'Externals dressing' },
  { op: '0060', station: 'station-6', title: 'Nacelle fit check' },
  { op: '0070', station: 'station-7', title: 'Final inspection & dispatch' },
];

// Nacelle parts built for each engine at the nacelle stations (sub-operations of the engine's order). Each station
// works on the parts of one engine per takt: N1 for the engine at station 2, N2 at station 3, N3 at station 4.
export const NACELLE_OPS = [
  { op: 'N010', station: 'nacelle-1', title: 'Inlet cowl assembly', engineSlot: 1, parts: [{ name: 'Inlet cowl', prefix: 'IC' }] },
  { op: 'N020', station: 'nacelle-2', title: 'Fan cowl assembly', engineSlot: 2, parts: [{ name: 'Fan cowl LH', prefix: 'FCL' }, { name: 'Fan cowl RH', prefix: 'FCR' }] },
  { op: 'N030', station: 'nacelle-3', title: 'Thrust reverser assembly', engineSlot: 3, parts: [{ name: 'Thrust reverser LH', prefix: 'TRL' }, { name: 'Thrust reverser RH', prefix: 'TRR' }] },
];
export const partSerial = (prefix, engineSerial) => `DEMO-${prefix}-${engineSerial}`;

/** The nacelle parts of an engine and their status, from where the engine is on the line. */
export function nacellePartsFor(unit) {
  return NACELLE_OPS.flatMap((n) => n.parts.map((part) => {
    const slot = unit?.slot ?? -2;
    const done = unit?.status === 'complete' || slot > n.engineSlot || (slot === n.engineSlot && unit.progress >= 1);
    const status = done ? 'done' : slot === n.engineSlot ? 'in work' : 'waiting';
    return { op: n.op, title: n.title, station: n.station, name: part.name, serial: partSerial(part.prefix, unit?.serial), status };
  }));
}

const FIRST_SERIAL = 560100;
export const esnOf = (serial) => `DEMO-ESN-${serial}`;
export const orderOf = (serial) => `DEMO-PO-${4100 + Math.floor((serial - FIRST_SERIAL) / UNITS_PER_ORDER)}`;
const orderIndex = (orderNo) => Number(orderNo.split('-').pop()) - 4100;

function newOrder(orderNo) {
  const i = orderIndex(orderNo);
  const first = FIRST_SERIAL + i * UNITS_PER_ORDER;
  return {
    orderNo,
    sample: true,
    product: 'LEAP-1A engine build (sample)',
    material: 'DEMO-LEAP1A-BUILD',
    quantity: UNITS_PER_ORDER,
    serials: Array.from({ length: UNITS_PER_ORDER }, (_, k) => first + k),
    // a due date per order, a day apart (sample)
    due: new Date(Date.UTC(2026, 11, 8 + i)).toISOString().slice(0, 10),
  };
}

const doneNacelle = new Set(); // station:engine pairs whose parts are logged as completed

/** Feed one live snapshot (from the factory) into the orders store. */
export function ingestMes(snap) {
  const { units: prevUnits, orders: prevOrders, events: prevEvents } = useOrders.getState();
  const units = { ...prevUnits };
  const orders = { ...prevOrders };
  const events = prevEvents.slice();
  const t = snap.lineTime;
  const log = (serial, type, text) => events.push({ t, serial, orderNo: orderOf(serial), type, text });
  const seen = new Set();

  for (const a of snap.products) {
    const serial = a.serial;
    seen.add(serial);
    const orderNo = orderOf(serial);
    if (!orders[orderNo]) orders[orderNo] = newOrder(orderNo);
    const prev = units[serial];
    const opIndex = a.slot; // -1 in the incoming buffer
    const workDone = !a.moving && a.progress >= 0.5 && a.slot >= 0;
    const u = {
      serial, esn: esnOf(serial), orderNo, carrier: a.agvId, // the AGV carrying the engine now
      slot: a.slot, moving: a.moving,
      stationId: a.stationId, stationTitle: a.stationTitle, buildState: a.done,
      // per operation: done, in work, or waiting
      completed: Math.max(0, workDone ? opIndex + 1 : opIndex), status: a.slot < 0 ? 'queued' : 'in work',
      progress: a.slot < 0 ? 0 : (a.moving ? 1 : Math.min(1, a.progress / 0.5)),
    };
    if (!prev) log(serial, 'created', `${u.esn} started (HP core in incoming buffer)`);
    else {
      if (prev.slot !== a.slot && a.slot >= 0 && !a.moving) log(serial, 'arrived', `${u.esn} arrived at ${OPERATIONS[a.slot].op} ${OPERATIONS[a.slot].title}`);
      if (workDone && !(prev.completed > opIndex)) log(serial, 'done', `${u.esn} completed ${OPERATIONS[a.slot].op} ${OPERATIONS[a.slot].title}`);
    }
    units[serial] = u;
  }
  // nacelle parts in work at N1–N3, each for one engine (and its order)
  const parts = {};
  for (const w of snap.nacelle ?? []) {
    const n = NACELLE_OPS.find((x) => x.station === w.stationId);
    if (!n || w.serial == null) continue;
    const working = !w.moving;
    const progress = working ? Math.min(1, w.progress / 0.5) : 1;
    parts[w.stationId] = n.parts.map((part) => ({
      id: partSerial(part.prefix, w.serial), name: part.name, op: n.op, opTitle: n.title, stationId: w.stationId,
      engineSerial: w.serial, esn: esnOf(w.serial), orderNo: orderOf(w.serial),
      status: progress >= 1 ? 'done' : 'in work', progress,
    }));
    const key = `${w.stationId}:${w.serial}`;
    if (progress >= 1 && !doneNacelle.has(key)) {
      doneNacelle.add(key);
      log(w.serial, 'nacelle', `${n.parts.map((pt) => `${pt.name} ${partSerial(pt.prefix, w.serial)}`).join(' and ')} ${n.parts.length > 1 ? 'were' : 'was'} completed (${n.op}) for ${esnOf(w.serial)}`);
    }
  }

  // units no longer on the line after the last station have gone to the test cell
  for (const [serial, u] of Object.entries(units)) {
    if (!seen.has(Number(serial)) && u.status !== 'complete') {
      units[serial] = { ...u, status: 'complete', completed: OPERATIONS.length, progress: 1, carrier: null, stationId: null, stationTitle: 'Test cell', moving: false };
      log(Number(serial), 'complete', `${u.esn} left the line for the test cell`);
    }
  }
  // order status from its units
  for (const o of Object.values(orders)) {
    const us = o.serials.map((s) => units[s]).filter(Boolean);
    const done = us.filter((u) => u.status === 'complete').length;
    const ops = OPERATIONS.reduce((n, _, i) => n + us.filter((u) => u.completed > i).length, 0);
    orders[o.orderNo] = {
      ...o,
      status: done === o.quantity ? 'complete' : us.length === 0 ? 'released' : 'in work',
      unitsDone: done, unitsStarted: us.length,
      progress: ops / (o.quantity * OPERATIONS.length),
    };
  }
  useOrders.setState({ units, orders, parts, events: events.slice(-300) });
}
