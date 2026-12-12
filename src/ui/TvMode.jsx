// TV mode (sample data): the dashboard for a screen on the shop floor. Full screen, large type, no scrolling: a fixed
// 1920 × 1080 page scaled to the screen. The pages turn by themselves: the site overview, then each line.
// URL: ?view=tv, ?rotate=<seconds> (time per page, default 20), ?tvline=<line id> (stay on one line).
// Keys: Space pauses, ← → change page, Esc goes back to the dashboard. The screen is kept awake while it shows.
import { useEffect, useReducer, useRef, useState } from 'react';
import { useUi, setPage } from '../state/store.js';
import { bufferLevel, bufferState } from '../operations/figures.js';
import { STATUS, planTime, statusText } from '../operations/status.js';
import { useSiteData, LineCard, OeeCompare, StopTimeline } from './Dashboard.jsx';
import { HourChart } from './OperationsWindow.jsx';
import { paceOf } from './ShiftStrip.jsx';
import { Tile, LevelBadge } from './opsCharts.jsx';
import { pct, avg, StopPareto, DemandPanel, OeeChart } from './opsPanels.jsx';

const W = 1920;
const H = 1080;
const left = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

/** Open TV mode (from a click: the browser then also allows full screen). */
export function openTv() {
  setPage('tv');
  document.documentElement.requestFullscreen?.().catch(() => {}); // not allowed everywhere (e.g. in a frame): TV mode works without it
}

function leaveTv() {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  setPage('dashboard');
}

export function TvMode() {
  const page = useUi((s) => s.page);
  return page === 'tv' ? <TvScreen /> : null;
}

// the page shown and the seconds it has shown
function turn(st, a) {
  if (a.type === 'tick') return st.elapsed + a.dt >= a.rotate ? { index: (st.index + 1) % a.count, elapsed: 0 } : { ...st, elapsed: st.elapsed + a.dt };
  if (a.type === 'step') return { index: (st.index + a.by + a.count) % a.count, elapsed: 0 };
  return st;
}

function TvScreen() {
  const siteName = useUi((s) => s.siteName);
  const { factory, run, ix, ids, histories, plan, safe } = useSiteData();
  const params = new URLSearchParams(location.search);
  const rotate = Math.min(600, Math.max(5, Number(params.get('rotate')) || 20));
  const fixed = params.get('tvline');
  const pages = fixed && ids.includes(fixed) ? [fixed] : ['overview', ...ids];
  const [{ index, elapsed }, dispatch] = useReducer(turn, { index: 0, elapsed: 0 });
  const [paused, setPaused] = useState(false);
  const [scale, setScale] = useState(1);
  const [pointer, setPointer] = useState(true);
  const count = useRef(pages.length);
  count.current = pages.length;

  // turn the pages
  useEffect(() => {
    if (paused) return undefined;
    let last = performance.now(); // real time, so a busy browser doesn't stretch the pages
    const id = setInterval(() => {
      const now = performance.now();
      dispatch({ type: 'tick', dt: Math.min(2, (now - last) / 1000), rotate, count: count.current });
      last = now;
    }, 250);
    return () => clearInterval(id);
  }, [paused, rotate]);

  // keys, the scale to the screen, the pointer hidden when still
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === ' ') { e.preventDefault(); setPaused((p) => !p); }
      else if (e.key === 'ArrowRight') dispatch({ type: 'step', by: 1, count: count.current });
      else if (e.key === 'ArrowLeft') dispatch({ type: 'step', by: -1, count: count.current });
      else if (e.key === 'Escape') leaveTv();
    };
    const fit = () => setScale(Math.min(innerWidth / W, innerHeight / H));
    let hide = setTimeout(() => setPointer(false), 3000);
    const onMove = () => { setPointer(true); clearTimeout(hide); hide = setTimeout(() => setPointer(false), 3000); };
    fit();
    addEventListener('keydown', onKey);
    addEventListener('resize', fit);
    addEventListener('pointermove', onMove);
    return () => { removeEventListener('keydown', onKey); removeEventListener('resize', fit); removeEventListener('pointermove', onMove); clearTimeout(hide); };
  }, []);

  // keep the screen awake (asked again when the page comes back into view)
  useEffect(() => {
    let lock = null;
    let gone = false;
    const ask = () => {
      if (document.visibilityState !== 'visible' || !navigator.wakeLock) return;
      navigator.wakeLock.request('screen').then((l) => { if (gone) l.release(); else lock = l; }).catch(() => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}); };
  }, []);

  const pageId = pages[index % pages.length];
  const line = plan?.lines.find((l) => l.id === pageId);
  const title = !plan ? 'Loading…' : pageId === 'overview' ? 'Site overview' : line?.name ?? pageId;

  return (
    <div className={`tv ${pointer ? '' : 'no-pointer'}`} role="region" aria-label="TV mode (sample data)">
      <div className="tv-stage" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})` }}>
        <header className="tv-head">
          <span className="tv-site">{siteName || 'Factory'}</span>
          <strong className="tv-title">{title}</strong>
          {plan && <span className="tv-clock"><b>{planTime(plan.time)}</b> {plan.shift ? `${plan.shift.name} · ${left(plan.shift.end - plan.time)} left` : 'No shift'}</span>}
          {safe != null && <span className="tv-safe"><b>{safe}</b> days without injury</span>}
          <span className="badge">SAMPLE DATA</span>
          <span className="tv-dots" aria-label={`Page ${index + 1} of ${pages.length}`}>
            {pages.map((p, i) => <i key={p} className={i === index ? 'on' : ''} />)}
          </span>
          {paused && <span className="tv-paused">❚❚ Paused</span>}
        </header>
        <div className="tv-progress" aria-hidden><span style={{ width: `${pages.length > 1 ? (100 * elapsed) / rotate : 100}%` }} /></div>
        <main className="tv-main">
          {!plan ? <p className="muted">Loading the operations data…</p>
            : pageId === 'overview' ? <TvOverview plan={plan} ids={ids} histories={histories} ix={ix} factory={factory} />
              : line ? <TvLine plan={plan} line={line} run={run} ix={ix} factory={factory} history={histories[line.id] ?? []} /> : null}
        </main>
        <footer className="tv-foot">Space: pause · ← →: page · Esc: dashboard · {rotate} s a page</footer>
      </div>
    </div>
  );
}

function TvOverview({ plan, ids, histories, ix, factory }) {
  return (
    <div className="tv-overview">
      <div className="tv-cards">
        {plan.lines.map((l) => <LineCard key={l.id} l={l} shift={plan.shift} history={histories[l.id] ?? []} ix={ix} factory={factory} />)}
      </div>
      <section className="tv-panel">
        <h3>OEE by day, the lines compared (last 4 weeks)</h3>
        <OeeCompare ids={ids} histories={histories} factory={factory} />
      </section>
    </div>
  );
}

function TvLine({ plan, line, run, ix, factory, history }) {
  const pace = paceOf(line);
  const nameOf = (id) => factory.data[id]?.name ?? id;
  const buffers = (ix.doc.buffers ?? []).filter((b) => run.membersOf(line.group).includes(b.lineId));
  const hasDemand = (ix.doc.demand ?? []).some((d) => d.lineId === line.id);
  const props = { plan, line, run, ix, factory };
  return (
    <div className="tv-line">
      <div className="tv-tiles">
        <Tile label="Output this shift" value={`${line.output} / ${line.target}`} note="units / target" />
        <Tile label="Pace" value={!plan.shift ? '—' : pace < 0 ? `▼ ${-pace}` : pace > 0 ? `▲ ${pace}` : '● 0'} note={pace < 0 ? 'behind' : pace > 0 ? 'ahead' : 'on pace'} warn={pace < 0} />
        <Tile label="Forecast" value={line.forecast} note="by the shift end" />
        <Tile label="OEE, 4 weeks" value={pct(avg(history.map((r) => r.oee)))} note="average" />
        <div className="ops-tile tv-wcs">
          <span className="muted small">Work centres</span>
          <span className="ss-wcs">
            {Object.entries(line.states).map(([wc, s]) => (
              <span key={wc} className="ss-wc" style={{ background: STATUS[s.state].color }} title={`${nameOf(wc)}: ${statusText(s, nameOf)}`}>{STATUS[s.state].icon}</span>
            ))}
          </span>
          <span className="muted small">{Object.values(line.states).filter((s) => s.state === 'running').length} of {Object.keys(line.states).length} running</span>
        </div>
        {buffers.map((b) => {
          const level = bufferLevel(run, b, plan.time);
          return (
            <div key={b.id} className="ops-tile">
              <span className="muted small">{b.name}{run.membersOf(line.group).length > 1 ? ` · ${factory.repo.lines[b.lineId]?.name ?? b.lineId}` : ''}</span>
              <b>{level} <span className="muted small">/ {b.capacity} {b.unit}</span></b>
              <LevelBadge state={bufferState(b, level)} />
            </div>
          );
        })}
      </div>
      <div className="tv-grid">
        <section className="tv-panel"><h3>Output by hour, this shift</h3>{plan.shift ? <HourChart line={line} shift={plan.shift} /> : <p className="muted">No shift is running.</p>}</section>
        <section className="tv-panel"><h3>Stops this shift</h3>{plan.shift ? <StopTimeline {...props} own /> : <p className="muted">No shift is running.</p>}</section>
        <section className="tv-panel"><h3>Stop time by reason, last 4 weeks</h3><StopPareto ix={ix} history={history} /></section>
        {hasDemand
          ? <section className="tv-panel"><h3>Demand this week: cumulative</h3><DemandPanel {...props} tiles={false} /></section>
          : <section className="tv-panel"><h3>OEE by day, last 4 weeks</h3><OeeChart history={history} /></section>}
      </div>
    </div>
  );
}
