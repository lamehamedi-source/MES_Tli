// The operations model: turns the operations data (operations.json / GET /api/operations, sample data) into the
// figures the shift screens show. Pure functions, no browser or server code, so the app and tests share them.
//
// - Plan clock: line time (seconds of the simulation) → plan time (a date in the plan week). Plan time starts at the
//   clock's start (e.g. "mon 06:00") of the week the app was opened, and runs secondsPerLineSecond faster.
// - Shifts (from the people data) and the target of a line for a shift.
// - Stops: the planned stops (weekly rules) and unplanned stops generated from a fixed seed (per line, work centre and
//   week, from each unplanned reason's rate), so every load shows the same week.
// - The state of a work centre at a plan time: running, planned stop, unplanned stop, or off shift.
// - Energy per state, quality outcomes per unit, days of stock cover, days without an incident.
// - The daily history of the weeks before the plan week (output, OEE, rework, rejects, stops, energy), generated
//   from the same rules and seed. Illustrative figures, not a real line's.

const DAY_MS = 86400000;
const MIN_MS = 60000;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// ---------------------------------------------------------------------------------------------------------------
// Seeded random numbers: the same seed text always gives the same sequence

function hashText(text) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}
/** A random-number function (0 ≤ x < 1) from a seed text (mulberry32). */
export function seeded(text) {
  let a = hashText(String(text));
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** How many events in a period with this mean (Poisson). */
function poisson(mean, rnd) {
  const limit = Math.exp(-mean);
  let k = 0;
  let p = rnd();
  while (p > limit) { k++; p *= rnd(); }
  return k;
}

// ---------------------------------------------------------------------------------------------------------------
// The document, indexed

const setting = (ops, key) => ops.planSettings?.find((s) => s.key === key)?.value ?? null;

/** Index the operations document (and the shifts from the people document) for the functions below. */
export function indexOperations(ops, shifts = []) {
  return {
    doc: ops,
    shifts,
    clock: setting(ops, 'clock') ?? { start: 'mon 06:00', secondsPerLineSecond: 400 },
    history: setting(ops, 'history') ?? { days: 28, seed: 'sample' },
    reasons: new Map((ops.stopReasons ?? []).map((r) => [r.id, r])),
    energy: new Map((ops.energyProfiles ?? []).map((e) => [e.workCenterId, e])),
    quality: new Map((ops.qualityChecks ?? []).map((q) => [q.workCenterId, q])),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Plan clock

const hm = (text) => { const [h, m] = text.split(':').map(Number); return h * 60 + m; };
/** Midnight (local time) of a date's day. */
const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
const atMinutes = (day, minutes) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
export const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Monday 00:00 (local time) of the week holding this date. */
export function mondayOf(date) {
  const d = dayStart(date);
  return addDays(d, -((d.getDay() + 6) % 7));
}

/**
 * The plan clock of the week holding `today` (the day the app was opened).
 * → { start (Date), weekStart (Monday 00:00), toPlan(lineTime) → Date, toLine(date) → line time, takt(lineTaktSeconds) → minutes }
 */
export function planClock(ix, today = new Date()) {
  const [day, time] = ix.clock.start.split(' ');
  const weekStart = mondayOf(today);
  const start = atMinutes(addDays(weekStart, (WEEKDAYS.indexOf(day) + 6) % 7), hm(time));
  const k = ix.clock.secondsPerLineSecond;
  return {
    start, weekStart,
    toPlan: (lineTime) => new Date(start.getTime() + lineTime * k * 1000),
    toLine: (date) => (date.getTime() - start.getTime()) / 1000 / k,
    taktMinutes: (lineTaktSeconds) => (lineTaktSeconds * k) / 60,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Shifts and targets

/** The shifts that start on a day: [{ shift, start, end }] (a night shift ends the next morning). */
export function shiftsOn(ix, day) {
  const d = dayStart(day);
  const weekday = WEEKDAYS[d.getDay()];
  return ix.shifts.filter((s) => s.days.includes(weekday)).map((s) => {
    const start = atMinutes(d, hm(s.startTime));
    let end = atMinutes(d, hm(s.endTime));
    if (end <= start) end = addDays(end, 1);
    return { shift: s, start, end };
  });
}

/** The shift running at a time, or null (none). */
export function shiftAt(ix, date) {
  for (const day of [addDays(dayStart(date), -1), dayStart(date)]) {
    const hit = shiftsOn(ix, day).find((w) => date >= w.start && date < w.end);
    if (hit) return hit;
  }
  return null;
}

/** The target (units) of a line for a shift on a day. */
export function targetFor(ix, lineId, shiftId, day) {
  const iso = isoDay(day);
  const t = ix.doc.lineTargets?.find((x) => x.lineId === lineId && x.shiftId === shiftId && x.validFrom <= iso && (!x.validTo || x.validTo >= iso));
  return t?.units ?? 0;
}

/** The target of a line for a whole day (every shift that starts that day). */
export const dayTarget = (ix, lineId, day) => shiftsOn(ix, day).reduce((n, w) => n + targetFor(ix, lineId, w.shift.id, day), 0);

// ---------------------------------------------------------------------------------------------------------------
// Stops

/** The planned stops of a line in a period: [{ lineId, workCenterId (null: the whole line), reasonId, start, end, planned }] */
export function plannedStops(ix, lineId, from, to) {
  const out = [];
  for (let day = dayStart(addDays(from, -1)); day < to; day = addDays(day, 1)) {
    const weekday = WEEKDAYS[day.getDay()];
    for (const p of ix.doc.plannedStops ?? []) {
      if (p.lineId !== lineId || !p.days.includes(weekday)) continue;
      const start = atMinutes(day, hm(p.startTime));
      const end = new Date(start.getTime() + p.minutes * MIN_MS);
      if (end > from && start < to) out.push({ lineId, workCenterId: p.workCenterId, reasonId: p.reasonId, start, end, planned: true, note: p.note });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The unplanned stops of a line in one week (Monday 00:00 `weekStart`), generated from the seed: for each work
 * centre and unplanned reason, a Poisson number of events (the reason's rate per week), each at a random time within
 * a shift and with a random length around the reason's mean. Always the same for the same week.
 */
export function unplannedStopsOfWeek(ix, lineId, workCenterIds, weekStart) {
  const rnd = seeded(`${ix.history.seed}/${lineId}/${isoDay(weekStart)}`);
  const windows = [];
  for (let i = 0; i < 7; i++) windows.push(...shiftsOn(ix, addDays(weekStart, i)));
  const total = windows.reduce((n, w) => n + (w.end - w.start), 0);
  const out = [];
  if (!total) return out;
  for (const wc of workCenterIds) {
    for (const r of ix.reasons.values()) {
      if (r.kind !== 'unplanned') continue;
      const n = poisson(r.perWeek, rnd);
      for (let i = 0; i < n; i++) {
        let at = rnd() * total; // a moment of shift time in the week
        const w = windows.find((x) => (at -= x.end - x.start) < 0) ?? windows.at(-1);
        const start = new Date(w.end.getTime() + at);
        const minutes = Math.max(5, Math.min(r.meanMinutes * 4, Math.round(-Math.log(1 - rnd()) * r.meanMinutes)));
        out.push({ lineId, workCenterId: wc, reasonId: r.id, start, end: new Date(start.getTime() + minutes * MIN_MS), planned: false });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Planned and unplanned stops of a line in a period. */
export function stopsBetween(ix, lineId, workCenterIds, from, to) {
  const out = plannedStops(ix, lineId, from, to);
  for (let w = mondayOf(from); w < to; w = addDays(w, 7)) {
    out.push(...unplannedStopsOfWeek(ix, lineId, workCenterIds, w).filter((s) => s.end > from && s.start < to));
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The state of a work centre at a plan time: { state: 'running' | 'planned-stop' | 'unplanned-stop' | 'off-shift',
 * stop (the stop, if any), reason (its stop reason) }. A whole-line stop stops every work centre.
 */
export function stateAt(ix, lineId, workCenterId, workCenterIds, date) {
  if (!shiftAt(ix, date)) return { state: 'off-shift', stop: null, reason: null };
  const near = stopsBetween(ix, lineId, workCenterIds, new Date(date.getTime() - DAY_MS), new Date(date.getTime() + 1));
  const stop = near.find((s) => (s.workCenterId === workCenterId || s.workCenterId == null) && s.start <= date && s.end > date);
  if (!stop) return { state: 'running', stop: null, reason: null };
  return { state: stop.planned ? 'planned-stop' : 'unplanned-stop', stop, reason: ix.reasons.get(stop.reasonId) ?? null };
}

// ---------------------------------------------------------------------------------------------------------------
// Energy, quality, stock, safety

/** The power (kW) of a work centre in a state ('waiting' too); 0 when it has no profile. */
export function powerKw(ix, workCenterId, state) {
  const e = ix.energy.get(workCenterId);
  if (!e) return 0;
  if (state === 'running') return e.runningKw;
  if (state === 'waiting') return e.waitingKw;
  return e.stoppedKw;
}

/** The outcome of a work centre's quality check for one unit (seeded by its serial): 'pass' | 'rework' | 'reject' | null (no check). */
export function qualityOutcome(ix, workCenterId, serial) {
  const q = ix.quality.get(workCenterId);
  if (!q) return null;
  const x = seeded(`${ix.history.seed}/q/${workCenterId}/${serial}`)();
  return x < q.rejectRate ? 'reject' : x < q.rejectRate + q.reworkRate ? 'rework' : 'pass';
}

/** Days of cover of a stock item at a daily use (units of the line per day). null when it is not consumed. */
export function daysOfCover(item, unitsPerDay) {
  if (item.onHand == null || !item.perUnit || !unitsPerDay) return null;
  return item.onHand / (item.perUnit * unitsPerDay);
}

/** Days since the last incident of these kinds (lineId: that line's and the site's), counted from a plan day. */
export function daysWithout(ix, kinds, lineId, clock, date) {
  const today = Math.floor((dayStart(date) - clock.weekStart) / DAY_MS);
  const hits = (ix.doc.incidents ?? []).filter((i) => kinds.includes(i.kind) && (!lineId || !i.lineId || i.lineId === lineId));
  if (!hits.length) return null;
  return today - Math.max(...hits.map((i) => i.dayOffset));
}

/** The customer demand of a line per day: [{ date, quantity }] for the plan week and the next. */
export const demandOf = (ix, lineId, clock) => (ix.doc.demand ?? []).filter((x) => x.lineId === lineId)
  .map((x) => ({ date: addDays(clock.weekStart, x.dayOffset), quantity: x.quantity }));

// ---------------------------------------------------------------------------------------------------------------
// History

/** Merge intervals [start, end] (ms) and return their total length. */
function unionMs(intervals) {
  const s = intervals.slice().sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur = null;
  for (const [a, b] of s) {
    if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b);
  }
  return total + (cur ? cur[1] - cur[0] : 0);
}

/**
 * The daily figures of a line for the `days` days before the plan week (oldest first), generated from the targets,
 * the stops and the seed: [{ date, target, output, good, rework, rejects, plannedStopMin, unplannedStopMin,
 * availability, performance, quality, oee, energyKwh, energyPerUnit, byReason (line minutes per stop reason) }]. A day without a shift has target 0 and no
 * OEE. The line runs as long as its slowest work centre: a stop anywhere stops the line (a pulse line).
 */
export function lineHistory(ix, lineId, workCenterIds, clock, days = ix.history.days) {
  const out = [];
  for (let i = days; i >= 1; i--) {
    const day = addDays(clock.weekStart, -i);
    const rnd = seeded(`${ix.history.seed}/day/${lineId}/${isoDay(day)}`);
    const windows = shiftsOn(ix, day);
    const target = windows.reduce((n, w) => n + targetFor(ix, lineId, w.shift.id, day), 0);
    const shiftMs = windows.reduce((n, w) => n + (w.end - w.start), 0);
    const stops = windows.length ? stopsBetween(ix, lineId, workCenterIds, windows[0].start, windows.at(-1).end) : [];
    const inShifts = (list) => list.flatMap((s) => windows.map((w) => [Math.max(s.start, w.start), Math.min(s.end, w.end)]).filter(([a, b]) => b > a));
    const plannedMs = unionMs(inShifts(stops.filter((s) => s.planned)).map(([a, b]) => [+a, +b]));
    const unplannedMs = Math.max(0, unionMs(inShifts(stops).map(([a, b]) => [+a, +b])) - plannedMs);
    const runMs = Math.max(0, shiftMs - plannedMs - unplannedMs);
    // line minutes lost per stop reason (each reason's stops merged, within the shifts)
    const byReason = {};
    for (const id of new Set(stops.map((x) => x.reasonId))) {
      byReason[id] = Math.round(unionMs(inShifts(stops.filter((x) => x.reasonId === id)).map(([a, b]) => [+a, +b])) / MIN_MS);
    }
    const availability = shiftMs - plannedMs > 0 ? runMs / (shiftMs - plannedMs) : null;
    const performance = target ? 0.9 + rnd() * 0.1 : null;
    const made = target ? Math.round(target * availability * performance) : 0;
    let rework = 0;
    let rejects = 0;
    for (const wc of workCenterIds) {
      const q = ix.quality.get(wc);
      if (!q) continue;
      for (let u = 0; u < made; u++) { const x = rnd(); if (x < q.rejectRate) rejects++; else if (x < q.rejectRate + q.reworkRate) rework++; }
    }
    rejects = Math.min(rejects, made);
    const good = made - rejects;
    const quality = made ? good / made : null;
    const energyKwh = workCenterIds.reduce((n, wc) => {
      const run = runMs / 3600000;
      const stopped = (plannedMs + unplannedMs) / 3600000;
      const idle = (DAY_MS - shiftMs) / 3600000;
      return n + powerKw(ix, wc, 'running') * run * (0.8 + rnd() * 0.2) + powerKw(ix, wc, 'waiting') * run * 0.1 + powerKw(ix, wc, 'stopped') * (stopped + idle);
    }, 0);
    out.push({
      date: isoDay(day), target, output: made, good, rework, rejects,
      plannedStopMin: Math.round(plannedMs / MIN_MS), unplannedStopMin: Math.round(unplannedMs / MIN_MS), byReason,
      availability, performance, quality,
      oee: availability != null && performance != null && quality != null ? availability * performance * quality : null,
      energyKwh: Math.round(energyKwh), energyPerUnit: good ? Math.round(energyKwh / good) : null,
    });
  }
  return out;
}

