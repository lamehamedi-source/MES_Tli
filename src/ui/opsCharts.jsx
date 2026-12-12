// Shared pieces of the Operations window: tiles, state badges and small SVG charts (line chart with a crosshair
// tooltip and end labels, bars against target ticks, bullet bars). Colours: the categorical palette (dark) of the chart
// guidelines, checked on the window's surface; status colours always come with an icon and a label.
import { useState } from 'react';
import { STATUS } from '../operations/status.js';

export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05']; // categorical slots 1–4 (dark), in this order
export const AXIS = '#3a424d';
export const INK = '#c9d3de';
export const MUTED = '#8b96a3';
export const SURFACE = '#14181e';
// states of buffers and stock (status palette: good, warning, serious, critical)
export const LEVEL = {
  ok: { color: '#0aac23', icon: '✓', label: 'OK' },
  low: { color: '#fbb315', icon: '▼', label: 'Under target' },
  full: { color: '#f18a59', icon: '■', label: 'Full: blocks the step before' },
  empty: { color: '#dc3c3d', icon: '✕', label: 'Empty: starves the next step' },
  below: { color: '#dc3c3d', icon: '▼', label: 'Under the minimum' },
  above: { color: '#fbb315', icon: '▲', label: 'Over the maximum' },
};

export const Tile = ({ label, value, note, warn }) => (
  <div className="ops-tile"><span className="muted small">{label}</span><b className={warn ? 'warn' : ''}>{value}</b><span className="muted small">{note}</span></div>
);

export const StateBadge = ({ s }) => (
  <span className="state-badge" style={{ borderColor: STATUS[s.state].color }}>
    <i style={{ background: STATUS[s.state].color }}>{STATUS[s.state].icon}</i>{STATUS[s.state].label}
  </span>
);

export const LevelBadge = ({ state }) => (
  <span className="state-badge" style={{ borderColor: LEVEL[state].color }}>
    <i style={{ background: LEVEL[state].color }}>{LEVEL[state].icon}</i>{LEVEL[state].label}
  </span>
);

export const Legend = ({ items }) => (
  <div className="legend small">
    {items.map((it) => <span key={it.name}><i className={it.kind ?? ''} style={it.color ? { background: it.color } : undefined} />{it.name}</span>)}
  </div>
);

const niceMax = (v) => { if (v <= 1) return 1; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };

/**
 * Lines over categories: labels (x), series [{ name, color, values, dash }], one y axis from 0 (yMax, fmt for ticks
 * and values). Each series is named at its end (≤ 4 series), and a crosshair shows every series at the hovered x.
 */
export function LineChart({ labels, series, yMax, fmt = (v) => String(v), height = 200, ariaLabel, tickEvery = 1 }) {
  const [hover, setHover] = useState(null);
  const W = 720;
  const H = height;
  const m = { l: 44, r: 136, t: 12, b: 26 };
  const n = labels.length;
  const top = yMax ?? niceMax(Math.max(1, ...series.flatMap((s) => s.values.filter((v) => v != null))));
  const x = (i) => m.l + (n > 1 ? (i / (n - 1)) * (W - m.l - m.r) : 0);
  const y = (v) => H - m.b - (v / top) * (H - m.t - m.b);
  // whole-number ticks for small counts (units, levels), quarters otherwise
  const ticks = top <= 6 && Number.isInteger(top) ? Array.from({ length: top + 1 }, (_, i) => i) : [0, 0.25, 0.5, 0.75, 1].map((k) => k * top);
  const path = (vals) => {
    let d = '';
    vals.forEach((v, i) => { if (v == null) return; d += `${d && vals[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
    return d;
  };
  // end labels, nudged apart
  const ends = series.map((s) => { const i = s.values.findLastIndex((v) => v != null); return { s, i, v: s.values[i], ly: i < 0 ? 0 : y(s.values[i]) }; }).filter((e) => e.i >= 0).sort((a, b) => a.ly - b.ly);
  for (let k = 1; k < ends.length; k++) if (ends[k].ly - ends[k - 1].ly < 13) ends[k].ly = ends[k - 1].ly + 13;
  return (
    <div className="chart">
      {series.length > 1 && <Legend items={series.map((s) => ({ name: s.name, color: s.color, kind: s.dash ? 'dash' : undefined }))} />}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke={AXIS} strokeWidth={v ? 0.5 : 1} />
            <text x={m.l - 6} y={y(v) + 4} textAnchor="end" fill={MUTED} fontSize="11">{fmt(v)}</text>
          </g>
        ))}
        {labels.map((l, i) => (i % tickEvery === 0 || i === n - 1) && (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fill={MUTED} fontSize="11">{l}</text>
        ))}
        {series.map((s) => <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ? '5 4' : undefined} strokeLinejoin="round" />)}
        {ends.map((e) => (
          <text key={e.s.name} x={x(e.i) + 8} y={e.ly + 4} fill={INK} fontSize="11">{e.s.name} {fmt(e.v)}</text>
        ))}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={H - m.b} stroke={MUTED} strokeWidth="1" />}
        {hover != null && series.map((s) => s.values[hover] != null && (
          <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r="4" fill={s.color} stroke={SURFACE} strokeWidth="2" />
        ))}
        {labels.map((_, i) => (
          <rect key={i} x={x(i) - (W - m.l - m.r) / Math.max(1, n - 1) / 2} y={m.t} width={(W - m.l - m.r) / Math.max(1, n - 1)} height={H - m.t - m.b} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover != null && (
        <div className="tip small">
          <b>{labels[hover]}</b>{series.map((s) => <span key={s.name}> · {s.name} {s.values[hover] == null ? '—' : fmt(s.values[hover])}</span>)}
        </div>
      )}
    </div>
  );
}

/**
 * Bars per category against a target tick: items [{ label, value, target, partial, note }]. Partial bars (a day in
 * progress) are drawn lighter. One series: no legend needed beyond the target tick.
 */
export function BarChart({ items, color = SERIES[0], height = 190, ariaLabel, tickEvery = 1, valueName = 'Units', targetName = 'Target' }) {
  const [hover, setHover] = useState(null);
  const W = 720;
  const H = height;
  const m = { l: 34, r: 12, t: 12, b: 26 };
  const n = items.length;
  const top = niceMax(Math.max(1, ...items.map((it) => Math.max(it.value ?? 0, it.target ?? 0))));
  const band = (W - m.l - m.r) / n;
  const bw = Math.max(3, Math.min(26, band - 2));
  const x = (i) => m.l + i * band + (band - bw) / 2;
  const y = (v) => H - m.b - (v / top) * (H - m.t - m.b);
  const ticks = [0, 0.5, 1].map((k) => Math.round(k * top));
  return (
    <div className="chart">
      <Legend items={[{ name: valueName, color }, { name: targetName, kind: 'tick' }, ...(items.some((it) => it.partial) ? [{ name: 'Today so far', color, kind: 'partial' }] : [])]} />
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke={AXIS} strokeWidth={v ? 0.5 : 1} />
            <text x={m.l - 6} y={y(v) + 4} textAnchor="end" fill={MUTED} fontSize="11">{v}</text>
          </g>
        ))}
        {items.map((it, i) => (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={m.l + i * band} y={m.t} width={band} height={H - m.t - m.b} fill={hover === i ? '#ffffff10' : 'transparent'} />
            {it.value != null && it.value > 0 && (
              <path d={`M${x(i)},${y(0)}V${y(it.value) + 4}q0,-4 4,-4h${bw - 8}q4,0 4,4V${y(0)}Z`} fill={color} opacity={it.partial ? 0.45 : 1} />
            )}
            {it.target != null && it.target > 0 && <line x1={x(i) - 2} x2={x(i) + bw + 2} y1={y(it.target)} y2={y(it.target)} stroke={INK} strokeWidth="2" />}
            {(i % tickEvery === 0 || i === n - 1) && <text x={x(i) + bw / 2} y={H - 8} textAnchor="middle" fill={MUTED} fontSize="11">{it.label}</text>}
          </g>
        ))}
      </svg>
      {hover != null && (
        <div className="tip small">
          <b>{items[hover].label}</b> · {valueName.toLowerCase()} {items[hover].value ?? '—'}{items[hover].partial ? ' (so far)' : ''} · {targetName.toLowerCase()} {items[hover].target ?? '—'}
          {items[hover].note ? ` · ${items[hover].note}` : ''}
        </div>
      )}
    </div>
  );
}

/**
 * Bullet bars: rows [{ label, value, min, max, state, text }] on one scale from 0: the bar is the value, the band
 * the range from min to max. The value is written next to each bar.
 */
export function BulletChart({ rows, unit = 'days', ariaLabel }) {
  const W = 720;
  const rowH = 26;
  const m = { l: 230, r: 150, t: 6, b: 22 };
  const H = m.t + rows.length * rowH + m.b;
  const top = niceMax(Math.max(1, ...rows.map((r) => Math.max(r.value ?? 0, r.max ?? 0) * 1.1)));
  const x = (v) => m.l + (Math.min(v, top) / top) * (W - m.l - m.r);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => k * top);
  return (
    <div className="chart">
      <Legend items={[{ name: `Days of cover`, color: SERIES[0] }, { name: 'Minimum to maximum', kind: 'band' }]} />
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={m.t} y2={H - m.b} stroke={AXIS} strokeWidth="0.5" />
            <text x={x(v)} y={H - 6} textAnchor="middle" fill={MUTED} fontSize="11">{+v.toFixed(1)}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const cy = m.t + i * rowH;
          return (
            <g key={r.label}>
              <text x={m.l - 8} y={cy + rowH / 2 + 4} textAnchor="end" fill={INK} fontSize="11">{r.label.length > 36 ? `${r.label.slice(0, 35)}…` : r.label}</text>
              {r.min != null && r.max != null && <rect x={x(r.min)} y={cy + 4} width={x(r.max) - x(r.min)} height={rowH - 8} rx="3" fill="#ffffff14" stroke="#ffffff30" />}
              {r.value != null && <rect x={m.l} y={cy + 9} width={Math.max(2, x(r.value) - m.l)} height={rowH - 18} rx="3" fill={SERIES[0]} />}
              <text x={W - m.r + 8} y={cy + rowH / 2 + 4} fill={INK} fontSize="11">
                {r.state && LEVEL[r.state] ? `${LEVEL[r.state].icon} ` : ''}{r.value == null ? '—' : `${r.value.toFixed(1)} ${unit}`}{r.text ? ` · ${r.text}` : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Ranked horizontal bars, largest first (a Pareto of losses): rows [{ label, value, color, icon, kind }], one scale
 * from 0; the value and the running share of the total are written next to each bar. Colour marks the kind (with its
 * icon and a legend), never the rank.
 */
export function RankBars({ rows, unit = 'min', kinds = [], ariaLabel }) {
  const [hover, setHover] = useState(null);
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((n, r) => n + r.value, 0);
  const W = 720;
  const rowH = 24;
  const m = { l: 200, r: 150, t: 4, b: 20 };
  const H = m.t + sorted.length * rowH + m.b;
  const top = niceMax(Math.max(1, ...sorted.map((r) => r.value)));
  const x = (v) => m.l + (v / top) * (W - m.l - m.r);
  let run = 0;
  return (
    <div className="chart">
      {kinds.length > 0 && <Legend items={kinds.map((k) => ({ name: `${k.icon} ${k.name}`, color: k.color }))} />}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((k) => (
          <g key={k}>
            <line x1={x(k * top)} x2={x(k * top)} y1={m.t} y2={H - m.b} stroke={AXIS} strokeWidth="0.5" />
            <text x={x(k * top)} y={H - 5} textAnchor="middle" fill={MUTED} fontSize="11">{Math.round(k * top)}</text>
          </g>
        ))}
        {sorted.map((r, i) => {
          run += r.value;
          const cy = m.t + i * rowH;
          return (
            <g key={r.label} onMouseEnter={() => setHover(i)}>
              <rect x={0} y={cy} width={W} height={rowH} fill={hover === i ? '#ffffff10' : 'transparent'} />
              <text x={m.l - 8} y={cy + rowH / 2 + 4} textAnchor="end" fill={INK} fontSize="11">{r.icon ? `${r.icon} ` : ''}{r.label}</text>
              <path d={`M${m.l},${cy + 5}H${Math.max(m.l + 4, x(r.value)) - 4}q4,0 4,4V${cy + rowH - 9}q0,4 -4,4H${m.l}Z`} fill={r.color ?? SERIES[0]} />
              <text x={W - m.r + 8} y={cy + rowH / 2 + 4} fill={INK} fontSize="11">{r.value.toLocaleString('en-GB')} {unit} · {Math.round((100 * run) / total)} % cumulative</text>
            </g>
          );
        })}
      </svg>
      {hover != null && (
        <div className="tip small"><b>{sorted[hover].label}</b> · {sorted[hover].value.toLocaleString('en-GB')} {unit} · {Math.round((100 * sorted[hover].value) / total)} % of all stop time{sorted[hover].kind ? ` · ${sorted[hover].kind}` : ''}</div>
      )}
    </div>
  );
}
