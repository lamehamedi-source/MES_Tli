// Mock MES feed: production orders built from the bikes moving down the pulse lines. Each bike is one unit (an SFC /
// serialized unit) of a production order; its operations are its product's routing, one per work centre of its line.
// Each line file sets its numbering ("mes": serial and order prefixes, units per order, the models built mixed): an
// order holds bikes of one model. Feeder lines add sub-operations (battery parts built for each bike). Events
// (arrived, work done, left for packing) are recorded as the units move. All values are sample data.
import { useOrders } from './store.js';
import { getPackage, hasPackage } from '../catalog/index.js';
import { esnOf, orderOf, orderSerials } from '../sim/schedule.js';

export const partSerial = (prefix, unitSerial) => `DEMO-${prefix}-${unitSerial}`;

/**
 * The MES view of every pulse line in the repository (shown or not: a feeder line shown on its own still makes
 * orders for the line it feeds): its operations, the feeder operations for its bikes, its numbering, its models.
 */
export function configureMes(repo) {
  const lines = {};
  for (const doc of Object.values(repo.lines)) {
    if (doc.type !== 'pulse') continue;
    const models = (doc.products?.length ? doc.products : [doc.product]).map((id) => (hasPackage(id) ? getPackage(id) : { id, name: id, partNumber: id }));
    const routing = models[0]?.routing ?? [];
    lines[doc.id] = {
      id: doc.id, name: doc.name, mes: doc.mes, unitName: doc.unitName ?? 'unit', exitName: doc.exitName ?? 'Outgoing',
      models: models.map((m) => ({ product: m.name, material: m.partNumber ?? m.id })),
      operations: routing.map((op, i) => ({ op: op.op, title: op.title, station: doc.workCenters[i] })),
      feederOps: Object.values(repo.lines).filter((f) => f.type === 'feeder' && f.feeds === doc.id).flatMap((f) => (f.operations ?? []).map((o) => ({
        op: o.op, title: o.title, station: o.workCenter, lineId: f.id, unitSlot: doc.workCenters.indexOf(o.forUnitAt), parts: o.parts ?? [],
      }))),
    };
  }
  useOrders.setState({ lines });
  doneParts.clear();
}

/** A unit's line, from the MES configuration. */
export const lineOf = (unit) => useOrders.getState().lines[unit?.lineId] ?? null;

/** The battery parts of a bike and their status, from where the bike is on its line. */
export function feederPartsFor(line, unit) {
  return (line?.feederOps ?? []).flatMap((n) => n.parts.map((part) => {
    const slot = unit?.slot ?? -2;
    const done = unit?.status === 'complete' || slot > n.unitSlot || (slot === n.unitSlot && unit.progress >= 1);
    const status = done ? 'done' : slot === n.unitSlot ? 'in work' : 'waiting';
    return { op: n.op, title: n.title, station: n.station, name: part.name, serial: unit?.serial != null ? partSerial(part.prefix, unit.serial) : null, status };
  }));
}

function newOrder(line, orderNo) {
  const { mes } = line;
  const i = Number(orderNo.slice(mes.orderPrefix.length)) - mes.firstOrder;
  const serials = orderSerials(mes, i);
  const model = line.models[i % line.models.length];
  const due = new Date(`${mes.dueFrom ?? '2026-12-21'}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + Math.floor(i / line.models.length)); // a due date per order pair, a day apart (sample)
  return {
    orderNo, lineId: line.id, lineName: line.name, sample: true,
    product: model.product, material: model.material, quantity: mes.unitsPerOrder,
    serials, esns: serials.map((s) => esnOf(mes, s)),
    due: due.toISOString().slice(0, 10),
  };
}

const doneParts = new Set(); // station:unit pairs whose parts are logged as completed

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
    if (!prev) log(a.esn, a.orderNo, 'created', `${a.esn} started on the ${line.name} (frame in the incoming buffer)`);
    else {
      if (prev.slot !== a.slot && a.slot >= 0 && !a.moving) log(a.esn, a.orderNo, 'arrived', `${a.esn} arrived at ${ops[a.slot].op} ${ops[a.slot].title}`);
      if (workDone && !(prev.completed > opIndex)) log(a.esn, a.orderNo, 'done', `${a.esn} completed ${ops[a.slot].op} ${ops[a.slot].title}`);
    }
    units[a.esn] = u;
  }

  // parts in work on the feeder lines, each for one bike (and its order) of the line fed
  const parts = {};
  for (const w of snap.feeder ?? []) {
    const line = lines[w.feeds];
    const n = line?.feederOps.find((x) => x.station === w.stationId);
    if (!n || w.serial == null) continue;
    order(line, w.orderNo);
    const progress = w.moving ? 1 : Math.min(1, w.progress / 0.5);
    parts[w.stationId] = n.parts.map((part) => ({
      id: partSerial(part.prefix, w.serial), name: part.name, op: n.op, opTitle: n.title, stationId: w.stationId,
      unitSerial: w.serial, esn: w.esn, orderNo: w.orderNo,
      status: progress >= 1 ? 'done' : 'in work', progress,
    }));
    const key = `${w.stationId}:${w.serial}`;
    if (progress >= 1 && !doneParts.has(key)) {
      doneParts.add(key);
      const what = n.parts.length ? `${n.parts.map((pt) => `${pt.name} ${partSerial(pt.prefix, w.serial)}`).join(' and ')} ${n.parts.length > 1 ? 'were' : 'was'} completed` : `${n.title} was completed`;
      log(w.esn, w.orderNo, 'feeder', `${what} (${n.op}) for ${w.esn}`);
    }
  }

  // units no longer on their line after the last station have gone on (packing and shipping)
  for (const [esn, u] of Object.entries(units)) {
    if (!seen.has(esn) && u.status !== 'complete') {
      const exitName = lines[u.lineId]?.exitName ?? 'Outgoing';
      units[esn] = { ...u, status: 'complete', completed: lines[u.lineId]?.operations.length ?? u.completed, progress: 1, carrier: null, stationId: null, stationTitle: exitName, moving: false };
      log(esn, u.orderNo, 'complete', `${esn} left the line for ${exitName.toLowerCase()}`);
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
