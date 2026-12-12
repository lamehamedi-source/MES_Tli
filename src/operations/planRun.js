// The plan run: runs the line simulations on the plan clock (operations data, sample values).
//
// - Line time (the simulation's seconds) maps to plan time through the plan clock (src/operations/opsModel.js).
// - A line only works during its shifts, and a stop anywhere holds it: a pulse line moves all its carriers together,
//   and a feeder line works in step with the line it feeds, so a stop on either holds both (a "group"). The work time
//   of a group is the plan time it has run since the clock's start, back in line seconds: the simulations run on it,
//   so a breakdown really stops the AGVs and costs output.
// - Nights and weekends without a shift are skipped (the clock jumps to the next shift start).
// - The state of each work centre (running, waiting for a stop elsewhere on the line, planned stop, unplanned stop,
//   off shift), the shift's target, output and a forecast, all pure functions of line time, so every load and every
//   client shows the same.
import { planClock, shiftAt, shiftsOn, plannedStops, unplannedStopsOfWeek, targetFor, mondayOf, isoDay } from './opsModel.js';

const DAY_MS = 86400000;
const MIN_MS = 60000;
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, date.getHours(), date.getMinutes());

/** Merge intervals [a, b] (ms). */
export function merge(intervals) {
  const s = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of s) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}
/** The parts of `windows` not covered by `holes` (both merged and sorted). */
export function subtract(windows, holes) {
  const out = [];
  for (const [a0, b] of windows) {
    let a = a0;
    for (const [h0, h1] of holes) {
      if (h1 <= a || h0 >= b) continue;
      if (h0 > a) out.push([a, h0]);
      a = Math.max(a, h1);
      if (a >= b) break;
    }
    if (a < b) out.push([a, b]);
  }
  return out;
}
const lengthOf = (intervals) => intervals.reduce((n, [a, b]) => n + b - a, 0);
const clip = (intervals, from, to) => intervals.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a);

/** The shift windows [start, end] (ms) that overlap a period. */
function shiftWindows(ix, from, to) {
  const out = [];
  for (let day = addDays(new Date(from), -1); +day < to; day = addDays(day, 1)) {
    for (const w of shiftsOn(ix, new Date(day.getFullYear(), day.getMonth(), day.getDate()))) {
      if (+w.end > from && +w.start < to) out.push([+w.start, +w.end]);
    }
  }
  return merge(out);
}

/**
 * ix: the indexed operations data. lines: every line document by id (also lines not shown: a feeder line works for
 * the line it feeds). today: the day the app was opened (the plan week).
 */
export function createPlanRun(ix, { lines, today = new Date() }) {
  const clock = planClock(ix, today);
  const k = ix.clock.secondsPerLineSecond;
  const startMs = +clock.start;
  const groupOf = (lineId) => (lines[lineId]?.type === 'feeder' ? lines[lineId].feeds : lineId);
  const membersOf = (group) => Object.keys(lines).filter((id) => groupOf(id) === group);
  const taktOf = (group) => { const p = lines[group]?.pulse; return p ? p.dwell + p.move : 18; };
  const toPlanMs = (lineTime) => startMs + lineTime * k * 1000;
  const toLineTime = (ms) => (ms - startMs) / 1000 / k;

  // the stops of a line in a week (planned and unplanned), cached
  const stopCache = new Map();
  function weekStops(lineId, weekStart) {
    const key = `${lineId}/${isoDay(weekStart)}`;
    if (!stopCache.has(key)) {
      const to = addDays(weekStart, 7);
      const wcs = lines[lineId]?.workCenters ?? [];
      stopCache.set(key, [...plannedStops(ix, lineId, weekStart, to), ...unplannedStopsOfWeek(ix, lineId, wcs, weekStart)]
        .map((s) => ({ ...s, a: +s.start, b: +s.end })).sort((x, y) => x.a - y.a));
    }
    return stopCache.get(key);
  }
  /** The stops of a line overlapping a period (ms), planned and unplanned. */
  function stopsOf(lineId, from, to) {
    const out = [];
    for (let w = mondayOf(new Date(from - DAY_MS)); +w < to; w = addDays(w, 7)) {
      for (const s of weekStops(lineId, w)) if (s.b > from && s.a < to && !out.includes(s)) out.push(s);
    }
    return out;
  }
  const stopsOfGroup = (group, from, to) => membersOf(group).flatMap((id) => stopsOf(id, from, to));

  // the run intervals of a group in a week: shift time minus every stop of its lines; with prefix sums
  const runCache = new Map();
  function weekRuns(group, weekStart) {
    const key = `${group}/${isoDay(weekStart)}`;
    if (!runCache.has(key)) {
      const from = +weekStart;
      const to = +addDays(weekStart, 7);
      const holds = merge(stopsOfGroup(group, from, to).map((s) => [s.a, s.b]));
      const runs = subtract(clip(shiftWindows(ix, from, to), from, to), holds);
      const prefix = [0];
      for (const [a, b] of runs) prefix.push(prefix.at(-1) + b - a);
      runCache.set(key, { runs, prefix, total: prefix.at(-1) });
    }
    return runCache.get(key);
  }
  /** Run time (ms) of a group from Monday 00:00 of its week up to a moment. */
  function runInWeek(group, ms) {
    const { runs, prefix } = weekRuns(group, mondayOf(new Date(ms)));
    let lo = 0;
    let hi = runs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (runs[m][1] <= ms) lo = m + 1; else hi = m; }
    const r = runs[lo];
    return prefix[lo] + (r && ms > r[0] ? ms - r[0] : 0);
  }
  // run time of the whole weeks before a week, from the clock's week
  const baseCache = new Map();
  function runBeforeWeek(group, weekStart) {
    const key = `${group}/${isoDay(weekStart)}`;
    if (!baseCache.has(key)) {
      let n = 0;
      for (let w = clock.weekStart; w < weekStart; w = addDays(w, 7)) n += weekRuns(group, w).total;
      baseCache.set(key, n);
    }
    return baseCache.get(key);
  }
  /** Run time (ms) of a group from the clock's start up to a plan moment. */
  function runMs(group, ms) {
    if (ms <= startMs) return 0;
    return runBeforeWeek(group, mondayOf(new Date(ms))) + runInWeek(group, ms) - runInWeek(group, startMs);
  }

  /** The simulation time of a line at a line time: the time its group has worked (line seconds). */
  const workTime = (lineId, lineTime) => runMs(groupOf(lineId), toPlanMs(lineTime)) / 1000 / k;
  /** Units completed by a line's group up to a plan moment (one per takt of work). */
  const unitsAt = (group, ms) => Math.floor(runMs(group, ms) / 1000 / k / taktOf(group));

  /** The line time of the next shift start after a plan moment (or the same line time while a shift runs). */
  function skipOffShift(lineTime) {
    const ms = toPlanMs(lineTime);
    if (shiftAt(ix, new Date(ms))) return lineTime;
    for (let d = 0; d < 9; d++) {
      const day = addDays(new Date(ms), d);
      const next = shiftsOn(ix, new Date(day.getFullYear(), day.getMonth(), day.getDate())).map((w) => +w.start).filter((s) => s > ms).sort((a, b) => a - b)[0];
      if (next) return toLineTime(next);
    }
    return lineTime;
  }

  /** The state of a work centre at a plan moment: { state, stop, reason, until (ms) }. */
  function stateOf(lineId, workCenterId, ms) {
    const shift = shiftAt(ix, new Date(ms));
    if (!shift) return { state: 'off-shift', stop: null, reason: null, until: null };
    const group = groupOf(lineId);
    const own = stopsOf(lineId, ms - DAY_MS, ms + 1).filter((s) => s.a <= ms && s.b > ms && (s.workCenterId === workCenterId || s.workCenterId == null));
    const stop = own.find((s) => !s.planned) ?? own[0];
    if (stop) return { state: stop.planned ? 'planned-stop' : 'unplanned-stop', stop, reason: ix.reasons.get(stop.reasonId) ?? null, until: stop.b };
    const other = stopsOfGroup(group, ms - DAY_MS, ms + 1).find((s) => s.a <= ms && s.b > ms);
    if (other) return { state: 'waiting', stop: other, reason: ix.reasons.get(other.reasonId) ?? null, until: other.b };
    return { state: 'running', stop: null, reason: null, until: null };
  }

  /**
   * The units a group is expected to complete in a shift: what it made up to `ms`, then the shift's remaining time
   * less the planned stops still to come (`planned`: [{ a, b }], by default the line's own), with no further
   * breakdowns (they can't be known).
   */
  function forecast(group, shift, ms, planned) {
    const end = +shift.end;
    const now = Math.min(Math.max(ms, +shift.start), end);
    const future = planned ?? stopsOfGroup(group, now, end).filter((s) => s.planned);
    // a stop running now (any kind) still holds the line until it ends
    const current = stopsOfGroup(group, now, now + 1).filter((s) => s.a <= now && s.b > now).map((s) => [s.a, s.b]);
    const holds = merge([...future.map((s) => [s.a, s.b]), ...current]);
    const remaining = lengthOf(subtract([[now, end]], holds));
    const takt = taktOf(group) * k * 1000;
    const done = runMs(group, now);
    return Math.floor((done + remaining) / takt) - Math.floor(runMs(group, +shift.start) / takt);
  }

  /** Units completed by a group in a shift up to a moment, and by each hour of the shift: [{ at, units }]. */
  function shiftProgress(group, shift, ms) {
    const s = +shift.start;
    const base = unitsAt(group, s);
    const hours = [];
    for (let at = s + 3600000; at <= +shift.end; at += 3600000) hours.push({ at, units: at <= ms ? unitsAt(group, at) - base : null });
    return { output: unitsAt(group, Math.min(ms, +shift.end)) - base, hours };
  }

  /** What the screens show at a line time, for the lines given (ids). */
  function snapshot(lineTime, lineIds) {
    const ms = toPlanMs(lineTime);
    const shift = shiftAt(ix, new Date(ms));
    return {
      time: ms,
      shift: shift ? { id: shift.shift.id, name: shift.shift.name, start: +shift.start, end: +shift.end } : null,
      lines: lineIds.map((id) => {
        const doc = lines[id];
        const group = groupOf(id);
        const target = shift ? targetFor(ix, id, shift.shift.id, shift.start) : 0;
        const progress = shift ? shiftProgress(group, shift, ms) : null;
        return {
          id, name: doc.name, group, target,
          output: progress?.output ?? 0, hours: progress?.hours ?? [],
          forecast: shift ? forecast(group, shift, ms) : 0,
          // the share of the shift gone, for the expected output so far
          elapsed: shift ? (ms - +shift.start) / (+shift.end - +shift.start) : 0,
          states: Object.fromEntries((doc.workCenters ?? []).map((wc) => {
            const s = stateOf(id, wc, ms);
            return [wc, { state: s.state, reasonId: s.stop?.reasonId ?? null, reason: s.reason?.name ?? null, until: s.until, at: s.stop?.workCenterId ?? null }];
          })),
        };
      }),
    };
  }

  return {
    clock, k, groupOf, membersOf, taktOf, toPlanMs, toLineTime, workTime, skipOffShift, stateOf, stopsOf, stopsOfGroup,
    forecast, shiftProgress, runMs, unitsAt, snapshot,
    reasonOf: (id) => ix.reasons.get(id) ?? null,
  };
}

export { MIN_MS };
