// The people model, read from the people document (GET /api/people, or factory/people.json where there is no
// database): employees, their job-role assignments on lines and work centres, qualifications and inspection stamps,
// crews and shifts, and what each work centre requires. Pure functions, shared by the server (server/peopleDb.mjs:
// its checks) and the app (Employees window, work-centre details), so both read the data the same way.

/** Days before an expiry date when a qualification or stamp shows as expiring. */
export const EXPIRY_WARNING_DAYS = 60;

/** The job roles' scopes: where an assignment of that role applies. */
export const ROLE_SCOPES = {
  'work-center': 'a line (and optionally its work centres)', // operator
  line: 'a line, or all lines',                               // inspector, supervisor, manager, engineers
  site: 'the whole site',                                     // administrator
};

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const todayIso = () => new Date().toISOString().slice(0, 10);

/** A date plus a number of months (YYYY-MM-DD). */
export function addMonths(date, months) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/**
 * The state of something that expires, on a date: 'expired', 'expiring' (within EXPIRY_WARNING_DAYS), 'valid', or
 * 'no-expiry'. A suspended, revoked or withdrawn item is that status.
 */
export function expiryState(expiresOn, status, on = todayIso()) {
  if (status && !['valid', 'active'].includes(status)) return status;
  if (!expiresOn) return 'no-expiry';
  const days = daysBetween(on, expiresOn);
  if (days < 0) return 'expired';
  return days <= EXPIRY_WARNING_DAYS ? 'expiring' : 'valid';
}

/** Whether an assignment (validFrom … validTo) holds on a date. */
export const holdsOn = (a, on = todayIso()) => a.validFrom <= on && (!a.validTo || a.validTo >= on);

/** Whether an assignment covers a line (an assignment with no line covers all lines). */
export const coversLine = (a, lineId) => !a.lineId || a.lineId === lineId;

const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); }
  return m;
};

/** Index a people document for lookups. */
export function indexPeople(doc) {
  const by = (rows, key = 'id') => new Map((rows ?? []).map((r) => [r[key], r]));
  return {
    doc,
    employees: by(doc.employees),
    departments: by(doc.departments),
    shifts: by(doc.shifts),
    crews: by(doc.crews),
    jobRoles: by(doc.jobRoles),
    qualificationTypes: by(doc.qualificationTypes),
    rolesOf: groupBy(doc.employeeRoles ?? [], 'employeeId'),
    qualificationsOf: groupBy(doc.employeeQualifications ?? [], 'employeeId'),
    stampsOf: groupBy(doc.inspectionStamps ?? [], 'employeeId'),
    requirementsOf: groupBy(doc.workCenterRequirements ?? [], 'workCenterId'),
  };
}

export const nameOf = (ix, id) => ix.employees.get(id)?.displayName ?? id ?? '';

/** The best qualification an employee holds of a type, with its state on a date (or null). */
export function qualificationOf(ix, employeeId, qualificationId, on = todayIso()) {
  const held = (ix.qualificationsOf.get(employeeId) ?? []).filter((q) => q.qualificationId === qualificationId && q.grantedOn <= on);
  const usable = held.map((q) => ({ ...q, state: expiryState(q.expiresOn, q.status, on) }))
    .sort((a, b) => (['valid', 'expiring', 'no-expiry'].includes(b.state) - ['valid', 'expiring', 'no-expiry'].includes(a.state)) || b.level - a.level);
  return usable[0] ?? null;
}

/** An employee's assignments, qualifications and stamps with their state on a date, and the warnings to show. */
export function employeeView(ix, employeeId, on = todayIso()) {
  const e = ix.employees.get(employeeId);
  const roles = (ix.rolesOf.get(employeeId) ?? []).map((a) => ({ ...a, role: ix.jobRoles.get(a.roleId), current: holdsOn(a, on) }));
  const qualifications = (ix.qualificationsOf.get(employeeId) ?? []).map((q) => ({
    ...q, type: ix.qualificationTypes.get(q.qualificationId), state: expiryState(q.expiresOn, q.status, on), grantedByName: nameOf(ix, q.grantedBy),
  }));
  const stamps = (ix.stampsOf.get(employeeId) ?? []).map((s) => ({ ...s, state: expiryState(s.expiresOn, s.status, on) }));
  const crew = ix.crews.get(e?.crewId);
  const warnings = [
    ...qualifications.filter((q) => q.state !== 'valid' && q.state !== 'no-expiry').map((q) => `${q.type?.name ?? q.qualificationId}: ${q.state}${q.expiresOn ? ` (${q.expiresOn})` : ''}`),
    ...stamps.filter((s) => s.state !== 'valid' && s.state !== 'no-expiry').map((s) => `Stamp ${s.stampNo}: ${s.state}${s.expiresOn ? ` (${s.expiresOn})` : ''}`),
  ];
  // operators assigned to a work centre must meet its requirements
  for (const a of roles.filter((r) => r.current && r.workCenterId)) {
    for (const m of workCenterGaps(ix, a.workCenterId, employeeId, on)) warnings.push(`${a.workCenterId}: ${m}`);
  }
  return {
    employee: e, department: ix.departments.get(e?.departmentId), crew, shift: ix.shifts.get(crew?.shiftId),
    supervisor: ix.employees.get(e?.supervisorId), roles, qualifications, stamps, warnings,
  };
}

/** What an employee lacks for a work centre's requirements on a date (empty: meets them). */
export function workCenterGaps(ix, workCenterId, employeeId, on = todayIso()) {
  const gaps = [];
  for (const r of ix.requirementsOf.get(workCenterId) ?? []) {
    const type = ix.qualificationTypes.get(r.qualificationId);
    const q = qualificationOf(ix, employeeId, r.qualificationId, on);
    if (!q) gaps.push(`no ${type?.name ?? r.qualificationId}`);
    else if (q.state === 'expired' || !['valid', 'expiring', 'no-expiry'].includes(q.state)) gaps.push(`${type?.name ?? r.qualificationId} ${q.state}`);
    else if (q.level < r.minLevel) gaps.push(`${type?.name ?? r.qualificationId} level ${q.level} < ${r.minLevel}`);
  }
  return gaps;
}

/** A work centre's people on a date: its requirements, the operators assigned to it, whether each meets them. */
export function workCenterView(ix, workCenterId, on = todayIso()) {
  const requirements = (ix.requirementsOf.get(workCenterId) ?? []).map((r) => ({ ...r, type: ix.qualificationTypes.get(r.qualificationId) }));
  const operators = (ix.doc.employeeRoles ?? [])
    .filter((a) => a.workCenterId === workCenterId && holdsOn(a, on) && ix.employees.get(a.employeeId)?.status === 'active')
    .map((a) => {
      const e = ix.employees.get(a.employeeId);
      const crew = ix.crews.get(e.crewId);
      return { employee: e, crew, shift: ix.shifts.get(crew?.shiftId), gaps: workCenterGaps(ix, workCenterId, e.id, on) };
    })
    .sort((a, b) => (a.shift?.id ?? '').localeCompare(b.shift?.id ?? '') || a.employee.displayName.localeCompare(b.employee.displayName));
  return { requirements, operators };
}

/** The employees who work on a line on a date: a current assignment covering it, or a crew of that line ('all': everyone). */
export function employeesOfLine(ix, lineId, on = todayIso()) {
  return [...ix.employees.values()].filter((e) => {
    if (lineId === 'all') return true;
    if (ix.crews.get(e.crewId)?.lineId === lineId) return true;
    // an assignment on that line, or on all lines (engineers, managers); not the site-wide administrator
    return (ix.rolesOf.get(e.id) ?? []).some((a) => holdsOn(a, on) && coversLine(a, lineId) && ix.jobRoles.get(a.roleId)?.scope !== 'site');
  });
}
