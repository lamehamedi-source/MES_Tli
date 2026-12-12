// Figures for the Buffers, Performance and Quality / stock / demand screens (sample data), from the operations data
// and the plan run. Pure functions of plan time, like the plan run, so every load shows the same.
import { daysOfCover, dayTarget, powerKw, demandOf } from './opsModel.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);

/**
 * The level of a buffer at a plan moment. An incoming buffer is topped up to capacity every 4 h (a delivery from
 * stores) and each unit started takes one; a buffer between steps holds what the line made in the last
 * targetLevel × takt (× 1.2), the time the next step takes to pull it.
 */
export function bufferLevel(run, b, ms) {
  const group = run.groupOf(b.lineId);
  if (!b.afterWorkCenterId) {
    const start = +run.clock.start;
    const period = 4 * HOUR;
    const last = start + Math.floor(Math.max(0, ms - start) / period) * period;
    return clamp(b.capacity - (run.unitsAt(group, ms) - run.unitsAt(group, last)), 0, b.capacity);
  }
  const window = b.targetLevel * run.taktOf(group) * run.k * 1000 * 1.2;
  return clamp(run.unitsAt(group, ms) - run.unitsAt(group, ms - window), 0, b.capacity);
}

/** A buffer's state: 'empty' (the next step starves), 'low' (under target), 'ok', 'full' (the step before is blocked). */
export function bufferState(b, level) {
  if (level <= 0) return 'empty';
  if (level >= b.capacity) return 'full';
  return level < b.targetLevel ? 'low' : 'ok';
}

/** A buffer's level every `step` ms over the `hours` before a plan moment: [{ at, level }]. */
export function bufferSeries(run, b, ms, hours = 12, step = 15 * 60000) {
  const out = [];
  for (let at = ms - hours * HOUR; at <= ms; at += step) out.push({ at, level: at < +run.clock.start ? null : bufferLevel(run, b, at) });
  return out;
}

/**
 * The plan week day by day up to now: [{ date, target, output, demand, partial }] for a line. Output is what its group
 * completed that day (today: so far).
 */
export function planWeek(run, ix, lineId, ms) {
  const group = run.groupOf(lineId);
  const demand = new Map(demandOf(ix, lineId, run.clock).map((x) => [x.date.toDateString(), x.quantity]));
  const out = [];
  for (let i = 0; i < 7; i++) {
    const day = addDays(run.clock.weekStart, i);
    const from = Math.max(+day, +run.clock.start);
    const to = +addDays(day, 1);
    const done = ms >= from;
    out.push({
      date: day, target: dayTarget(ix, lineId, day), demand: demand.get(day.toDateString()) ?? null,
      output: done ? run.unitsAt(group, Math.min(ms, to)) - run.unitsAt(group, from) : null,
      partial: ms < to && ms >= from,
    });
  }
  return out;
}

/** The power drawn now by a line's work centres (kW), from their states. */
export function powerNow(ix, line) {
  return Object.entries(line.states).reduce((n, [wc, s]) => n + powerKw(ix, wc, s.state === 'running' ? 'running' : s.state === 'waiting' ? 'waiting' : 'stopped'), 0);
}

/**
 * The stock of a line: [{ item, onHand, cover (days), state }]. Daily use: the plan week's average daily target.
 * Work in progress counts the carriers of the line (one unit each). state: 'below' (under the minimum days),
 * 'above' (over the maximum), 'ok'.
 */
export function stockOf(ix, lineDoc, clock) {
  const perDay = Array.from({ length: 7 }, (_, i) => dayTarget(ix, lineDoc.id, addDays(clock.weekStart, i))).reduce((a, b) => a + b, 0) / 7;
  return (ix.doc.inventoryItems ?? []).filter((it) => it.lineId === lineDoc.id).map((item) => {
    const onHand = item.kind === 'wip' ? (lineDoc.carriers?.length ?? lineDoc.workCenters.length) : item.onHand;
    const cover = item.perUnit ? daysOfCover({ ...item, onHand }, perDay) : onHand != null && perDay ? onHand / perDay : null;
    const state = cover == null ? 'ok' : cover < item.minDays ? 'below' : cover > item.maxDays ? 'above' : 'ok';
    return { item, onHand, cover, state, perDay };
  });
}

export { DAY, HOUR };
