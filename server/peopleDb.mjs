// The people in the database (the source of truth), in the spirit of Apriso's personnel model: employees (separate from
// login accounts), their organisation (departments, crews, shifts), their job-role assignments on lines and work
// centres with dates, their qualifications and inspection stamps with expiry dates, and what each work centre requires.
// Same data layer as the factory (server/db.mjs): rows are deactivated, not deleted; references block removing a row
// still in use; every change is written to audit_log. On first start the tables are filled from
// public/factory/people.json (sample data); `npm run export:factory` writes them back to it.
//
//   departments              id, name, description
//   shifts                   id, name, start_time, end_time, days (JSON)
//   job_roles                id, name, scope (work-center | line | site), description, sort_order   (read-only)
//   qualification_types      id, name, kind (skill | certification), validity_months, max_level, description
//   crews                    id, name, line_id → production_lines, shift_id → shifts, leader_id → employees
//   employees                id (employee number), first/last/display name, badge_id (unique), job_title,
//                            department_id, crew_id, supervisor_id → employees, status (active | on-leave | left),
//                            hire_date, account_id (the sign-in account, unique, optional)
//   employee_roles           employee_id, role_id, line_id (none: all lines), work_center_id, valid_from, valid_to
//   employee_qualifications  employee_id, qualification_id, level, granted_on, expires_on, granted_by, status
//   inspection_stamps        stamp_no, employee_id, line_id (none: all lines), issued_on, expires_on, status
//   work_center_requirements work_center_id → work_centers, qualification_id, min_level
//
// API: GET /api/people (the whole document, the same shape as people.json); for each table GET/POST/PUT/DELETE on
// /api/departments, /api/shifts, /api/job-roles (GET only), /api/qualification-types, /api/crews, /api/employees,
// /api/employee-roles, /api/employee-qualifications, /api/inspection-stamps, /api/work-center-requirements (filters:
// ?employee=, ?line=, ?work-center=, ?crew=, as the table has them).
import fs from 'node:fs';
import path from 'node:path';
import {
  database, dbProblem, onOpen, transaction, now, toJson, fromJson, snake, bad, addReference, apiMiddleware, formatDoc, writeIfChanged,
} from './db.mjs';
import { FACTORY_DIR } from './factoryDb.mjs';
import { isDate, addMonths, holdsOn, coversLine } from '../src/people/peopleModel.js';

export const PEOPLE_FILE = 'people.json';

// ---------------------------------------------------------------------------------------------------------------
// The tables: one spec each, used for the schema, the seed, the export, the API rows and the checks.
//   cols: the document keys in order (the column is the key in snake_case); json: JSON columns; int: integer ids
//   refs: column → [target table, what a reference is called] (checked active on write; registered for removal)

const TABLES = {
  departments: { table: 'departments', cols: ['id', 'name', 'description'], required: ['id', 'name'] },
  shifts: { table: 'shifts', cols: ['id', 'name', 'startTime', 'endTime', 'days'], json: ['days'], required: ['id', 'name', 'startTime', 'endTime', 'days'] },
  jobRoles: { table: 'job_roles', cols: ['id', 'name', 'scope', 'description', 'sortOrder'], required: ['id', 'name', 'scope'], readOnly: true, order: 'sort_order' },
  qualificationTypes: { table: 'qualification_types', cols: ['id', 'name', 'kind', 'validityMonths', 'maxLevel', 'description'], required: ['id', 'name', 'kind', 'maxLevel'] },
  crews: {
    table: 'crews', cols: ['id', 'name', 'lineId', 'shiftId', 'leaderId'], required: ['id', 'name', 'lineId', 'shiftId'],
    refs: { line_id: ['production_lines', 'crews'], shift_id: ['shifts', 'crews'], leader_id: ['employees', 'crews it leads'] },
    filters: { line: 'line_id' },
  },
  employees: {
    table: 'employees', cols: ['id', 'firstName', 'lastName', 'displayName', 'badgeId', 'jobTitle', 'departmentId', 'crewId', 'supervisorId', 'status', 'hireDate', 'accountId'],
    required: ['id', 'firstName', 'lastName', 'displayName', 'badgeId', 'departmentId', 'status', 'hireDate'], unique: ['badgeId', 'accountId'],
    refs: { department_id: ['departments', 'employees'], crew_id: ['crews', 'crew members'], supervisor_id: ['employees', 'employees they supervise'] },
    filters: { crew: 'crew_id', department: 'department_id' }, order: 'last_name, first_name',
  },
  employeeRoles: {
    table: 'employee_roles', int: true, cols: ['id', 'employeeId', 'roleId', 'lineId', 'workCenterId', 'validFrom', 'validTo'], required: ['employeeId', 'roleId', 'validFrom'],
    refs: { employee_id: ['employees', 'role assignments'], role_id: ['job_roles', 'role assignments'], line_id: ['production_lines', 'role assignments'], work_center_id: ['work_centers', 'role assignments'] },
    filters: { employee: 'employee_id', line: 'line_id', 'work-center': 'work_center_id' },
  },
  employeeQualifications: {
    table: 'employee_qualifications', int: true, cols: ['id', 'employeeId', 'qualificationId', 'level', 'grantedOn', 'expiresOn', 'grantedBy', 'status'],
    required: ['employeeId', 'qualificationId', 'level', 'grantedOn', 'status'],
    refs: { employee_id: ['employees', 'qualifications'], qualification_id: ['qualification_types', 'qualifications'], granted_by: ['employees', 'qualifications they granted'] },
    filters: { employee: 'employee_id' },
  },
  inspectionStamps: {
    table: 'inspection_stamps', key: 'stampNo', cols: ['stampNo', 'employeeId', 'lineId', 'issuedOn', 'expiresOn', 'status'], required: ['stampNo', 'employeeId', 'issuedOn', 'expiresOn', 'status'],
    refs: { employee_id: ['employees', 'inspection stamps'], line_id: ['production_lines', 'inspection stamps'] },
    filters: { employee: 'employee_id', line: 'line_id' },
  },
  workCenterRequirements: {
    table: 'work_center_requirements', int: true, cols: ['id', 'workCenterId', 'qualificationId', 'minLevel'], required: ['workCenterId', 'qualificationId', 'minLevel'],
    refs: { work_center_id: ['work_centers', 'qualification requirements'], qualification_id: ['qualification_types', 'work-centre requirements'] },
    filters: { 'work-center': 'work_center_id' },
  },
};
const ENUMS = {
  jobRoles: { scope: ['work-center', 'line', 'site'] },
  qualificationTypes: { kind: ['skill', 'certification'] },
  employees: { status: ['active', 'on-leave', 'left'] },
  employeeQualifications: { status: ['valid', 'suspended', 'revoked'] },
  inspectionStamps: { status: ['active', 'suspended', 'withdrawn'] },
};
const DATES = ['hireDate', 'validFrom', 'validTo', 'grantedOn', 'expiresOn', 'issuedOn'];
const INTS = ['sortOrder', 'validityMonths', 'maxLevel', 'level', 'minLevel'];

const keyOf = (t) => t.key ?? 'id';
for (const t of Object.values(TABLES)) for (const [column, [target, label]] of Object.entries(t.refs ?? {})) addReference({ table: t.table, column, target, label });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, days TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS job_roles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('work-center', 'line', 'site')), description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS qualification_types (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('skill', 'certification')), validity_months INTEGER,
  max_level INTEGER NOT NULL DEFAULT 4, description TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS crews (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, line_id TEXT NOT NULL REFERENCES production_lines (id), shift_id TEXT NOT NULL REFERENCES shifts (id),
  leader_id TEXT REFERENCES employees (id),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY, first_name TEXT NOT NULL, last_name TEXT NOT NULL, display_name TEXT NOT NULL, badge_id TEXT NOT NULL UNIQUE,
  job_title TEXT, department_id TEXT NOT NULL REFERENCES departments (id), crew_id TEXT REFERENCES crews (id),
  supervisor_id TEXT REFERENCES employees (id), status TEXT NOT NULL CHECK (status IN ('active', 'on-leave', 'left')),
  hire_date TEXT NOT NULL, account_id TEXT UNIQUE,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS employee_roles (
  id INTEGER PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees (id), role_id TEXT NOT NULL REFERENCES job_roles (id),
  line_id TEXT REFERENCES production_lines (id), work_center_id TEXT REFERENCES work_centers (id),
  valid_from TEXT NOT NULL, valid_to TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE INDEX IF NOT EXISTS employee_roles_employee ON employee_roles (employee_id, active);
CREATE INDEX IF NOT EXISTS employee_roles_wc ON employee_roles (work_center_id, active);
CREATE TABLE IF NOT EXISTS employee_qualifications (
  id INTEGER PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees (id), qualification_id TEXT NOT NULL REFERENCES qualification_types (id),
  level INTEGER NOT NULL, granted_on TEXT NOT NULL, expires_on TEXT, granted_by TEXT REFERENCES employees (id),
  status TEXT NOT NULL CHECK (status IN ('valid', 'suspended', 'revoked')),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE INDEX IF NOT EXISTS employee_qualifications_employee ON employee_qualifications (employee_id, active);
CREATE TABLE IF NOT EXISTS inspection_stamps (
  stamp_no TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees (id), line_id TEXT REFERENCES production_lines (id),
  issued_on TEXT NOT NULL, expires_on TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'withdrawn')),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS work_center_requirements (
  id INTEGER PRIMARY KEY, work_center_id TEXT NOT NULL REFERENCES work_centers (id), qualification_id TEXT NOT NULL REFERENCES qualification_types (id),
  min_level INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT
);`;

// ---------------------------------------------------------------------------------------------------------------
// Rows ↔ document entries

/** A row as a document entry: the spec's keys in order, every key present (null when empty). */
function entryOf(t, row) {
  return Object.fromEntries(t.cols.map((k) => {
    const v = row[snake(k)];
    return [k, t.json?.includes(k) ? (fromJson(v) ?? null) : (v ?? null)];
  }));
}
/** A row for the API: the entry, plus active and the dates. */
const outOf = (t) => (row) => ({ ...entryOf(t, row), active: Boolean(row.active), createdAt: row.created_at, updatedAt: row.updated_at, removedAt: row.removed_at });

function insert(d, t, entry, at = now()) {
  const cols = t.cols.filter((k) => !(t.int && k === 'id' && entry.id == null));
  d.prepare(`INSERT INTO ${t.table} (${cols.map(snake).join(', ')}, created_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, ?, ?)`)
    .run(...cols.map((k) => (t.json?.includes(k) ? toJson(entry[k]) : entry[k] ?? null)), at, at);
}

// ---------------------------------------------------------------------------------------------------------------
// Checks (on every create and change; the seed is checked by the same rules)

const rowOf = (d, table, id, key = 'id') => d.prepare(`SELECT * FROM ${table} WHERE ${key} = ?`).get(id);

function validate(d, name, e, selfKey = null) {
  const t = TABLES[name];
  for (const k of t.required) if (e[k] === undefined || e[k] === null || e[k] === '') bad(`${k} is needed`);
  for (const [k, values] of Object.entries(ENUMS[name] ?? {})) if (e[k] != null && !values.includes(e[k])) bad(`${k} is one of ${values.join(', ')}`);
  for (const k of DATES) if (t.cols.includes(k) && e[k] != null && !isDate(e[k])) bad(`${k} must be a date (YYYY-MM-DD)`);
  for (const k of INTS) if (t.cols.includes(k) && e[k] != null && !Number.isInteger(e[k])) bad(`${k} must be a whole number`);
  if (!t.int && typeof e[keyOf(t)] === 'string' && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(e[keyOf(t)])) bad(`${keyOf(t)}: letters, digits and . _ -`);
  // references: the row referred to exists and is active
  for (const [column, [target]] of Object.entries(t.refs ?? {})) {
    const k = t.cols.find((c) => snake(c) === column);
    if (e[k] == null) continue;
    const r = rowOf(d, target, e[k]);
    if (!r?.active) bad(`${k}: no ${target.replace(/_/g, ' ').replace(/s$/, '')} ${e[k]}`);
  }
  for (const k of t.unique ?? []) {
    if (e[k] == null) continue;
    const other = d.prepare(`SELECT ${snake(keyOf(t))} AS k FROM ${t.table} WHERE ${snake(k)} = ?`).get(e[k]);
    if (other && other.k !== selfKey) bad(`${k} ${e[k]} is already used (${other.k})`, 409);
  }
  RULES[name]?.(d, e, selfKey);
}

const scopeOf = (d, roleId) => rowOf(d, 'job_roles', roleId)?.scope;
const aRole = (id) => `${/^[aeiou]/.test(id) ? 'an' : 'a'} ${id}`;

const RULES = {
  shifts(d, e) {
    if (![e.startTime, e.endTime].every((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x))) bad('startTime and endTime are HH:MM');
    const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    if (!Array.isArray(e.days) || !e.days.length || !e.days.every((x) => DAYS.includes(x))) bad(`days is a list of ${DAYS.join(', ')}`);
  },
  qualificationTypes(d, e) {
    if (e.maxLevel < 1 || e.maxLevel > 9) bad('maxLevel is 1 to 9');
    if (e.validityMonths != null && e.validityMonths < 1) bad('validityMonths is at least 1');
  },
  crews(d, e) {
    if (e.leaderId && rowOf(d, 'employees', e.leaderId)?.status === 'left') bad(`${e.leaderId} has left`);
  },
  employees(d, e, selfKey) {
    if (e.supervisorId && e.supervisorId === (selfKey ?? e.id)) bad('an employee does not supervise themselves');
    if (e.accountId != null && !/^[A-Za-z0-9][A-Za-z0-9 ._@:-]{0,127}$/.test(e.accountId)) bad('bad accountId');
  },
  employeeRoles(d, e, selfKey) {
    const scope = scopeOf(d, e.roleId);
    if (rowOf(d, 'employees', e.employeeId)?.status === 'left') bad(`${e.employeeId} has left: no new assignments`);
    if (scope === 'work-center' && !e.lineId) bad(`${aRole(e.roleId)} is assigned to a line (and optionally a work centre)`);
    if (scope === 'line' && e.workCenterId) bad(`${aRole(e.roleId)} is assigned to a line or all lines, not to a work centre`);
    if (scope === 'site' && (e.lineId || e.workCenterId)) bad(`${aRole(e.roleId)} covers the whole site: no line or work centre`);
    if (e.workCenterId && rowOf(d, 'work_centers', e.workCenterId).line_id !== e.lineId) bad(`${e.workCenterId} is not on line ${e.lineId}`);
    if (e.validTo && e.validTo < e.validFrom) bad('validTo is before validFrom');
    const same = d.prepare(`SELECT id, valid_from, valid_to FROM employee_roles WHERE active = 1 AND employee_id = ? AND role_id = ?
      AND line_id IS ? AND work_center_id IS ? AND id IS NOT ?`).all(e.employeeId, e.roleId, e.lineId ?? null, e.workCenterId ?? null, selfKey);
    const overlaps = (o) => o.valid_from <= (e.validTo ?? '9999-12-31') && (o.valid_to ?? '9999-12-31') >= e.validFrom;
    const dup = same.find(overlaps);
    if (dup) bad(`${e.employeeId} already has this assignment for those dates (#${dup.id})`, 409);
  },
  employeeQualifications(d, e) {
    const type = rowOf(d, 'qualification_types', e.qualificationId);
    if (e.level < 1 || e.level > type.max_level) bad(`level is 1 to ${type.max_level} for ${type.name}`);
    if (e.expiresOn == null && type.validity_months) e.expiresOn = addMonths(e.grantedOn, type.validity_months);
    if (e.expiresOn && e.expiresOn <= e.grantedOn) bad('expiresOn is after grantedOn');
    if (e.grantedBy && e.grantedBy === e.employeeId) bad('a qualification is granted by someone else');
  },
  inspectionStamps(d, e) {
    if (e.expiresOn <= e.issuedOn) bad('expiresOn is after issuedOn');
    if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(e.stampNo)) bad('stampNo: capitals, digits and -');
    // a stamp is for an inspector of that line (an all-lines stamp: an all-lines inspector) on the day it is issued
    const roles = d.prepare("SELECT * FROM employee_roles WHERE active = 1 AND employee_id = ? AND role_id = 'inspector'").all(e.employeeId)
      .map((r) => ({ lineId: r.line_id, validFrom: r.valid_from, validTo: r.valid_to }));
    const ok = roles.some((r) => holdsOn(r, e.issuedOn) && (e.lineId ? coversLine(r, e.lineId) : !r.lineId));
    if (!ok) bad(`${e.employeeId} is not an inspector of ${e.lineId ?? 'all lines'} on ${e.issuedOn}`);
  },
  workCenterRequirements(d, e, selfKey) {
    const type = rowOf(d, 'qualification_types', e.qualificationId);
    if (e.minLevel < 1 || e.minLevel > type.max_level) bad(`minLevel is 1 to ${type.max_level} for ${type.name}`);
    const dup = d.prepare('SELECT id FROM work_center_requirements WHERE active = 1 AND work_center_id = ? AND qualification_id = ? AND id IS NOT ?')
      .get(e.workCenterId, e.qualificationId, selfKey);
    if (dup) bad(`${e.workCenterId} already requires ${e.qualificationId} (#${dup.id})`, 409);
  },
};

// ---------------------------------------------------------------------------------------------------------------
// First start: fill from people.json (after the factory, whose lines and work centres it refers to)

const ORDER = ['departments', 'shifts', 'jobRoles', 'qualificationTypes', 'crews', 'employees', 'employeeRoles', 'employeeQualifications', 'inspectionStamps', 'workCenterRequirements'];

function seed(d) {
  const file = path.join(FACTORY_DIR, PEOPLE_FILE);
  if (d.prepare('SELECT COUNT(*) AS n FROM employees').get().n > 0 || d.prepare('SELECT COUNT(*) AS n FROM job_roles').get().n > 0) return;
  if (!fs.existsSync(file)) return;
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  try {
    transaction(d, () => {
      const at = now();
      // crews and employees refer to each other (leader, crew): crews first without their leader
      for (const name of ORDER) {
        for (const e of doc[name] ?? []) {
          const entry = name === 'crews' ? { ...e, leaderId: null } : { ...e };
          validate(d, name, entry);
          insert(d, TABLES[name], entry, at);
        }
      }
      for (const c of doc.crews ?? []) if (c.leaderId) d.prepare('UPDATE crews SET leader_id = ? WHERE id = ?').run(c.leaderId, c.id);
    });
  } catch (e) {
    console.warn(`People: ${PEOPLE_FILE} was not loaded into the database (${e.message})`);
  }
}

onOpen((d) => { d.exec(SCHEMA); seed(d); });

// ---------------------------------------------------------------------------------------------------------------
// The document (GET /api/people, people.json)

/** The people as a document: the active rows of each table, in the order they were added, in the file's shape. */
export function peopleDoc(d) {
  const doc = { format: 1, _comment: 'Sample data: fictional employees. The database is the source of truth; npm run export:factory writes this file.' };
  for (const name of ORDER) {
    const t = TABLES[name];
    // in the order the rows were added (new rows at the end), as the factory keeps its layout order
    doc[name] = d.prepare(`SELECT * FROM ${t.table} WHERE active = 1 ORDER BY rowid`).all().map((r) => entryOf(t, r));
  }
  return doc;
}

/** Write people.json from the database into dir (default public/factory). → the files written */
export async function exportPeople(dir = FACTORY_DIR) {
  const d = await database();
  if (!d) throw new Error(dbProblem());
  return writeIfChanged(path.join(dir, PEOPLE_FILE), formatDoc(peopleDoc(d), ORDER)) ? [PEOPLE_FILE] : [];
}

// ---------------------------------------------------------------------------------------------------------------
// API

function resource(name) {
  const t = TABLES[name];
  const key = keyOf(t);
  const col = snake(key);
  const out = outOf(t);
  const pick = (body) => Object.fromEntries(t.cols.filter((k) => k in body).map((k) => [k, body[k]]));
  const r = { table: t.table, key: col, out, filters: t.filters, order: t.order ?? (t.int ? 'id' : col) };
  if (t.readOnly) return r;
  r.create = (d, body) => {
    const e = Object.fromEntries(t.cols.map((k) => [k, null]));
    Object.assign(e, pick(body));
    if (t.int) e.id = null; // the database numbers the row
    else if (rowOf(d, t.table, e[key], col)) bad(`${e[key]} already exists`, 409);
    validate(d, name, e);
    insert(d, t, e);
    const id = t.int ? d.prepare('SELECT last_insert_rowid() AS id').get().id : e[key];
    return out(rowOf(d, t.table, id, col));
  };
  r.update = (d, id, body) => {
    const row = rowOf(d, t.table, id, col);
    if (!row?.active) bad(`no ${name} ${id}`, 404);
    const before = entryOf(t, row);
    const e = { ...before, ...pick(body), [key]: before[key] }; // the key does not change
    validate(d, name, e, row[col]);
    const cols = t.cols.filter((k) => k !== key);
    d.prepare(`UPDATE ${t.table} SET ${cols.map((k) => `${snake(k)} = ?`).join(', ')}, updated_at = ? WHERE ${col} = ?`)
      .run(...cols.map((k) => (t.json?.includes(k) ? toJson(e[k]) : e[k] ?? null)), now(), row[col]);
    return out(rowOf(d, t.table, row[col], col));
  };
  r.remove = (d, id) => {
    const row = rowOf(d, t.table, id, col);
    if (!row?.active) bad(`no ${name} ${id}`, 404);
    const at = now();
    d.prepare(`UPDATE ${t.table} SET active = 0, removed_at = ?, updated_at = ? WHERE ${col} = ?`).run(at, at, row[col]);
    return out(rowOf(d, t.table, row[col], col));
  };
  return r;
}

const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const RESOURCES = Object.fromEntries(ORDER.map((name) => [kebab(name), resource(name)]));

/** Connect-style middleware for /api/people and the people tables. */
export const peopleDbMiddleware = (base = '/') => apiMiddleware(base, { docs: { people: peopleDoc }, resources: RESOURCES });
