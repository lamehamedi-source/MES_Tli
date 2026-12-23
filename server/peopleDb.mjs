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
import { database, dbProblem, onOpen, transaction, now, bad, apiMiddleware, formatDoc, writeIfChanged, addMigration, audit, toJson, fromJson } from './db.mjs';
import { specTables } from './specTables.mjs';
import { FACTORY_DIR } from './factoryDb.mjs';
import { addMonths, holdsOn, coversLine } from '../src/people/peopleModel.js';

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
// Checks (on every create and change; the seed is checked by the same rules)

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

const { insert, rowOf, validate, docOf, resources, syncFromDoc } = specTables({ tables: TABLES, enums: ENUMS, dates: DATES, ints: INTS, rules: RULES });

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
// Migration: weekend shifts (sample data). The night shift also works Friday night; two 12-hour weekend shifts
// (Saturday and Sunday, 06:00–18:00 and 18:00–06:00) with a weekend crew per line: a supervisor, an inspector and
// three operators who each cover a few work centres, qualified for what those work centres require.

const WEEKEND_SHIFTS = [
  { id: 'WD', name: 'Weekend day shift', startTime: '06:00', endTime: '18:00', days: ['sat', 'sun'] },
  { id: 'WN', name: 'Weekend night shift', startTime: '18:00', endTime: '06:00', days: ['sat', 'sun'] },
];
// per line: the crew prefix, the crew A to take the manager and department from, the operators' work centres
const WEEKEND_LINES = [
  { lineId: 'leap1a-engine', prefix: '1a', label: 'LEAP-1A', crewA: '1a-a', stamp: '1A', ops: [['station-1', 'station-2', 'station-3'], ['station-4', 'station-5'], ['station-6', 'station-7']] },
  { lineId: 'leap1a-nacelle', prefix: 'nac', label: 'Nacelle', crewA: 'nac-a', stamp: 'NAC', ops: [['nacelle-0'], ['nacelle-1', 'nacelle-2'], ['nacelle-3', 'nacelle-4']] },
  { lineId: 'leap1b-engine', prefix: '1b', label: 'LEAP-1B', crewA: '1b-a', stamp: '1B', ops: [['b-station-1', 'b-station-2', 'b-station-3'], ['b-station-4', 'b-station-5'], ['b-station-6', 'b-station-7']] },
];
// fictional people, 5 per crew (supervisor, inspector, 3 operators)
const WEEKEND_NAMES = [
  ['Inès', 'Barthe'], ['Rafael', 'Moreau'], ['Aylin', 'Kaya'], ['Bastien', 'Royer'], ['Clémence', 'Vidal'],
  ['Jonas', 'Weber'], ['Nadia', 'Benali'], ['Quentin', 'Lemaire'], ['Sofia', 'Marchetti'], ['Théo', 'Perrin'],
  ['Maëlle', 'Guérin'], ['Karim', 'Saidi'], ['Elena', 'Popescu'], ['Loïc', 'Fabre'], ['Agathe', 'Renaud'],
  ['Matteo', 'Ricci'], ['Yasmine', 'Cherif'], ['Arthur', 'Colin'], ['Léna', 'Hoffmann'], ['Victor', 'Dumas'],
  ['Zoé', 'Lefort'], ['Samuel', 'Ndiaye'], ['Carla', 'Ferreira'], ['Gaspard', 'Roux'], ['Margaux', 'Blanc'],
  ['Ilyes', 'Amrani'], ['Pauline', 'Mercier'], ['Tom', 'Jansen'], ['Héloïse', 'Caron'], ['Adrien', 'Lopez'],
];

addMigration('2026-12-12-weekend-shifts', (d) => {
  if (d.prepare("SELECT 1 FROM shifts WHERE id = 'WD'").get()) return 'already in the data';
  // superseded by 2026-12-12-shifts-24-7: data that already runs every shift on Saturday has its weekend people
  if ((fromJson(d.prepare("SELECT days FROM shifts WHERE id = 'C'").get()?.days) ?? []).includes('sat')) return 'already in the data (24/7 shifts)';
  if (!d.prepare("SELECT 1 FROM shifts WHERE id = 'C' AND active = 1").get()) return 'skipped: no night shift C';
  const at = now();
  const notes = [];
  const add = (name, entry) => {
    validate(d, name, entry);
    insert(d, TABLES[name], entry, at);
    const id = entry[TABLES[name].key ?? 'id'] ?? d.prepare('SELECT last_insert_rowid() AS id').get().id;
    audit(d, { actor: 'migration', table: TABLES[name].table, rowId: id, action: 'create', after: entry });
  };

  // the night shift also on Friday night (into Saturday morning)
  const c = d.prepare("SELECT days FROM shifts WHERE id = 'C'").get();
  const days = fromJson(c.days) ?? [];
  if (!days.includes('fri')) {
    const next = [...days, 'fri'];
    d.prepare("UPDATE shifts SET days = ?, updated_at = ? WHERE id = 'C'").run(toJson(next), at);
    audit(d, { actor: 'migration', table: 'shifts', rowId: 'C', action: 'update', before: { days }, after: { days: next } });
    notes.push('night shift C also on Friday');
  }
  for (const sh of WEEKEND_SHIFTS) add('shifts', sh);

  const taken = new Set(d.prepare('SELECT badge_id FROM employees').all().map((r) => r.badge_id));
  let n = Math.max(...d.prepare('SELECT id FROM employees').all().map((r) => Number(r.id.slice(1))).filter(Number.isFinite), 1000);
  let badge = 47000;
  let stampNo = d.prepare('SELECT COUNT(*) AS n FROM inspection_stamps').get().n;
  let who = 0;
  const reqs = d.prepare('SELECT work_center_id, qualification_id, min_level FROM work_center_requirements WHERE active = 1').all();
  const maxLevel = new Map(d.prepare('SELECT id, max_level, validity_months FROM qualification_types').all().map((q) => [q.id, q]));
  const expires = (on, id) => { const m = maxLevel.get(id)?.validity_months; return m ? addMonths(on, m) : null; };
  let people = 0;

  for (const L of WEEKEND_LINES) {
    const crewA = d.prepare('SELECT * FROM crews WHERE id = ?').get(L.crewA);
    if (!crewA) continue;
    const leadA = crewA.leader_id ? d.prepare('SELECT * FROM employees WHERE id = ?').get(crewA.leader_id) : null;
    const inspA = d.prepare("SELECT e.* FROM employees e JOIN employee_roles r ON r.employee_id = e.id WHERE e.crew_id = ? AND r.role_id = 'inspector' AND r.active = 1").get(L.crewA);
    const inspQuals = inspA ? d.prepare('SELECT qualification_id, level FROM employee_qualifications WHERE employee_id = ? AND active = 1').all(inspA.id) : [];
    for (const sh of WEEKEND_SHIFTS) {
      const crewId = `${L.prefix}-${sh.id.toLowerCase()}`;
      add('crews', { id: crewId, name: `${L.label} weekend crew ${sh.id === 'WD' ? 'day' : 'night'}`, lineId: L.lineId, shiftId: sh.id, leaderId: null });
      const person = (jobTitle, departmentId, supervisorId, k) => {
        const [firstName, lastName] = WEEKEND_NAMES[who++ % WEEKEND_NAMES.length];
        while (taken.has(`B${badge}`)) badge += 7;
        const e = {
          id: `E${++n}`, firstName, lastName, displayName: `${firstName} ${lastName}`, badgeId: `B${badge}`, jobTitle, departmentId,
          crewId, supervisorId, status: 'active', hireDate: `${2018 + ((n * 3 + k) % 7)}-${String(1 + ((n * 5) % 12)).padStart(2, '0')}-0${1 + (n % 9)}`, accountId: null,
        };
        taken.add(e.badgeId);
        badge += 13;
        add('employees', e);
        people++;
        return e;
      };
      const granted = '2026-06-15';
      const lead = person(`Line supervisor, ${sh.name.toLowerCase()}`, leadA?.department_id ?? crewA.line_id, leadA?.supervisor_id ?? null, 0);
      add('employeeRoles', { employeeId: lead.id, roleId: 'supervisor', lineId: L.lineId, workCenterId: null, validFrom: lead.hireDate, validTo: null });
      d.prepare('UPDATE crews SET leader_id = ? WHERE id = ?').run(lead.id, crewId);

      const insp = person('Quality inspector', 'quality', lead.id, 1);
      add('employeeRoles', { employeeId: insp.id, roleId: 'inspector', lineId: L.lineId, workCenterId: null, validFrom: insp.hireDate, validTo: null });
      for (const q of inspQuals) {
        add('employeeQualifications', { employeeId: insp.id, qualificationId: q.qualification_id, level: q.level, grantedOn: granted, expiresOn: expires(granted, q.qualification_id), grantedBy: inspA?.supervisor_id ?? null, status: 'valid' });
      }
      add('inspectionStamps', { stampNo: `QA-${L.stamp}${sh.id}${String(++stampNo).padStart(2, '0')}`, employeeId: insp.id, lineId: L.lineId, issuedOn: '2026-06-15', expiresOn: '2028-06-14', status: 'active' });

      L.ops.forEach((wcs, k) => {
        const op = person('Assembly operator', leadA?.department_id ?? 'engine-assembly', lead.id, k + 2);
        for (const wc of wcs) add('employeeRoles', { employeeId: op.id, roleId: 'operator', lineId: L.lineId, workCenterId: wc, validFrom: op.hireDate, validTo: null });
        // qualified for what their work centres require, a level above the minimum where the type allows
        const need = new Map();
        for (const r of reqs.filter((x) => wcs.includes(x.work_center_id))) need.set(r.qualification_id, Math.max(need.get(r.qualification_id) ?? 0, r.min_level));
        for (const [q, min] of need) {
          const level = Math.min(maxLevel.get(q)?.max_level ?? min, min + 1);
          add('employeeQualifications', { employeeId: op.id, qualificationId: q, level, grantedOn: granted, expiresOn: expires(granted, q), grantedBy: lead.id, status: 'valid' });
        }
      });
    }
  }
  notes.push(`weekend shifts WD and WN, 6 weekend crews, ${people} employees`);
  return notes.join('; ');
});

// Migration: the lines run 24/7 on the same three shifts (early, late, night) every day, replacing the 12-hour weekend
// shifts. Per line, the two weekend crews become the night crew (the night shift had none); the weekend shifts and
// crews are deactivated.
const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
addMigration('2026-12-12-shifts-24-7', (d) => {
  const at = now();
  const notes = [];
  const deactivate = (table, id, key = 'id') => {
    const before = d.prepare(`SELECT * FROM ${table} WHERE ${key} = ?`).get(id);
    if (!before?.active) return;
    d.prepare(`UPDATE ${table} SET active = 0, removed_at = ?, updated_at = ? WHERE ${key} = ?`).run(at, at, id);
    audit(d, { actor: 'migration', table, rowId: id, action: 'remove', before, after: null });
  };
  for (const id of ['A', 'B', 'C']) {
    const row = d.prepare('SELECT days, active FROM shifts WHERE id = ?').get(id);
    if (!row?.active) continue;
    const days = fromJson(row.days) ?? [];
    if (ALL_DAYS.every((x) => days.includes(x))) continue;
    d.prepare('UPDATE shifts SET days = ?, updated_at = ? WHERE id = ?').run(toJson(ALL_DAYS), at, id);
    audit(d, { actor: 'migration', table: 'shifts', rowId: id, action: 'update', before: { days }, after: { days: ALL_DAYS } });
    notes.push(`shift ${id} every day`);
  }
  for (const L of WEEKEND_LINES) {
    const wd = d.prepare('SELECT * FROM crews WHERE id = ?').get(`${L.prefix}-wd`);
    const wn = d.prepare('SELECT * FROM crews WHERE id = ?').get(`${L.prefix}-wn`);
    if (!wd?.active && !wn?.active) continue;
    const night = `${L.prefix}-c`;
    if (!d.prepare('SELECT 1 FROM crews WHERE id = ?').get(night)) {
      const entry = { id: night, name: `${L.label} crew C`, lineId: L.lineId, shiftId: 'C', leaderId: (wd ?? wn).leader_id };
      validate(d, 'crews', entry);
      insert(d, TABLES.crews, entry, at);
      audit(d, { actor: 'migration', table: 'crews', rowId: night, action: 'create', after: entry });
    }
    for (const crew of [wd, wn].filter((c) => c?.active)) {
      for (const e of d.prepare('SELECT * FROM employees WHERE crew_id = ? AND active = 1').all(crew.id)) {
        const jobTitle = /^Line supervisor/.test(e.job_title ?? '') ? 'Line supervisor, night shift' : e.job_title;
        d.prepare('UPDATE employees SET crew_id = ?, job_title = ?, updated_at = ? WHERE id = ?').run(night, jobTitle, at, e.id);
        audit(d, { actor: 'migration', table: 'employees', rowId: e.id, action: 'update', before: { crewId: e.crew_id, jobTitle: e.job_title }, after: { crewId: night, jobTitle } });
      }
      deactivate('crews', crew.id);
    }
    notes.push(`night crew ${night}`);
  }
  for (const id of ['WD', 'WN']) {
    if (d.prepare('SELECT active FROM shifts WHERE id = ?').get(id)?.active) { deactivate('shifts', id); notes.push(`shift ${id} off`); }
  }
  return notes.length ? notes.join('; ') : 'already in the data';
});

// Migration: the e-bike factory (server/factoryDb.mjs, 2026-12-23-ebike-factory) replaced the LEAP lines. The same
// fictional employees now work on the e-bike assembly and battery lines: departments, crews, qualification types, role
// assignments, qualifications, inspection stamps and work-centre requirements follow people.json.
const summary = (counts) => Object.entries(counts).map(([k, c]) => `${k} +${c.added} ~${c.updated} -${c.removed}`).join(', ');
addMigration('2026-12-23-ebike-people', (d) => {
  if (rowOf(d, 'departments', 'bike-assembly')) return 'already in the data';
  if (!rowOf(d, 'production_lines', 'ebike-assembly')?.active) return 'skipped: no e-bike assembly line';
  const file = path.join(FACTORY_DIR, PEOPLE_FILE);
  if (!fs.existsSync(file)) return `skipped: no ${PEOPLE_FILE}`;
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  return summary(syncFromDoc(d, ORDER, doc, { deferred: { crews: ['leaderId'] } }));
});

// ---------------------------------------------------------------------------------------------------------------
// The document (GET /api/people, people.json)

/** The people as a document: the active rows of each table, in the order they were added, in the file's shape. */
export function peopleDoc(d) {
  return docOf(d, ORDER, { format: 1, _comment: 'Sample data: fictional employees. The database is the source of truth; npm run export:factory writes this file.' });
}

/** Write people.json from the database into dir (default public/factory). → the files written */
export async function exportPeople(dir = FACTORY_DIR) {
  const d = await database();
  if (!d) throw new Error(dbProblem());
  return writeIfChanged(path.join(dir, PEOPLE_FILE), formatDoc(peopleDoc(d), ORDER)) ? [PEOPLE_FILE] : [];
}

// ---------------------------------------------------------------------------------------------------------------
// API

const RESOURCES = resources(ORDER);

/** Connect-style middleware for /api/people and the people tables. */
export const peopleDbMiddleware = (base = '/') => apiMiddleware(base, { docs: { people: peopleDoc }, resources: RESOURCES });
