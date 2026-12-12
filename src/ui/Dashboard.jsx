// The dashboard (sample data): a full-screen page over the 3D view (which keeps running behind it), with all the
// operations charts in one place. The site overview has one card per line (shift output, pace, forecast, OEE, power,
// work-centre states) and the OEE of the lines side by side; below, every panel for the line chosen. Opened with the
// "Dashboard" switch in the toolbar, or ?view=dashboard in the URL.
import { useMemo, useState } from 'react';
import { useLive, useUi, setPage } from '../state/store.js';
import { useOperations } from '../state/operations.js';
import { lineHistory, daysWithout } from '../operations/opsModel.js';
import { powerNow } from '../operations/figures.js';
import { STATUS, planTime, hhmm, statusText } from '../operations/status.js';
import { paceOf } from './ShiftStrip.jsx';
import { openTv } from './TvMode.jsx';
import { HourChart, Timeline } from './OperationsWindow.jsx';
import { LineChart, SERIES } from './opsCharts.jsx';
import {
  pct, avg, BufferTable, BufferCharts, PerformanceTiles, OeeChart, OutputChart, EnergyChart, StopPareto, QualityPanel,
  StockPanel, DemandPanel, SafetyPanel,
} from './opsPanels.jsx';

const left = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const shortDate = (iso) => { const [, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}`; };

/**
 * The figures the dashboard and TV mode show: the lines of the site (in its order), their plan view now and their
 * 4-week histories. plan is null until the operations data and the factory are loaded.
 */
export function useSiteData() {
  const factory = useUi((s) => s.factory);
  const choices = useUi((s) => s.lineChoices);
  const lineTime = useLive((s) => s.lineTime);
  const { storage, ix } = useOperations();
  const run = factory?.plan;
  const ids = useMemo(() => choices.filter((c) => c.type !== 'all' && factory?.repo.lines[c.id]).map((c) => c.id), [choices, factory]);
  // the 4-week history of every line (computed once per data set)
  const histories = useMemo(() => (run && ix ? Object.fromEntries(ids.map((id) => [id, lineHistory(ix, id, factory.repo.lines[id].workCenters, run.clock)])) : {}), [ids, ix, run, factory]);
  const plan = run && ix ? run.snapshot(lineTime, ids) : null;
  const safe = plan ? daysWithout(ix, ['first-aid', 'lost-time'], null, run.clock, new Date(plan.time)) : null;
  return { factory, run, ix, storage, ids, histories, plan, safe };
}

export function Dashboard() {
  const page = useUi((s) => s.page);
  const selection = useUi((s) => s.lineSelection);
  const siteName = useUi((s) => s.siteName);
  const { factory, run, ix, storage, ids, histories, plan, safe } = useSiteData();
  const [chosen, setChosen] = useState(null);

  if (page !== 'dashboard') return null;
  if (!plan) {
    return <div className="dashboard"><header><strong>Dashboard</strong><span className="muted">Loading the operations data…</span><button onClick={() => setPage('3d')}>3D view</button></header></div>;
  }
  const lineId = chosen ?? (ids.includes(selection) ? selection : ids[0]);
  const line = plan.lines.find((l) => l.id === lineId) ?? plan.lines[0];
  const history = histories[line.id] ?? [];
  const props = { plan, line, run, ix, factory };

  return (
    <div className="dashboard" role="region" aria-label="Operations dashboard (sample data)">
      <header>
        <strong>{siteName || 'Factory'} · Dashboard</strong>
        <span className="dash-clock"><b>{planTime(plan.time)}</b> <span className="muted">{plan.shift ? `${plan.shift.name} · ${left(plan.shift.end - plan.time)} left` : 'No shift'}</span></span>
        <span className="dash-safe"><b>{safe}</b> <span className="muted">days without injury</span></span>
        <span className="muted small grow">sample data · {storage === 'database' ? 'from the database' : 'from the exported file'}</span>
        <span className="badge">SAMPLE DATA</span>
        <button onClick={() => openTv()} title="Full screen, large type, the pages turn by themselves (Esc: back)">TV mode</button>
        <button onClick={() => setPage('3d')} title="Back to the 3D factory">3D view</button>
      </header>
      <div className="dash-body">
        <section className="dash-overview" aria-label="Site overview">
          <div className="dash-cards">
          {plan.lines.map((l) => (
            <LineCard key={l.id} l={l} shift={plan.shift} history={histories[l.id] ?? []} ix={ix} factory={factory} on={l.id === line.id} onClick={() => setChosen(l.id)} />
          ))}
          </div>
          <div className="dash-panel">
            <h3>OEE by day, the lines compared (last 4 weeks)</h3>
            <OeeCompare ids={ids} histories={histories} factory={factory} />
          </div>
        </section>

        <h2 className="dash-title">{line.name}</h2>
        <PerformanceTiles {...props} history={history} />
        <div className="dash-grid">
          <Panel title="Output by hour, this shift">
            {plan.shift ? <HourChart line={line} shift={plan.shift} /> : <p className="muted small">No shift is running.</p>}
          </Panel>
          <Panel title="Stops this shift">
            {plan.shift ? <StopTimeline {...props} /> : <p className="muted small">No shift is running.</p>}
          </Panel>
          <Panel title="Output by day: last 4 weeks and this week"><OutputChart {...props} history={history} height={190} /></Panel>
          <Panel title="OEE by day, last 4 weeks"><OeeChart history={history} height={190} /></Panel>
          <Panel title="Stop time by reason, last 4 weeks"><StopPareto ix={ix} history={history} /></Panel>
          <Panel title="Energy per good unit by day (kWh)"><EnergyChart history={history} height={170} /></Panel>
          <Panel title="Buffers" wide><BufferTable {...props} /><BufferCharts {...props} height={150} /></Panel>
          <Panel title="Demand this week"><DemandPanel {...props} height={170} /></Panel>
          <Panel title="Stock: days of cover"><StockPanel {...props} /></Panel>
          <Panel title="Quality, last 4 weeks"><QualityPanel {...props} history={history} /></Panel>
          <Panel title="Safety"><SafetyPanel {...props} /></Panel>
        </div>
      </div>
    </div>
  );
}

/** A line's card: units this shift against the target, pace, forecast, OEE over 4 weeks, power now, work-centre states. */
export function LineCard({ l, shift, history, ix, factory, on, onClick }) {
  const pace = paceOf(l);
  const nameOf = (id) => factory.data[id]?.name ?? id;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={`dash-card ${on ? 'on' : ''}`} aria-pressed={onClick ? !!on : undefined} onClick={onClick} title={onClick ? `${l.name}: show its details below` : undefined}>
      <span className="dash-card-name">{l.name}</span>
      <span className="dash-card-count"><b>{l.output}</b><span className="muted"> / {l.target} this shift</span></span>
      <span className="ss-bar" aria-hidden>
        <span style={{ width: `${l.target ? Math.min(100, (100 * l.output) / l.target) : 0}%` }} />
        <i style={{ left: `${Math.min(100, l.elapsed * 100)}%` }} />
      </span>
      <span className="dash-card-figs">
        <span className={pace < 0 ? 'warn' : ''}>{!shift ? '—' : pace < 0 ? `▼ ${-pace} behind` : pace > 0 ? `▲ ${pace} ahead` : '● on pace'}</span>
        <span>forecast <b>{l.forecast}</b></span>
        <span>OEE <b>{pct(avg(history.map((r) => r.oee)))}</b> <span className="muted">4 wk</span></span>
        <span><b>{Math.round(powerNow(ix, l))}</b> kW</span>
      </span>
      <span className="ss-wcs">
        {Object.entries(l.states).map(([wc, s]) => (
          <span key={wc} className="ss-wc" style={{ background: STATUS[s.state].color }} title={`${nameOf(wc)}: ${statusText(s, nameOf)}`}>{STATUS[s.state].icon}</span>
        ))}
      </span>
    </Tag>
  );
}

const Panel = ({ title, wide, children }) => (
  <section className={`dash-panel ${wide ? 'wide' : ''}`}><h3>{title}</h3>{children}</section>
);

export function StopTimeline({ plan, line, run, factory, own = false }) {
  const shift = plan.shift;
  const stops = run.stopsOfGroup(line.group, shift.start, shift.end).filter((s) => s.planned || s.a <= plan.time);
  return (
    <>
      <p className="muted small">{hhmm(shift.start)}–{hhmm(shift.end)} · planned stops for the whole shift, breakdowns once they happen.</p>
      <Timeline stops={stops} shift={shift} now={plan.time} members={run.membersOf(line.group)} run={run} factory={factory} edited={null} own={own ? line.id : null} />
    </>
  );
}

/** The daily OEE of each line, one series per line (fixed colour order, the lines in the site's order). */
export function OeeCompare({ ids, histories, factory }) {
  const first = histories[ids[0]] ?? [];
  if (!first.length) return <p className="muted small">No history.</p>;
  const series = ids.slice(0, SERIES.length).map((id, i) => ({ name: (factory.repo.lines[id]?.name ?? id).replace(/ (assembly|line)$/, ''), color: SERIES[i], values: (histories[id] ?? []).map((r) => r.oee) }));
  return (
    <LineChart
      labels={first.map((r) => shortDate(r.date))} tickEvery={7} yMax={1} fmt={pct} height={210} series={series}
      ariaLabel={`OEE by day over the last 4 weeks: ${series.map((s) => `${s.name} average ${pct(avg(s.values))}`).join(', ')}`}
    />
  );
}
