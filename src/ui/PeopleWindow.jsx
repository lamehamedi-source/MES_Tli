// The Employees window: the people of a line (or all lines), filtered by crew, job role or text, with their current
// assignments and warnings; one employee's assignments, qualifications and inspection stamps in detail. Read-only:
// the people are changed through the API (server/peopleDb.mjs). Also the people of a work centre, for its details.
import { useEffect, useMemo, useState } from 'react';
import { useUi } from '../state/store.js';
import { usePeople } from '../state/people.js';
import { employeesOfLine, employeeView, workCenterView, todayIso, holdsOn } from '../people/peopleModel.js';

const STATE_TEXT = { valid: 'valid', 'no-expiry': 'no expiry', expiring: 'expiring', expired: 'expired', suspended: 'suspended', revoked: 'revoked', withdrawn: 'withdrawn', active: 'valid' };
const State = ({ s }) => <span className={`state state-${s}`}>{STATE_TEXT[s] ?? s}</span>;

/** Names for lines and work centres (the factory's data where it is built, else the id). */
function useNames() {
  const factory = useUi((s) => s.factory);
  const choices = useUi((s) => s.lineChoices);
  return {
    line: (id) => (id ? choices.find((c) => c.id === id)?.name ?? id : 'All lines'),
    wc: (id) => factory?.data[id]?.name ?? id,
  };
}

function scopeText(a, names) {
  if (a.role?.scope === 'site') return 'Site';
  return [names.line(a.lineId), a.workCenterId && names.wc(a.workCenterId)].filter(Boolean).join(' · ');
}

export function PeopleWindow() {
  const open = useUi((s) => s.peopleOpen);
  const monitored = useUi((s) => s.lineSelection);
  const choices = useUi((s) => s.lineChoices);
  const { ix, storage, error } = usePeople();
  const names = useNames();
  const [lineId, setLineId] = useState(null);
  const [crewId, setCrewId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [text, setText] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [selected, setSelected] = useState(null);
  const on = todayIso();

  useEffect(() => {
    if (!open) return undefined;
    setLineId(open.lineId ?? monitored ?? 'all');
    setSelected(open.employeeId ?? null);
    const onKey = (e) => { if (e.key === 'Escape') useUi.setState({ peopleOpen: null }); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    if (!ix || !lineId) return [];
    const t = text.trim().toLowerCase();
    return employeesOfLine(ix, lineId, on)
      .map((e) => ({ e, v: employeeView(ix, e.id, on) }))
      .filter(({ e, v }) => (!crewId || e.crewId === crewId)
        && (!roleId || v.roles.some((a) => a.current && a.roleId === roleId))
        && (!warningsOnly || v.warnings.length)
        && (!t || [e.displayName, e.id, e.badgeId, e.jobTitle].some((x) => x?.toLowerCase().includes(t))))
      .sort((a, b) => a.e.lastName.localeCompare(b.e.lastName) || a.e.firstName.localeCompare(b.e.firstName));
  }, [ix, lineId, crewId, roleId, text, warningsOnly, on]);

  if (!open) return null;
  const crews = ix ? [...ix.crews.values()].filter((c) => lineId === 'all' || c.lineId === lineId) : [];
  const detail = selected && ix?.employees.get(selected) ? employeeView(ix, selected, on) : null;
  const close = () => useUi.setState({ peopleOpen: null });

  return (
    <div className="modal people" role="dialog" aria-label="Employees">
      <header>
        <strong>Employees</strong>
        <span className="muted small">
          {storage === 'database' ? 'From the database' : storage === 'files' ? 'From the exported file (no database here)' : `Not available${error ? `: ${error}` : ''}`}
          {' · sample data, fictional people · '}{on}
        </span>
        <button onClick={close}>Close</button>
      </header>
      {ix && (
        <div className="people-filters">
          <select value={lineId ?? 'all'} onChange={(e) => { setLineId(e.target.value); setCrewId(''); }} aria-label="Line">
            {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={crewId} onChange={(e) => setCrewId(e.target.value)} aria-label="Crew">
            <option value="">All crews</option>
            {crews.map((c) => <option key={c.id} value={c.id}>{c.name} ({ix.shifts.get(c.shiftId)?.name})</option>)}
          </select>
          <select value={roleId} onChange={(e) => setRoleId(e.target.value)} aria-label="Job role">
            <option value="">All roles</option>
            {[...ix.jobRoles.values()].map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <input type="search" placeholder="Name, number, badge…" value={text} onChange={(e) => setText(e.target.value)} />
          <label className="toggle"><input type="checkbox" checked={warningsOnly} onChange={(e) => setWarningsOnly(e.target.checked)} /> With warnings</label>
          <span className="muted small">{rows.length} employees</span>
        </div>
      )}
      <div className="people-body">
        <div className="people-list">
          <table>
            <thead><tr><th>Name</th><th>Job title</th><th>Crew</th><th>Current roles</th><th title="Warnings">⚠</th></tr></thead>
            <tbody>
              {rows.map(({ e, v }) => (
                <tr key={e.id} className={selected === e.id ? 'sel' : ''} onClick={() => setSelected(e.id)}>
                  <td><b>{e.displayName}</b> <span className="muted small">{e.id}</span>{e.status !== 'active' && <span className="state state-suspended">{e.status}</span>}</td>
                  <td>{e.jobTitle}</td>
                  <td>{v.crew ? `${v.crew.name}` : '—'}</td>
                  <td>{v.roles.filter((a) => a.current).map((a) => `${a.role?.name ?? a.roleId} · ${scopeText(a, names)}`).join('; ')}</td>
                  <td className={v.warnings.length ? 'warn' : 'muted'}>{v.warnings.length || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {detail && <EmployeeDetail v={detail} names={names} onPick={setSelected} />}
      </div>
    </div>
  );
}

function EmployeeDetail({ v, names, onPick }) {
  const e = v.employee;
  return (
    <section className="people-detail">
      <h3>{e.displayName} <span className="muted small">{e.id}</span></h3>
      <div className="kvs small">
        <span>Job title</span><b>{e.jobTitle ?? '—'}</b>
        <span>Department</span><b>{v.department?.name ?? e.departmentId}</b>
        <span>Crew · shift</span><b>{v.crew ? `${v.crew.name} · ${v.shift?.name} ${v.shift?.startTime}–${v.shift?.endTime}` : '—'}</b>
        <span>Supervisor</span><b>{v.supervisor ? <button className="link" onClick={() => onPick(v.supervisor.id)}>{v.supervisor.displayName}</button> : '—'}</b>
        <span>Badge</span><b>{e.badgeId}</b>
        <span>Status</span><b>{e.status}</b>
        <span>Hired</span><b>{e.hireDate}</b>
        <span>Sign-in account</span><b>{e.accountId ?? 'none'}</b>
      </div>
      {v.warnings.length > 0 && <ul className="warn small">{v.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <h4>Job roles</h4>
      <table className="small">
        <thead><tr><th>Role</th><th>Where</th><th>From</th><th>To</th></tr></thead>
        <tbody>
          {v.roles.map((a) => (
            <tr key={a.id} className={a.current ? '' : 'muted'}>
              <td>{a.role?.name ?? a.roleId}</td><td>{scopeText(a, names)}</td><td>{a.validFrom}</td><td>{a.validTo ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4>Qualifications</h4>
      {v.qualifications.length ? (
        <table className="small">
          <thead><tr><th>Qualification</th><th>Level</th><th>Granted</th><th>Expires</th><th>State</th></tr></thead>
          <tbody>
            {v.qualifications.map((q) => (
              <tr key={q.id} title={q.grantedByName ? `Granted by ${q.grantedByName}` : ''}>
                <td>{q.type?.name ?? q.qualificationId}</td><td>{q.level} / {q.type?.maxLevel}</td><td>{q.grantedOn}</td><td>{q.expiresOn ?? '—'}</td><td><State s={q.state} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="muted small">None recorded.</div>}
      {v.stamps.length > 0 && (
        <>
          <h4>Inspection stamps</h4>
          <table className="small">
            <thead><tr><th>Stamp</th><th>Line</th><th>Issued</th><th>Expires</th><th>State</th></tr></thead>
            <tbody>
              {v.stamps.map((s) => (
                <tr key={s.stampNo}><td><b>{s.stampNo}</b></td><td>{names.line(s.lineId)}</td><td>{s.issuedOn}</td><td>{s.expiresOn}</td><td><State s={s.state} /></td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

/** The people of a work centre, for its details panel: requirements, operators assigned, whether they meet them. */
export function WorkCenterPeople({ workCenterId }) {
  const ix = usePeople((s) => s.ix);
  if (!ix) return null;
  const on = todayIso();
  const { requirements, operators } = workCenterView(ix, workCenterId, on);
  if (!requirements.length && !operators.length) return null;
  const lineId = (ix.doc.employeeRoles ?? []).find((a) => a.workCenterId === workCenterId && holdsOn(a, on))?.lineId;
  return (
    <div className="wc-people">
      <h4>People</h4>
      {requirements.length > 0 && (
        <div className="small"><span className="muted">Requires: </span>{requirements.map((r) => `${r.type?.name ?? r.qualificationId} ≥ ${r.minLevel}`).join(', ')}</div>
      )}
      <ul className="small">
        {operators.map(({ employee, shift, gaps }) => (
          <li key={employee.id}>
            <button className="link" onClick={() => useUi.setState({ peopleOpen: { lineId, employeeId: employee.id } })}>{employee.displayName}</button>
            <span className="muted"> · shift {shift?.id ?? '—'}</span>
            {gaps.length ? <span className="warn"> ⚠ {gaps.join(', ')}</span> : <span className="ok"> ✓</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
