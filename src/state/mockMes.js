// Mock MES feed: production orders built from the engines moving down the pulse lines. Each engine is one unit (an
// SFC / serialized unit) of a production order; its operations are its product's routing, one per work centre of
// its line. Each line file sets its numbering ("mes": serial, ESN and order prefixes, units per order). Feeder lines
// add sub-operations (nacelle parts built for each engine). Events (arrived, work done, left for test) are recorded
// as the units move. All values are sample data.
import { useOrders } from './store.js';
import { getPackage, hasPackage } from '../catalog/index.js';
import { esnOf, orderOf } from '../sim/schedule.js';

export const partSerial = (prefix, engineSerial) => `DEMO-${prefix}-${engineSerial}`;

/**
 * The MES view of every pulse line in the repository (shown or not: a feeder line shown on its own still makes
 * orders for the line it feeds): its operations, the feeder operations for its engines, its numbering.
 */
export function configureMes(repo) {
  const lines = {};
  for (const doc of Object.values(repo.lines)) {
    if (doc.type !== 'pulse') continue;
    const pkg = hasPackage(doc.product) ? getPackage(doc.product) : null;
    const routing = pkg?.routing ?? [];
    lines[doc.id] = {
      id: doc.id, name: doc.name, mes: doc.mes,
      product: doc.mes.productName ?? pkg?.name ?? doc.product, material: pkg?.partNumber ?? doc.product,
      operations: routing.map((op, i) => ({ op: op.op, title: op.title, station: doc.workCenters[i] })),
      nacelleOps: Object.values(repo.lines).filter((f) => f.type === 'feeder' && f.feeds === doc.id).flatMap((f) => (f.operations ?? []).map((o) => ({
        op: o.op, title: o.title, station: o.workCenter, lineId: f.id, engineSlot: doc.workCenters.indexOf(o.forEngineAt), parts: o.parts ?? [],
      }))),
    };
  }
  useOrders.setState({ lines });
  doneParts.clear();
}

/** A unit's line, from the MES configuration. */
export const lineOf = (unit) => useOrders.getState().lines[unit?.lineId] ?? null;

/** The nacelle parts of an engine and their status, from where the engine is on its line. */
export function nacellePartsFor(line, unit) {
  return (line?.nacelleOps ?? []).flatMap((n) => n.parts.map((part) => {
    const slot = unit?.slot ?? -2;
    const done = unit?.status === 'complete' || slot > n.engineSlot || (slot === n.engineSlot && unit.progress >= 1);
    const status = done ? 'done' : slot === n.engineSlot ? 'in work' : 'waiting';
    return { op: n.op, title: n.title, station: n.station, name: part.name, serial: unit?.serial != null ? partSerial(part.prefix, unit.serial) : null, status };
  }));
}

function newOrder(line, orderNo) {
  const { mes } = line;
  const i = Number(orderNo.slice(mes.orderPrefix.length)) - mes.firstOrder;
  const first = mes.firstSerial + i * mes.unitsPerOrder;
  const serials = Array.from({ length: mes.unitsPerOrder }, (_, k) => first + k);
  const due = new Date(`${mes.dueFrom ?? '2026-12-08'}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + i); // a due date per order, a day apart (sample)
  return {
    orderNo, lineId: line.id, lineName: line.name, sample: true,
    product: line.product, material: line.material, quantity: mes.unitsPerOrder,
    serials, esns: serials.map((s) => esnOf(mes, s)),
    due: due.toISOString().slice(0, 10),
  };
}

const doneParts = new Set(); // station:engine pairs whose parts are logged as completed

/** Feed one live snapshot (from the factory) into the orders store. */
export function ingestMes(snap) {
  const { units: prevUnits, orders: prevOrders, events: prevEvents, lines } = useOrders.getState();
  const units = { ...prevUnits };
  const orders = { ...prevOrders };
  const events = prevEvents.slice();
  const t = snap.lineTime;
  const log = (esn, orderNo, type, text) => events.push({ t, esn, orderNo, type, text });
  const seen = new Set();
  const order = (line, orderNo) => (orders[orderNo] ??= newOrder(line, orderNo));

  for (const a of snap.products) {
    const line = lines[a.lineId];
    if (!line) continue;
    seen.add(a.esn);
    order(line, a.orderNo);
    const prev = units[a.esn];
    const ops = line.operations;
    const opIndex = a.slot; // -1 in the incoming buffer
    const workDone = !a.moving && a.progress >= 0.5 && a.slot >= 0;
    const u = {
      lineId: a.lineId, serial: a.serial, esn: a.esn, orderNo: a.orderNo, carrier: a.agvId, // the AGV carrying it now
      slot: a.slot, moving: a.moving,
      stationId: a.stationId, stationTitle: a.stationTitle, buildState: a.done,
      // per operation: done, in work, or waiting
      completed: Math.max(0, workDone ? opIndex + 1 : opIndex), status: a.slot < 0 ? 'queued' : 'in work',
      progress: a.slot < 0 ? 0 : (a.moving ? 1 : Math.min(1, a.progress / 0.5)),
    };
    if (!prev) log(a.esn, a.orderNo, 'created', `${a.esn} started on the ${line.name} (HP core in incoming buffer)`);
    else {
      if (prev.slot !== a.slot && a.slot >= 0 && !a.moving) log(a.esn, a.orderNo, 'arrived', `${a.esn} arrived at ${ops[a.slot].op} ${ops[a.slot].title}`);
      if (workDone && !(prev.completed > opIndex)) log(a.esn, a.orderNo, 'done', `${a.esn} completed ${ops[a.slot].op} ${ops[a.slot].title}`);
    }
    units[a.esn] = u;
  }

  // parts in work on the feeder lines, each for one engine (and its order) of the line fed
  const parts = {};
  for (const w of snap.nacelle ?? []) {
    const line = lines[w.feeds];
    const n = line?.nacelleOps.find((x) => x.station === w.stationId);
    if (!n || w.serial == null) continue;
    order(line, w.orderNo);
    const progress = w.moving ? 1 : Math.min(1, w.progress / 0.5);
    parts[w.stationId] = n.parts.map((part) => ({
      id: partSerial(part.prefix, w.serial), name: part.name, op: n.op, opTitle: n.title, stationId: w.stationId,
      engineSerial: w.serial, esn: w.esn, orderNo: w.orderNo,
      status: progress >= 1 ? 'done' : 'in work', progress,
    }));
    const key = `${w.stationId}:${w.serial}`;
    if (progress >= 1 && !doneParts.has(key)) {
      doneParts.add(key);
      log(w.esn, w.orderNo, 'nacelle', `${n.parts.map((pt) => `${pt.name} ${partSerial(pt.prefix, w.serial)}`).join(' and ')} ${n.parts.length > 1 ? 'were' : 'was'} completed (${n.op}) for ${w.esn}`);
    }
  }

  // units no longer on their line after the last station have gone to the test cell
  for (const [esn, u] of Object.entries(units)) {
    if (!seen.has(esn) && u.status !== 'complete') {
      units[esn] = { ...u, status: 'complete', completed: lines[u.lineId]?.operations.length ?? u.completed, progress: 1, carrier: null, stationId: null, stationTitle: 'Test cell', moving: false };
      log(esn, u.orderNo, 'complete', `${esn} left the line for the test cell`);
    }
  }
  // order status from its units
  for (const o of Object.values(orders)) {
    const nOps = lines[o.lineId]?.operations.length || 1;
    const us = o.esns.map((e) => units[e]).filter(Boolean);
    const done = us.filter((u) => u.status === 'complete').length;
    const ops = Array.from({ length: nOps }).reduce((n, _, i) => n + us.filter((u) => u.completed > i).length, 0);
    orders[o.orderNo] = {
      ...o,
      status: done === o.quantity ? 'complete' : us.length === 0 ? 'released' : 'in work',
      unitsDone: done, unitsStarted: us.length,
      progress: ops / (o.quantity * nOps),
    };
  }
  useOrders.setState({ units, orders, parts, events: events.slice(-300) });
}

export { esnOf, orderOf };
