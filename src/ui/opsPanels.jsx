// The panels of the operations screens (sample data): each shows one figure or chart for a line, and is used both by
// the Operations window's tabs and by the dashboard. Props: plan (the plan run's view), line (one line of it), run
// (the plan run), ix (the indexed operations data), factory, and for the history panels the line's 4-week history.
import { useMemo } from 'react';
import { lineHistory } from '../operations/opsModel.js';
import { bufferLevel, bufferState, bufferSeries, planWeek, powerNow, stockOf } from '../operations/figures.js';
import { STATUS, hhmm } from '../operations/status.js';
import { Tile, LevelBadge, LineChart, BarChart, BulletChart, RankBars, SERIES, LEVEL } from './opsCharts.jsx';

export const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)} %`);
const dayLabel = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const shortDate = (iso) => { const [, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}`; };
export const avg = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

/** The 4-week daily history of a line (memoised). */
export function useHistory(ix, run, factory, lineId) {
  const doc = factory.repo.lines[lineId];
  return useMemo(() => (doc ? lineHistory(ix, lineId, doc.workCenters, run.clock) : []), [ix, lineId, doc, run]);
}

// ---------------------------------------------------------------------------------------------------------------
// Buffers

const buffersOf = (ix, run, line) => (ix.doc.buffers ?? []).filter((b) => run.membersOf(line.group).includes(b.lineId));

export function BufferTable({ plan, line, run, ix, factory }) {
  const buffers = buffersOf(ix, run, line);
  const nameOf = (id) => (id ? factory.data[id]?.name ?? id : null);
  if (!buffers.length) return <p className="muted small">No buffers on this line.</p>;
  return (
    <table className="ops-table">
      <thead><tr><th>Buffer</th><th>Between</th><th className="num">Level</th><th className="num">Target</th><th className="num">Capacity</th><th>State</th></tr></thead>
      <tbody>
        {buffers.map((b) => {
          const level = bufferLevel(run, b, plan.time);
          return (
            <tr key={b.id}>
              <td>{b.name}</td>
              <td className="muted">{nameOf(b.afterWorkCenterId) ?? 'Supplier / stores'} → {nameOf(b.beforeWorkCenterId) ?? 'Test cell'}</td>
              <td className="num"><b>{level}</b> {b.unit}</td>
              <td className="num">{b.targetLevel}</td>
              <td className="num">{b.capacity}</td>
              <td><LevelBadge state={bufferState(b, level)} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function BufferCharts({ plan, line, run, ix, factory, height = 170 }) {
  return (
    <div className="ops-grid">
      {buffersOf(ix, run, line).map((b) => {
        const s = bufferSeries(run, b, plan.time);
        return (
          <div key={b.id}>
            <h4>{b.name} <span className="muted small">({factory.repo.lines[b.lineId]?.name ?? b.lineId}, {b.unit})</span></h4>
            <LineChart
              labels={s.map((p) => hhmm(p.at))} tickEvery={8} height={height} yMax={b.capacity}
              series={[{ name: 'Level', color: SERIES[0], values: s.map((p) => p.level) }, { name: 'Target', color: '#8b96a3', dash: true, values: s.map(() => b.targetLevel) }]}
              ariaLabel={`${b.name}: level over the last 12 hours, now ${s.at(-1).level} of ${b.capacity}, target ${b.targetLevel}`}
            />
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Performance

export function PerformanceTiles({ line, ix, history }) {
  const made = history.reduce((n, r) => n + r.output, 0);
  const target = history.reduce((n, r) => n + r.target, 0);
  return (
    <div className="ops-tiles">
      <Tile label="OEE, last 4 weeks" value={pct(avg(history.map((r) => r.oee)))} note={`availability ${pct(avg(history.map((r) => r.availability)))} · performance ${pct(avg(history.map((r) => r.performance)))} · quality ${pct(avg(history.map((r) => r.quality)))}`} />
      <Tile label="Output, last 4 weeks" value={`${made} / ${target}`} note="units made / target" warn={made < target} />
      <Tile label="Energy per good unit" value={`${Math.round(avg(history.map((r) => r.energyPerUnit)) ?? 0)} kWh`} note="average, last 4 weeks" />
      <Tile label="Power now" value={`${Math.round(powerNow(ix, line))} kW`} note="the line's work centres, from their states" />
    </div>
  );
}

export function OeeChart({ history, height }) {
  return (
    <LineChart
      labels={history.map((r) => shortDate(r.date))} tickEvery={7} yMax={1} fmt={pct} height={height}
      series={[
        { name: 'OEE', color: SERIES[0], values: history.map((r) => r.oee) },
        { name: 'Availability', color: SERIES[1], values: history.map((r) => r.availability) },
        { name: 'Performance', color: SERIES[2], values: history.map((r) => r.performance) },
        { name: 'Quality', color: SERIES[3], values: history.map((r) => r.quality) },
      ]}
      ariaLabel={`OEE by day over the last 4 weeks, average ${pct(avg(history.map((r) => r.oee)))}`}
    />
  );
}

export function OutputChart({ plan, line, run, ix, history, height }) {
  const week = planWeek(run, ix, line.id, plan.time);
  const made = history.reduce((n, r) => n + r.output, 0);
  const target = history.reduce((n, r) => n + r.target, 0);
  return (
    <BarChart
      tickEvery={7} height={height}
      items={[
        ...history.map((r) => ({ label: shortDate(r.date), value: r.output, target: r.target, note: `${r.rework} reworked, ${r.rejects} rejected, stops ${r.plannedStopMin} min planned / ${r.unplannedStopMin} min breakdown` })),
        ...week.filter((d) => d.output != null).map((d) => ({ label: dayLabel(d.date), value: d.output, target: d.target, partial: d.partial, note: 'this week (live)' })),
      ]}
      ariaLabel={`Units made by day against the target, last 4 weeks and this week: ${made} of ${target} over 4 weeks`}
    />
  );
}

export function EnergyChart({ history, height }) {
  return (
    <LineChart
      labels={history.map((r) => shortDate(r.date))} tickEvery={7} height={height}
      series={[{ name: 'kWh per unit', color: SERIES[0], values: history.map((r) => r.energyPerUnit) }]}
      ariaLabel={`Energy per good unit by day, average ${Math.round(avg(history.map((r) => r.energyPerUnit)) ?? 0)} kWh`}
    />
  );
}

/** Line minutes lost per stop reason over the 4 weeks, largest first; planned and breakdowns told apart. */
export function StopPareto({ ix, history }) {
  const totals = {};
  for (const r of history) for (const [id, min] of Object.entries(r.byReason ?? {})) totals[id] = (totals[id] ?? 0) + min;
  const kind = (id) => (ix.reasons.get(id)?.kind === 'planned' ? 'planned-stop' : 'unplanned-stop');
  const rows = Object.entries(totals).map(([id, value]) => ({
    label: ix.reasons.get(id)?.name ?? id, value, color: STATUS[kind(id)].color, icon: STATUS[kind(id)].icon,
    kind: kind(id) === 'planned-stop' ? 'planned' : 'breakdown',
  }));
  if (!rows.length) return <p className="muted small">No stops in the last 4 weeks.</p>;
  return (
    <RankBars
      rows={rows}
      kinds={[{ name: 'Planned stop', ...STATUS['planned-stop'] }, { name: 'Breakdown', ...STATUS['unplanned-stop'] }]}
      ariaLabel={`Stop minutes by reason over the last 4 weeks: ${rows.sort((a, b) => b.value - a.value).map((r) => `${r.label} ${r.value}`).join(', ')}`}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Quality, stock, demand, safety

export function QualityPanel({ line, ix, factory, history }) {
  const doc = factory.repo.lines[line.id];
  const checks = (ix.doc.qualityChecks ?? []).filter((q) => doc.workCenters.includes(q.workCenterId));
  const made = history.reduce((n, r) => n + r.output, 0);
  const rework = history.reduce((n, r) => n + r.rework, 0);
  const rejects = history.reduce((n, r) => n + r.rejects, 0);
  const nameOf = (id) => factory.data[id]?.name ?? id;
  return (
    <>
      <div className="ops-tiles">
        <Tile label="First-pass yield, last 4 weeks" value={made ? pct((made - rework - rejects) / made) : '—'} note={`${made} units made`} />
        <Tile label="Reworked" value={rework} note="units, last 4 weeks" />
        <Tile label="Rejected" value={rejects} note="units, last 4 weeks" warn={rejects > 0} />
      </div>
      {checks.length ? (
        <table className="ops-table">
          <thead><tr><th>Quality check</th><th>Work centre</th><th className="num">Reject rate</th><th className="num">Rework rate</th><th className="num">Rework time</th></tr></thead>
          <tbody>
            {checks.map((q) => (
              <tr key={q.id}>
                <td>{q.name}</td>
                <td>{nameOf(q.workCenterId)}</td>
                <td className="num">{(q.rejectRate * 100).toFixed(1)} %</td>
                <td className="num">{(q.reworkRate * 100).toFixed(1)} %</td>
                <td className="num">{q.reworkMinutes} min</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted small">No quality checks on this line.</p>}
    </>
  );
}

export function StockPanel({ line, run, ix, factory }) {
  const stock = stockOf(ix, factory.repo.lines[line.id], run.clock);
  if (!stock.length) return <p className="muted small">No stock items for this line.</p>;
  return (
    <>
      <p className="muted small">On hand against the plan week's average daily target ({stock[0].perDay.toFixed(1)} units a day); the band is the minimum to maximum days to hold.</p>
      <BulletChart
        rows={stock.map((s) => ({ label: s.item.name, value: s.cover, min: s.item.minDays, max: s.item.maxDays, state: s.state, text: s.onHand == null ? '' : `${s.onHand} ${s.item.unit}` }))}
        ariaLabel={`Days of cover: ${stock.map((s) => `${s.item.name} ${s.cover?.toFixed(1) ?? 'none'}`).join(', ')}`}
      />
      <div className="chart">
        <div className="legend small">
          {['ok', 'below', 'above'].map((k) => <span key={k}>{LEVEL[k].icon} {LEVEL[k].label}</span>)}
        </div>
      </div>
    </>
  );
}

export function DemandPanel({ plan, line, run, ix, height, tiles = true }) {
  const week = planWeek(run, ix, line.id, plan.time);
  if (!week.some((d) => d.demand != null)) return <p className="muted small">No demand recorded for this line (it feeds the LEAP-1A line, whose demand it follows).</p>;
  let cd = 0;
  let co = 0;
  const cumDemand = week.map((d) => (cd += d.demand ?? 0));
  const cumOut = week.map((d) => (d.output == null ? null : (co += d.output)));
  const due = cumDemand[week.findLastIndex((d) => d.output != null)] ?? 0;
  return (
    <>
      {tiles && (
        <div className="ops-tiles">
          <Tile label="Demand this week" value={cumDemand.at(-1)} note="units, Monday to Sunday" />
          <Tile label="Made so far" value={co} note={`demand to date ${due}`} warn={co < due} />
        </div>
      )}
      <LineChart
        labels={week.map((d) => dayLabel(d.date))} height={height}
        series={[{ name: 'Demand', color: SERIES[1], values: cumDemand }, { name: 'Made', color: SERIES[0], values: cumOut }]}
        ariaLabel={`Cumulative demand against units made this week: demand ${cumDemand.at(-1)}, made so far ${co}`}
      />
    </>
  );
}

export function SafetyPanel({ line, run, ix, factory }) {
  const incidents = (ix.doc.incidents ?? []).filter((i) => !i.lineId || run.membersOf(line.group).includes(i.lineId)).sort((a, b) => b.dayOffset - a.dayOffset);
  const ws = run.clock.weekStart;
  const dayOf = (offset) => new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + offset);
  if (!incidents.length) return <p className="muted small">No incidents recorded.</p>;
  return (
    <table className="ops-table">
      <thead><tr><th>Date</th><th>Kind</th><th>Where</th><th>What happened</th></tr></thead>
      <tbody>
        {incidents.map((i) => (
          <tr key={i.id}>
            <td>{dayOf(i.dayOffset).toLocaleDateString('en-GB')}</td>
            <td>{i.kind}</td>
            <td>{i.lineId ? factory.repo.lines[i.lineId]?.name ?? i.lineId : 'Site'}</td>
            <td>{i.description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The tabs of the Operations window (part 2)

export function BuffersTab(props) {
  return (
    <>
      <p className="muted small">
        Levels now and over the last 12 hours. An incoming buffer is topped up every 4 hours from stores; a buffer between
        steps fills with what the line makes and empties as the next step pulls it. A stop upstream empties the buffers
        after it.
      </p>
      <BufferTable {...props} />
      <BufferCharts {...props} />
    </>
  );
}

export function PerformanceTab(props) {
  const history = useHistory(props.ix, props.run, props.factory, props.line.id);
  return (
    <>
      <PerformanceTiles {...props} history={history} />
      <h3>OEE by day, last 4 weeks</h3>
      <OeeChart history={history} />
      <h3>Output by day: last 4 weeks and this week</h3>
      <OutputChart {...props} history={history} />
      <h3>Stop time by reason, last 4 weeks</h3>
      <StopPareto ix={props.ix} history={history} />
      <h3>Energy per good unit by day (kWh)</h3>
      <EnergyChart history={history} />
    </>
  );
}

export function QualityTab(props) {
  const history = useHistory(props.ix, props.run, props.factory, props.line.id);
  return (
    <>
      <h3>Quality</h3>
      <QualityPanel {...props} history={history} />
      <h3>Stock: days of cover</h3>
      <StockPanel {...props} />
      <h3>Demand this week</h3>
      <DemandPanel {...props} />
      <h3>Safety</h3>
      <SafetyPanel {...props} />
    </>
  );
}
