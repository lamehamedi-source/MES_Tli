// The shift strip (top of the screen, under the line picker): plan time and shift, and per line shown the shift's
// output against its target, ahead or behind, the forecast, and the state of each work centre; days without an
// injury. Sample data: the plan run of the operations data (src/operations/planRun.js).
import { useLive, useUi } from '../state/store.js';
import { useOperations } from '../state/operations.js';
import { daysWithout } from '../operations/opsModel.js';
import { STATUS, planTime, statusText } from '../operations/status.js';

const left = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

/** Ahead (+) or behind (−) the target's pace so far. */
export const paceOf = (l) => l.output - Math.floor(l.target * l.elapsed);

export function ShiftStrip() {
  const plan = useLive((s) => s.plan);
  const factory = useUi((s) => s.factory);
  const ix = useOperations((s) => s.ix);
  if (!plan || !factory?.plan) return null;
  const nameOf = (id) => factory.data[id]?.name ?? id;
  const safe = ix ? daysWithout(ix, ['first-aid', 'lost-time'], null, factory.plan.clock, new Date(plan.time)) : null;
  const open = (lineId) => useUi.setState({ opsOpen: { tab: 'shift', lineId } });
  return (
    <div className="shift-strip" role="region" aria-label="Shift progress (sample data)">
      <div className="ss-clock">
        <b>{planTime(plan.time)}</b>
        <span className="muted small">{plan.shift ? `${plan.shift.name} · ${left(plan.shift.end - plan.time)} left` : 'No shift'}</span>
      </div>
      {plan.lines.map((l) => {
        const pace = paceOf(l);
        return (
          <button key={l.id} className="ss-line" onClick={() => open(l.id)} title={`${l.name}: open the shift details`}>
            <span className="ss-name">{l.name}</span>
            <span className="ss-count"><b>{l.output}</b><span className="muted"> / {l.target}</span></span>
            <span className="ss-bar" aria-hidden>
              <span style={{ width: `${l.target ? Math.min(100, (100 * l.output) / l.target) : 0}%` }} />
              <i style={{ left: `${Math.min(100, l.elapsed * 100)}%` }} />
            </span>
            <span className={`ss-pace ${pace < 0 ? 'behind' : ''}`}>{!plan.shift ? '' : pace < 0 ? `▼ ${-pace} behind` : pace > 0 ? `▲ ${pace} ahead` : '● on pace'}</span>
            <span className="muted small">forecast {l.forecast}</span>
            <span className="ss-wcs">
              {Object.entries(l.states).map(([wc, s]) => (
                <span key={wc} className="ss-wc" style={{ background: STATUS[s.state].color }} title={`${nameOf(wc)}: ${statusText(s, nameOf)}`}>
                  {STATUS[s.state].icon}
                </span>
              ))}
            </span>
          </button>
        );
      })}
      {safe != null && <div className="ss-safe" title="Days without a first-aid or lost-time injury (sample data)"><b>{safe}</b><span className="muted small"> days without injury</span></div>}
      <span className="badge">SAMPLE DATA</span>
    </div>
  );
}

