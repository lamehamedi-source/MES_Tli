// Operations data in the database (the source of truth): what the shift screens need on top of the factory and the
// people. Targets per line and shift, planned stops and the reasons for stops, buffers between work centres, quality
// checks, stock, customer demand, energy per work centre and safety incidents, plus the plan settings (the plan clock
// that turns line time into shift time, and the history window). Sample data, like the rest of the app.
// Same data layer as the factory and the people (server/db.mjs, server/specTables.mjs): rows are deactivated, not
// deleted; references block removing a row still in use; every change is written to audit_log. On first start the
// tables are filled from public/factory/operations.json; `npm run export:factory` writes them back to it.
// The live figures (states, breakdowns, buffer levels, rejects, energy) and the 4-week history are not stored: they
// are generated from these tables, the simulation and a fixed seed (src/operations/opsModel.js).
//
//   plan_settings    key (clock | history), value (JSON)
//   line_targets     line_id → production_lines, shift_id → shifts, units per shift, valid_from, valid_to
//   stop_reasons     id, name, kind (planned | unplanned), per_week and mean_minutes (unplanned: per work centre)
//   planned_stops    line_id, work_center_id (none: the whole line), reason_id → stop_reasons, days, start_time, minutes
//   buffers          id, line_id, name, after_work_center_id, before_work_center_id, capacity, unit, target_level
//   quality_checks   work_center_id, name, reject_rate, rework_rate, rework_minutes
//   inventory_items  id, name, line_id, kind (raw | wip | finished), unit, per_unit, on_hand, min_days, max_days
//   demand           line_id, day_offset (0 = Monday of the plan week), quantity
//   energy_profiles  work_center_id (unique), running_kw, waiting_kw, stopped_kw
//   incidents        line_id (none: the site), day_offset (0 = Monday of the plan week, ≤ 0), kind, description
//
// API: GET /api/operations (the whole document, the same shape as operations.json); for each table GET/POST/PUT/DELETE
// on /api/plan-settings, /api/line-targets, /api/stop-reasons, /api/planned-stops, /api/buffers, /api/quality-checks,
// /api/inventory-items, /api/demand, /api/energy-profiles, /api/incidents (filters ?line=, ?work-center=).
import fs from 'node:fs';
import path from 'node:path';
import { database, dbProblem, onOpen, transaction, now, bad, apiMiddleware, formatDoc, writeIfChanged, addMigration, audit } from './db.mjs';
import { specTables } from './specTables.mjs';
import { FACTORY_DIR } from './factoryDb.mjs';
import './peopleDb.mjs'; // its tables (shifts) first: the targets refer to them

export const OPERATIONS_FILE = 'operations.json';

const line = (label) => ['production_lines', label];
const wc = (label) => ['work_centers', label];

const TABLES = {
  planSettings: { table: 'plan_settings', key: 'key', cols: ['key', 'value'], json: ['value'], required: ['key', 'value'] },
  lineTargets: {
    table: 'line_targets', int: true, cols: ['id', 'lineId', 'shiftId', 'units', 'validFrom', 'validTo'], required: ['lineId', 'shiftId', 'units', 'validFrom'],
    refs: { line_id: line('shift targets'), shift_id: ['shifts', 'line targets'] }, filters: { line: 'line_id' },
  },
  stopReasons: { table: 'stop_reasons', cols: ['id', 'name', 'kind', 'perWeek', 'meanMinutes', 'description'], required: ['id', 'name', 'kind'] },
  plannedStops: {
    table: 'planned_stops', int: true, cols: ['id', 'lineId', 'workCenterId', 'reasonId', 'days', 'startTime', 'minutes', 'note'], json: ['days'],
    required: ['lineId', 'reasonId', 'days', 'startTime', 'minutes'],
    refs: { line_id: line('planned stops'), work_center_id: wc('planned stops'), reason_id: ['stop_reasons', 'planned stops'] },
    filters: { line: 'line_id', 'work-center': 'work_center_id' },
  },
  buffers: {
    table: 'buffers', cols: ['id', 'lineId', 'name', 'afterWorkCenterId', 'beforeWorkCenterId', 'capacity', 'unit', 'targetLevel'],
    required: ['id', 'lineId', 'name', 'capacity', 'unit'],
    refs: { line_id: line('buffers'), after_work_center_id: wc('buffers after it'), before_work_center_id: wc('buffers before it') },
    filters: { line: 'line_id' },
  },
  qualityChecks: {
    table: 'quality_checks', int: true, cols: ['id', 'workCenterId', 'name', 'rejectRate', 'reworkRate', 'reworkMinutes'],
    required: ['workCenterId', 'name', 'rejectRate', 'reworkRate'], refs: { work_center_id: wc('quality checks') }, filters: { 'work-center': 'work_center_id' },
  },
  inventoryItems: {
    table: 'inventory_items', cols: ['id', 'name', 'lineId', 'kind', 'unit', 'perUnit', 'onHand', 'minDays', 'maxDays'],
    required: ['id', 'name', 'kind', 'unit'], refs: { line_id: line('stock items') }, filters: { line: 'line_id' },
  },
  demand: {
    table: 'demand', int: true, cols: ['id', 'lineId', 'dayOffset', 'quantity'], required: ['lineId', 'dayOffset', 'quantity'],
    refs: { line_id: line('demand') }, filters: { line: 'line_id' }, order: 'line_id, day_offset',
  },
  energyProfiles: {
    table: 'energy_profiles', int: true, cols: ['id', 'workCenterId', 'runningKw', 'waitingKw', 'stoppedKw'], required: ['workCenterId', 'runningKw', 'waitingKw', 'stoppedKw'],
    unique: ['workCenterId'], refs: { work_center_id: wc('energy profiles') }, filters: { 'work-center': 'work_center_id' },
  },
  incidents: {
    table: 'incidents', int: true, cols: ['id', 'lineId', 'dayOffset', 'kind', 'description'], required: ['dayOffset', 'kind'],
    refs: { line_id: line('incidents') }, filters: { line: 'line_id' },
  },
};
const ENUMS = {
  planSettings: { key: ['clock', 'history'] },
  stopReasons: { kind: ['planned', 'unplanned'] },
  inventoryItems: { kind: ['raw', 'wip', 'finished'] },
  incidents: { kind: ['near-miss', 'first-aid', 'lost-time'] },
};
const DATES = ['validFrom', 'validTo'];
const INTS = ['units', 'meanMinutes', 'minutes', 'capacity', 'targetLevel', 'reworkMinutes', 'dayOffset', 'quantity'];
const NUMBERS = ['perWeek', 'rejectRate', 'reworkRate', 'perUnit', 'onHand', 'minDays', 'maxDays', 'runningKw', 'waitingKw', 'stoppedKw'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS plan_settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS line_targets (
  id INTEGER PRIMARY KEY, line_id TEXT NOT NULL REFERENCES production_lines (id), shift_id TEXT NOT NULL REFERENCES shifts (id),
  units INTEGER NOT NULL, valid_from TEXT NOT NULL, valid_to TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS stop_reasons (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('planned', 'unplanned')),
  per_week REAL, mean_minutes INTEGER, description TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS planned_stops (
  id INTEGER PRIMARY KEY, line_id TEXT NOT NULL REFERENCES production_lines (id), work_center_id TEXT REFERENCES work_centers (id),
  reason_id TEXT NOT NULL REFERENCES stop_reasons (id), days TEXT NOT NULL, start_time TEXT NOT NULL, minutes INTEGER NOT NULL, note TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS buffers (
  id TEXT PRIMARY KEY, line_id TEXT NOT NULL REFERENCES production_lines (id), name TEXT NOT NULL,
  after_work_center_id TEXT REFERENCES work_centers (id), before_work_center_id TEXT REFERENCES work_centers (id),
  capacity INTEGER NOT NULL, unit TEXT NOT NULL, target_level INTEGER,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS quality_checks (
  id INTEGER PRIMARY KEY, work_center_id TEXT NOT NULL REFERENCES work_centers (id), name TEXT NOT NULL,
  reject_rate REAL NOT NULL, rework_rate REAL NOT NULL, rework_minutes INTEGER,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, line_id TEXT REFERENCES production_lines (id),
  kind TEXT NOT NULL CHECK (kind IN ('raw', 'wip', 'finished')), unit TEXT NOT NULL,
  per_unit REAL, on_hand REAL, min_days REAL, max_days REAL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS demand (
  id INTEGER PRIMARY KEY, line_id TEXT NOT NULL REFERENCES production_lines (id), day_offset INTEGER NOT NULL, quantity INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS energy_profiles (
  id INTEGER PRIMARY KEY, work_center_id TEXT NOT NULL REFERENCES work_centers (id),
  running_kw REAL NOT NULL, waiting_kw REAL NOT NULL, stopped_kw REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY, line_id TEXT REFERENCES production_lines (id), day_offset INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('near-miss', 'first-aid', 'lost-time')), description TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);`;

// ---------------------------------------------------------------------------------------------------------------
// Checks (on every create and change; the seed is checked by the same rules)

const rowAt = (d, table, id) => d.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
const between = (k, v, lo, hi) => { if (v != null && (v < lo || v > hi)) bad(`${k} is ${lo} to ${hi}`); };
const atLeast = (k, v, lo) => { if (v != null && v < lo) bad(`${k} is at least ${lo}`); };
const onLine = (d, wcId, lineId) => { if (wcId && lineId && rowAt(d, 'work_centers', wcId)?.line_id !== lineId) bad(`${wcId} is not on line ${lineId}`); };

const RULES = {
  planSettings(d, e) {
    const v = e.value;
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad('value is an object');
    if (e.key === 'clock') {
      if (!(v.secondsPerLineSecond > 0)) bad('clock.secondsPerLineSecond is a positive number');
      if (!/^(mon|tue|wed|thu|fri|sat|sun) ([01]\d|2[0-3]):[0-5]\d$/.test(v.start ?? '')) bad('clock.start is a weekday and time, e.g. "mon 06:00"');
    }
    if (e.key === 'history') {
      if (!Number.isInteger(v.days) || v.days < 1 || v.days > 120) bad('history.days is 1 to 120');
      if (typeof v.seed !== 'string' || !v.seed) bad('history.seed is a text');
    }
  },
  lineTargets(d, e, selfKey) {
    atLeast('units', e.units, 0);
    if (e.validTo && e.validTo < e.validFrom) bad('validTo is before validFrom');
    const same = d.prepare('SELECT id, valid_from, valid_to FROM line_targets WHERE active = 1 AND line_id = ? AND shift_id = ? AND id IS NOT ?')
      .all(e.lineId, e.shiftId, selfKey);
    const dup = same.find((o) => o.valid_from <= (e.validTo ?? '9999-12-31') && (o.valid_to ?? '9999-12-31') >= e.validFrom);
    if (dup) bad(`${e.lineId} already has a target for shift ${e.shiftId} on those dates (#${dup.id})`, 409);
  },
  stopReasons(d, e) {
    if (e.kind === 'unplanned' && (e.perWeek == null || e.meanMinutes == null)) bad('an unplanned reason has perWeek and meanMinutes');
    atLeast('perWeek', e.perWeek, 0);
    between('meanMinutes', e.meanMinutes, 1, 1440);
  },
  plannedStops(d, e) {
    if (rowAt(d, 'stop_reasons', e.reasonId)?.kind !== 'planned') bad(`${e.reasonId} is not a planned stop reason`);
    if (!Array.isArray(e.days) || !e.days.length || !e.days.every((x) => DAYS.includes(x))) bad(`days is a list of ${DAYS.join(', ')}`);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(e.startTime)) bad('startTime is HH:MM');
    between('minutes', e.minutes, 1, 1440);
    onLine(d, e.workCenterId, e.lineId);
  },
  buffers(d, e) {
    atLeast('capacity', e.capacity, 1);
    between('targetLevel', e.targetLevel, 0, e.capacity);
    if (!e.afterWorkCenterId && !e.beforeWorkCenterId) bad('a buffer is after or before a work centre');
  },
  qualityChecks(d, e) {
    between('rejectRate', e.rejectRate, 0, 1);
    between('reworkRate', e.reworkRate, 0, 1);
    if (e.rejectRate + e.reworkRate > 1) bad('rejectRate + reworkRate is at most 1');
    atLeast('reworkMinutes', e.reworkMinutes, 0);
  },
  inventoryItems(d, e) {
    for (const k of ['perUnit', 'onHand', 'minDays', 'maxDays']) atLeast(k, e[k], 0);
    if (e.minDays != null && e.maxDays != null && e.minDays > e.maxDays) bad('minDays is at most maxDays');
  },
  demand(d, e, selfKey) {
    atLeast('quantity', e.quantity, 0);
    const dup = d.prepare('SELECT id FROM demand WHERE active = 1 AND line_id = ? AND day_offset = ? AND id IS NOT ?').get(e.lineId, e.dayOffset, selfKey);
    if (dup) bad(`${e.lineId} already has demand on day ${e.dayOffset} (#${dup.id})`, 409);
  },
  energyProfiles(d, e) {
    for (const k of ['runningKw', 'waitingKw', 'stoppedKw']) atLeast(k, e[k], 0);
  },
  incidents(d, e) {
    if (e.dayOffset > 0) bad('dayOffset is 0 or less (incidents are in the past)');
  },
};

const { insert, validate, docOf, resources, syncFromDoc } = specTables({ tables: TABLES, enums: ENUMS, dates: DATES, ints: INTS, numbers: NUMBERS, rules: RULES });

// ---------------------------------------------------------------------------------------------------------------
// First start: fill from operations.json (after the factory and the people, which it refers to)

const ORDER = ['planSettings', 'lineTargets', 'stopReasons', 'plannedStops', 'buffers', 'qualityChecks', 'inventoryItems', 'demand', 'energyProfiles', 'incidents'];

function seed(d) {
  const file = path.join(FACTORY_DIR, OPERATIONS_FILE);
  if (ORDER.some((name) => d.prepare(`SELECT COUNT(*) AS n FROM ${TABLES[name].table}`).get().n > 0)) return;
  if (!fs.existsSync(file)) return;
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  try {
    transaction(d, () => {
      const at = now();
      for (const name of ORDER) {
        for (const e of doc[name] ?? []) {
          const entry = { ...e };
          validate(d, name, entry);
          insert(d, TABLES[name], entry, at);
        }
      }
    });
  } catch (e) {
    console.warn(`Operations: ${OPERATIONS_FILE} was not loaded into the database (${e.message})`);
  }
}

onOpen((d) => { d.exec(SCHEMA); seed(d); });

// ---------------------------------------------------------------------------------------------------------------
// Migration: targets and briefings of the weekend shifts (people migration 2026-12-12-weekend-shifts). The weekend
// crews are smaller: a 12-hour weekend shift has a lower hourly target than a weekday shift.

const WEEKEND_TARGETS = { 'leap1a-engine': { WD: 5, WN: 5 }, 'leap1a-nacelle': { WD: 5, WN: 5 }, 'leap1b-engine': { WD: 4, WN: 4 } };

addMigration('2026-12-12-weekend-targets', (d) => {
  if (!d.prepare("SELECT 1 FROM shifts WHERE id = 'WD' AND active = 1").get()) return 'skipped: no weekend shifts';
  if (d.prepare("SELECT 1 FROM line_targets WHERE shift_id IN ('WD', 'WN')").get()) return 'already in the data';
  const at = now();
  const add = (name, entry) => {
    validate(d, name, entry);
    insert(d, TABLES[name], entry, at);
    const id = d.prepare('SELECT last_insert_rowid() AS id').get().id;
    audit(d, { actor: 'migration', table: TABLES[name].table, rowId: id, action: 'create', after: entry });
  };
  let n = 0;
  for (const [lineId, targets] of Object.entries(WEEKEND_TARGETS)) {
    if (!d.prepare('SELECT 1 FROM production_lines WHERE id = ? AND active = 1').get(lineId)) continue;
    for (const [shiftId, units] of Object.entries(targets)) add('lineTargets', { lineId, shiftId, units, validFrom: '2026-01-01', validTo: null });
    for (const [startTime, note] of [['06:00', 'Weekend day shift'], ['18:00', 'Weekend night shift']]) {
      add('plannedStops', { lineId, workCenterId: null, reasonId: 'briefing', days: ['sat', 'sun'], startTime, minutes: 15, note });
    }
    n++;
  }
  return `weekend targets and briefings on ${n} lines`;
});

// Migration: 24/7 lines (people migration 2026-12-12-shifts-24-7). The weekday targets apply every day: the weekend
// targets and weekend briefings are deactivated, the shift-start briefings run every day, and Saturday and Sunday get
// demand like weekdays.
const DAYS_7 = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const WEEKEND_DEMAND = { 'leap1a-engine': { 5: 10, 6: 11, 12: 11, 13: 10 }, 'leap1b-engine': { 5: 7, 6: 8, 12: 8, 13: 7 } };
addMigration('2026-12-12-shifts-24-7-operations', (d) => {
  const at = now();
  const notes = [];
  const remove = (table, row) => {
    d.prepare(`UPDATE ${table} SET active = 0, removed_at = ?, updated_at = ? WHERE id = ?`).run(at, at, row.id);
    audit(d, { actor: 'migration', table, rowId: row.id, action: 'remove', before: row, after: null });
  };
  const targets = d.prepare("SELECT * FROM line_targets WHERE active = 1 AND shift_id IN ('WD', 'WN')").all();
  for (const r of targets) remove('line_targets', r);
  if (targets.length) notes.push(`${targets.length} weekend targets off`);
  const briefings = d.prepare("SELECT * FROM planned_stops WHERE active = 1 AND reason_id = 'briefing'").all();
  let off = 0;
  let widened = 0;
  for (const r of briefings) {
    const days = JSON.parse(r.days);
    if (days.length === 2 && days.includes('sat') && days.includes('sun')) { remove('planned_stops', r); off++; continue; }
    if (DAYS_7.every((x) => days.includes(x))) continue;
    d.prepare('UPDATE planned_stops SET days = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(DAYS_7), at, r.id);
    audit(d, { actor: 'migration', table: 'planned_stops', rowId: r.id, action: 'update', before: { days }, after: { days: DAYS_7 } });
    widened++;
  }
  if (off || widened) notes.push(`${off} weekend briefings off, ${widened} briefings every day`);
  let added = 0;
  for (const [lineId, days] of Object.entries(WEEKEND_DEMAND)) {
    if (!d.prepare('SELECT 1 FROM production_lines WHERE id = ? AND active = 1').get(lineId)) continue;
    for (const [dayOffset, quantity] of Object.entries(days)) {
      if (d.prepare('SELECT 1 FROM demand WHERE active = 1 AND line_id = ? AND day_offset = ?').get(lineId, Number(dayOffset))) continue;
      const entry = { lineId, dayOffset: Number(dayOffset), quantity };
      validate(d, 'demand', entry);
      insert(d, TABLES.demand, entry, at);
      audit(d, { actor: 'migration', table: 'demand', rowId: d.prepare('SELECT last_insert_rowid() AS id').get().id, action: 'create', after: entry });
      added++;
    }
  }
  if (added) notes.push(`${added} weekend demand rows`);
  return notes.length ? notes.join('; ') : 'already in the data';
});

// Migration: the e-bike factory replaced the LEAP lines (server/factoryDb.mjs, 2026-12-23-ebike-factory): the plan
// settings, targets, stop reasons, planned stops, buffers, quality checks, stock, demand, energy and incidents follow
// operations.json.
addMigration('2026-12-23-ebike-operations', (d) => {
  if (!d.prepare("SELECT 1 FROM production_lines WHERE id = 'ebike-assembly' AND active = 1").get()) return 'skipped: no e-bike assembly line';
  if (d.prepare("SELECT 1 FROM line_targets WHERE line_id = 'ebike-assembly'").get()) return 'already in the data';
  const file = path.join(FACTORY_DIR, OPERATIONS_FILE);
  if (!fs.existsSync(file)) return `skipped: no ${OPERATIONS_FILE}`;
  const counts = syncFromDoc(d, ORDER, JSON.parse(fs.readFileSync(file, 'utf8')));
  return Object.entries(counts).map(([k, c]) => `${k} +${c.added} ~${c.updated} -${c.removed}`).join(', ');
});

// ---------------------------------------------------------------------------------------------------------------
// The document (GET /api/operations, operations.json)

/** The operations as a document: the active rows of each table, in the order they were added, in the file's shape. */
export function operationsDoc(d) {
  return docOf(d, ORDER, {
    format: 1,
    _comment: 'Sample data for the shift screens: targets, planned stops, stop reasons, buffers, quality checks, stock, demand, energy and incidents. Day offsets count from Monday of the plan week. The database is the source of truth; npm run export:factory writes this file.',
  });
}

/** Write operations.json from the database into dir (default public/factory). → the files written */
export async function exportOperations(dir = FACTORY_DIR) {
  const d = await database();
  if (!d) throw new Error(dbProblem());
  return writeIfChanged(path.join(dir, OPERATIONS_FILE), formatDoc(operationsDoc(d), ORDER)) ? [OPERATIONS_FILE] : [];
}

// ---------------------------------------------------------------------------------------------------------------
// API

/** Connect-style middleware for /api/operations and the operations tables. */
export const operationsDbMiddleware = (base = '/') => apiMiddleware(base, { docs: { operations: operationsDoc }, resources: resources(ORDER) });
