// The Operations window (sample data, from the plan run of the operations data):
// - Shift: per line, output against target, ahead or behind, the forecast, the output hour by hour, and each work
//   centre's state and stop time this shift.
// - Buffers, Performance, Quality / stock / demand: the panels in opsPanels.jsx (shared with the dashboard).
// - Stops: the shift's timeline of planned stops and breakdowns per work centre, and a what-if: remove or move the
//   planned stops still to come and see the forecast change. Tried on screen only, not saved; the line keeps its plan.
import { useEffect, useMemo, useState } from 'react';
import { useLive, useUi } from '../state/store.js';
import { useOperations } from '../state/operations.js';
import { STATUS, planTime, hhmm, statusText } from '../operations/status.js';
import { paceOf } from './ShiftStrip.jsx';
import { Tile, StateBadge, SERIES, AXIS, INK, MUTED } from './opsCharts.jsx';
import { BuffersTab, PerformanceTab, QualityTab } from './opsPanels.jsx';

const TABS = [['shift', 'Shift'], ['stops', 'Stops'], ['buffers', 'Buffers'], ['performance', 'Performance'], ['quality', 'Quality, stock, demand']];
const MIN = 60000;
const BLUE = SERIES[0]; // the output series

export function OperationsWindow() {
  const open = useUi((s) => s.opsOpen);
  const factory = useUi((s) => s.factory);
  const plan = useLive((s) => s.plan);
  const { storage, ix } = useOperations();
  const [tab, setTab] = useState('shift');
  const [lineId, setLineId] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    setTab(open.tab ?? 'shift');
    if (open.lineId) setLineId(open.lineId);
    const onKey = (e) => { if (e.key === 'Escape') useUi.setState({ opsOpen: null }); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const close = () => useUi.setState({ opsOpen: null });
  const lines = plan?.lines ?? [];
  const line = lines.find((l) => l.id === lineId) ?? lines[0];
  const run = factory?.plan;

  return (
    <div className="modal ops" role="dialog" aria-label="Operations">
      <header>
        <strong>Operations</strong>
        <nav className="tabs" role="tablist">
          {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>)}
        </nav>
        {lines.length > 1 && (
          <select aria-label="Line" value={line?.id ?? ''} onChange={(e) => setLineId(e.target.value)}>
            {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <span className="muted small">
          {plan ? `${planTime(plan.time)} · ${plan.shift ? plan.shift.name : 'no shift'}` : ''}
          {' · sample data · '}{storage === 'database' ? 'from the database' : 'from the exported file'}
        </span>
        <button onClick={close}>Close</button>
      </header>
      <div className="ops-body">
        {!run || !line ? <p className="muted">No operations data for the lines shown.</p>
          : tab === 'shift' ? <ShiftTab plan={plan} line={line} run={run} factory={factory} />
            : tab === 'stops' ? <StopsTab plan={plan} line={line} run={run} factory={factory} />
              : tab === 'buffers' ? <BuffersTab plan={plan} line={line} run={run} ix={ix} factory={factory} />
                : tab === 'performance' ? <PerformanceTab plan={plan} line={line} run={run} ix={ix} factory={factory} />
                  : <QualityTab plan={plan} line={line} run={run} ix={ix} factory={factory} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Shift

/** Minutes of planned and unplanned stop per work centre in the shift up to now (a whole-line stop counts for all). */
export function stopMinutes(run, line, shift, now) {
  const out = {};
  for (const s of run.stopsOf(line.id, shift.start, now)) {
    const a = Math.max(s.a, shift.start);
    const b = Math.min(s.b, now);
    if (b <= a) continue;
    for (const wc of s.workCenterId ? [s.workCenterId] : Object.keys(line.states)) {
      out[wc] ??= { planned: 0, unplanned: 0 };
      out[wc][s.planned ? 'planned' : 'unplanned'] += (b - a) / MIN;
    }
  }
  return out;
}

function ShiftTab({ plan, line, run, factory }) {
  const nameOf = (id) => factory.data[id]?.name ?? id;
  if (!plan.shift) return <p className="muted">No shift is running on the plan clock (the clock skips to the next shift).</p>;
  const pace = paceOf(line);
  const minutes = stopMinutes(run, line, plan.shift, plan.time);
  return (
    <>
      <div className="ops-tiles">
        <Tile label="Output this shift" value={`${line.output} / ${line.target}`} note="units completed / target" />
        <Tile label="Pace" value={pace < 0 ? `▼ ${-pace}` : pace > 0 ? `▲ ${pace}` : '● 0'} note={pace < 0 ? 'behind the target pace' : pace > 0 ? 'ahead of the target pace' : 'on the target pace'} warn={pace < 0} />
        <Tile label="Forecast" value={line.forecast} note="by the shift end, if no further breakdowns" />
        <Tile label="Shift" value={`${hhmm(plan.shift.start)}–${hhmm(plan.shift.end)}`} note={`takt ${Math.round(run.taktOf(line.group) * run.k / 60)} min`} />
      </div>
      <h3>Output by hour</h3>
      <HourChart line={line} shift={plan.shift} />
      <h3>Work centres</h3>
      <table className="ops-table">
        <thead><tr><th>Work centre</th><th>State</th><th className="num">Planned stop (min)</th><th className="num">Breakdown (min)</th></tr></thead>
        <tbody>
          {Object.entries(line.states).map(([wc, s]) => (
            <tr key={wc}>
              <td><button className="link" onClick={() => factory.actions.select(wc)}>{nameOf(wc)}</button></td>
              <td><StateBadge s={s} /> <span className="muted small">{s.state === 'running' ? '' : statusText(s, nameOf).replace(/^[^:]*: ?/, '')}</span></td>
              <td className="num">{Math.round(minutes[wc]?.planned ?? 0)}</td>
              <td className="num">{Math.round(minutes[wc]?.unplanned ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}


/** Cumulative output at each hour of the shift (the hours to come are empty), against the target's straight pace. */
export function HourChart({ line, shift }) {
  const [hover, setHover] = useState(null);
  const W = 560;
  const H = 190;
  const m = { l: 34, r: 74, t: 12, b: 26 };
  const hours = line.hours;
  const n = hours.length;
  const yMax = Math.max(1, line.target, ...hours.map((h) => h.units ?? 0));
  const x = (i) => m.l + (i / n) * (W - m.l - m.r);
  const y = (v) => H - m.b - (v / yMax) * (H - m.t - m.b);
  const pts = [[0, 0], ...hours.map((h, i) => [i + 1, h.units]).filter(([, v]) => v != null)];
  // a whole-number step that gives about five ticks (1, 2, 5, 10, 20, ...)
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((k) => yMax / k <= 6) ?? 1000;
  const ticks = Array.from({ length: Math.floor(yMax / step) + 1 }, (_, i) => i * step);
  const last = pts.at(-1);
  return (
    <div className="chart">
      <div className="legend small">
        <span><i style={{ background: BLUE }} />Units completed</span>
        <span><i className="dash" />Target pace</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Units completed by hour: ${hours.filter((h) => h.units != null).map((h) => `${hhmm(h.at)} ${h.units}`).join(', ')}; target ${line.target}`}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke={AXIS} strokeWidth={v ? 0.5 : 1} />
            <text x={m.l - 6} y={y(v) + 4} textAnchor="end" fill={MUTED} fontSize="11">{v}</text>
          </g>
        ))}
        {[0, ...hours.map((_, i) => i + 1)].map((i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fill={MUTED} fontSize="11">{hhmm(shift.start + i * 3600000)}</text>
        ))}
        <line x1={x(0)} y1={y(0)} x2={x(n)} y2={y(line.target)} stroke={MUTED} strokeWidth="1.5" strokeDasharray="5 4" />
        <text x={x(n) + 6} y={y(line.target) + 4} fill={MUTED} fontSize="11">Target {line.target}</text>
        {pts.length > 1 && <polyline points={pts.map(([i, v]) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={BLUE} strokeWidth="2" strokeLinejoin="round" />}
        {pts.map(([i, v]) => <circle key={i} cx={x(i)} cy={y(v)} r="4" fill={BLUE} stroke="#14181e" strokeWidth="2" />)}
        {last && last[0] > 0 && <text x={x(last[0]) + 8} y={y(last[1]) - 8} fill={INK} fontSize="11">{last[1]} done</text>}
        {hours.map((h, i) => (
          <rect key={i} x={x(i + 0.5)} y={m.t} width={x(1) - x(0)} height={H - m.t - m.b} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
        {hover != null && <line x1={x(hover + 1)} x2={x(hover + 1)} y1={m.t} y2={H - m.b} stroke={MUTED} strokeWidth="1" />}
      </svg>
      {hover != null && (
        <div className="tip small">
          by {hhmm(hours[hover].at)}: <b>{hours[hover].units ?? '—'}</b> units completed · target pace {((line.target * (hover + 1)) / n).toFixed(1)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Stops: timeline and what-if

const keyOf = (s) => `${s.lineId}/${s.workCenterId ?? ''}/${s.reasonId}/${s.a}`;

function StopsTab({ plan, line, run, factory }) {
  const nameOf = (id) => factory.data[id]?.name ?? id;
  const [edits, setEdits] = useState({}); // key → { removed, moveMin }
  const shift = plan.shift;
  const shiftKey = shift ? `${line.id}/${shift.start}` : '';
  useEffect(() => setEdits({}), [shiftKey]);
  const now = plan.time;

  const stops = useMemo(() => (shift ? run.stopsOfGroup(line.group, shift.start, shift.end) : []), [run, line.group, shiftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shift) return <p className="muted">No shift is running on the plan clock (the clock skips to the next shift).</p>;

  // shown: planned stops (the whole shift) and breakdowns that have started (the ones to come can't be known)
  const shown = stops.filter((s) => s.planned || s.a <= now);
  const upcoming = stops.filter((s) => s.planned && s.a > now);
  const edited = upcoming.filter((s) => !edits[keyOf(s)]?.removed).map((s) => {
    const d = (edits[keyOf(s)]?.moveMin ?? 0) * MIN;
    return { ...s, a: s.a + d, b: s.b + d };
  });
  const base = run.forecast(line.group, shift, now);
  const tried = run.forecast(line.group, shift, now, edited);
  const changed = Object.values(edits).some((e) => e.removed || e.moveMin);
  const edit = (s, patch) => setEdits((e) => ({ ...e, [keyOf(s)]: { ...e[keyOf(s)], ...patch } }));
  const members = run.membersOf(line.group);

  return (
    <>
      <p className="muted small">
        Stops this shift on {members.map((id) => factory.repo.lines[id]?.name ?? id).join(' and ')}: a stop anywhere holds the
        {members.length > 1 ? ' lines (they work in step)' : ' line'}. Planned stops show for the whole shift, breakdowns once they happen.
      </p>
      <Timeline stops={shown} shift={shift} now={now} members={members} run={run} factory={factory} edited={changed ? edited : null} />
      <h3>What if</h3>
      <p className="muted small">Remove or move the planned stops still to come and see the forecast. Tried here only, not saved: the line keeps its plan.</p>
      <div className="ops-tiles">
        <Tile label="Forecast as planned" value={base} note={`of ${line.target} target`} />
        <Tile label="Forecast with your changes" value={changed ? tried : '—'} note={changed ? `${tried - base >= 0 ? '+' : ''}${tried - base} units` : 'change a stop below'} />
      </div>
      {upcoming.length === 0 ? <p className="muted small">No planned stops left in this shift.</p> : (
        <table className="ops-table">
          <thead><tr><th>Planned stop</th><th>Where</th><th>When</th><th>Remove</th><th>Move</th></tr></thead>
          <tbody>
            {upcoming.map((s) => {
              const e = edits[keyOf(s)] ?? {};
              const d = (e.moveMin ?? 0) * MIN;
              const canMove = (min) => s.a + d + min * MIN > now && s.b + d + min * MIN <= shift.end;
              return (
                <tr key={keyOf(s)} className={e.removed ? 'removed' : ''}>
                  <td>{reasonName(factory, s.reasonId)}</td>
                  <td>{s.workCenterId ? nameOf(s.workCenterId) : `${factory.repo.lines[s.lineId]?.name ?? s.lineId} (whole line)`}</td>
                  <td>{hhmm(s.a + d)}–{hhmm(s.b + d)}{e.moveMin ? <span className="muted small"> (was {hhmm(s.a)})</span> : null}</td>
                  <td><input type="checkbox" aria-label="Remove this stop" checked={!!e.removed} onChange={(ev) => edit(s, { removed: ev.target.checked })} /></td>
                  <td className="btns">
                    <button disabled={e.removed || !canMove(-30)} onClick={() => edit(s, { moveMin: (e.moveMin ?? 0) - 30 })}>−30 min</button>
                    <button disabled={e.removed || !canMove(30)} onClick={() => edit(s, { moveMin: (e.moveMin ?? 0) + 30 })}>+30 min</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {changed && <button onClick={() => setEdits({})}>Undo the changes</button>}
    </>
  );
}

const reasonName = (factory, id) => factory.plan.reasonOf(id)?.name ?? id;

/** The shift's stops per work centre (and whole-line stops) on a time axis, with a marker at the plan time now. */
// own: show the work centres of this line only, and of the other lines in its group only where they have stops
export function Timeline({ stops, shift, now, members, run, factory, edited, own = null }) {
  const [hover, setHover] = useState(null);
  const nameOf = (id) => factory.data[id]?.name ?? id;
  const rows = members.flatMap((id) => [
    { key: `${id}/`, lineId: id, wc: null, label: `${factory.repo.lines[id]?.name ?? id} (whole line)` },
    ...(factory.repo.lines[id]?.workCenters ?? []).map((wc) => ({ key: `${id}/${wc}`, lineId: id, wc, label: nameOf(wc) })),
  ]).filter((r) => (r.wc ? !own || r.lineId === own || stops.some((s) => s.workCenterId === r.wc) : stops.some((s) => s.lineId === r.lineId && !s.workCenterId)));
  const W = 760;
  const rowH = 20;
  const m = { l: 190, r: 24, t: 8, b: 24 };
  const H = m.t + rows.length * rowH + m.b;
  const x = (ms) => m.l + ((ms - shift.start) / (shift.end - shift.start)) * (W - m.l - m.r);
  const rowOf = (s) => rows.findIndex((r) => r.lineId === s.lineId && r.wc === (s.workCenterId ?? null));
  const hours = [];
  for (let t = shift.start; t <= shift.end; t += 3600000) hours.push(t);
  const bar = (s, i, ghost) => {
    const r = rowOf(s);
    if (r < 0) return null;
    const b = s.planned ? s.b : Math.min(s.b, now); // a breakdown shows up to now
    const color = s.planned ? STATUS['planned-stop'].color : STATUS['unplanned-stop'].color;
    const x0 = x(Math.max(s.a, shift.start));
    const w = Math.max(3, x(Math.min(b, shift.end)) - x0);
    return (
      <rect key={`${ghost ? 'g' : 's'}${i}`} x={x0} y={m.t + r * rowH + 3} width={w} height={rowH - 6} rx="3"
        fill={ghost ? 'none' : color} stroke={ghost ? INK : '#14181e'} strokeWidth={ghost ? 1.5 : 1} strokeDasharray={ghost ? '3 2' : undefined}
        opacity={!ghost && s.planned && s.a > now ? 0.55 : 1}
        onMouseEnter={() => setHover({ s, ghost })} onMouseLeave={() => setHover(null)} />
    );
  };
  return (
    <div className="chart">
      <div className="legend small">
        <span><i style={{ background: STATUS['planned-stop'].color }} />{STATUS['planned-stop'].icon} Planned stop</span>
        <span><i style={{ background: STATUS['unplanned-stop'].color }} />{STATUS['unplanned-stop'].icon} Breakdown</span>
        {edited && <span><i className="ghost" />Your changes</span>}
        <span><i className="now" />Now</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Stops this shift: ${stops.map((s) => `${s.planned ? 'planned' : 'breakdown'} ${s.workCenterId ? nameOf(s.workCenterId) : 'whole line'} ${hhmm(s.a)}`).join(', ') || 'none'}`}>
        {rows.map((r, i) => (
          <g key={r.key}>
            <line x1={m.l} x2={W - m.r} y1={m.t + (i + 1) * rowH} y2={m.t + (i + 1) * rowH} stroke={AXIS} strokeWidth="0.5" />
            <text x={m.l - 8} y={m.t + i * rowH + rowH / 2 + 4} textAnchor="end" fill={INK} fontSize="11">{r.label.length > 30 ? `${r.label.slice(0, 29)}…` : r.label}</text>
          </g>
        ))}
        {hours.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={m.t} y2={H - m.b} stroke={AXIS} strokeWidth="0.5" />
            <text x={x(t)} y={H - 8} textAnchor="middle" fill={MUTED} fontSize="11">{hhmm(t)}</text>
          </g>
        ))}
        {stops.map((s, i) => bar(s, i, false))}
        {edited?.map((s, i) => bar(s, i, true))}
        <line x1={x(now)} x2={x(now)} y1={m.t - 4} y2={H - m.b} stroke={INK} strokeWidth="2" />
      </svg>
      {hover && (
        <div className="tip small">
          {hover.ghost ? 'Your change: ' : ''}<b>{hover.s.planned ? 'Planned stop' : 'Breakdown'}</b> · {reasonName(factory, hover.s.reasonId)} ·{' '}
          {hover.s.workCenterId ? nameOf(hover.s.workCenterId) : 'whole line'} · {hhmm(hover.s.a)}–{hhmm(hover.s.planned ? hover.s.b : Math.min(hover.s.b, now))}
          {!hover.s.planned && hover.s.b > now ? ' (ongoing)' : ''}{hover.s.note ? ` · ${hover.s.note}` : ''}
        </div>
      )}
    </div>
  );
}

