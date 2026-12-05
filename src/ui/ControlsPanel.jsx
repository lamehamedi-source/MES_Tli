// Scene controls (replaces the lil-gui panel): engine, views, display, lines, components, live data.
import { useMemo, useState } from 'react';
import { useLive, useTags, useUi } from '../state/store.js';
import { listPackages } from '../catalog/index.js';

const pct = (x) => `${Math.round(x * 100)} %`;
const ENGINE_STATE = { off: 'Off', starting: 'Starting…', running: 'Running', stopping: 'Shutting down…' };

function Section({ title, children, open: initial = true }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="sec">
      <button className="sec-head" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '▾' : '▸'} {title}</button>
      {open && <div className="sec-body">{children}</div>}
    </section>
  );
}

function Toggle({ k, label }) {
  const value = useUi((s) => s.settings[k]);
  const factory = useUi((s) => s.factory);
  return (
    <label className="row toggle">
      <input type="checkbox" checked={value} onChange={(e) => {
        useUi.setState((s) => ({ settings: { ...s.settings, [k]: e.target.checked } }));
        factory?.actions.set(k, e.target.checked);
      }} />
      {label}
    </label>
  );
}

export function ControlsPanel() {
  const factory = useUi((s) => s.factory);
  const view = useUi((s) => s.view);
  const throttle = useUi((s) => s.settings.throttle);
  const afpSpeed = useUi((s) => s.afpSpeed);
  const labels = useUi((s) => s.labels);
  const selectedId = useUi((s) => s.selectedId);
  const engine = useLive((s) => s.engine);
  const takt = useLive((s) => s.takt);
  const mqtt = useTags((s) => s.mqtt);
  const [collapsed, setCollapsed] = useState(innerWidth < 700);

  const components = useMemo(() => (factory
    ? [...factory.components.keys()].map((id) => [id, factory.data[id]?.name ?? id]).sort((a, b) => a[1].localeCompare(b[1]))
    : []), [factory]);
  const instanceCount = useMemo(() => {
    const n = {};
    if (factory) for (const a of factory.assets.instances.values()) n[a.packageId] = (n[a.packageId] ?? 0) + 1;
    return n;
  }, [factory]);
  if (!factory) return null;

  return (
    <aside className={`panel right ${collapsed ? 'collapsed' : ''}`}>
      <button className="panel-title" onClick={() => setCollapsed(!collapsed)}>Smart Factory {collapsed ? '▸' : '▾'}</button>
      {!collapsed && (
        <div className="panel-body">
          <Section title="Showcase engine">
            <div className="row btns">
              <button onClick={factory.actions.start}>▶ Start</button>
              <button onClick={factory.actions.stop}>■ Shut down</button>
            </div>
            <label className="row">Throttle
              <input type="range" min="0" max="1" step="0.01" value={throttle} onChange={(e) => {
                const v = Number(e.target.value);
                useUi.setState((s) => ({ settings: { ...s.settings, throttle: v } }));
                factory.actions.set('throttle', v);
              }} />
            </label>
            <div className="row kv"><span>Status</span><b>{ENGINE_STATE[engine.state]}</b></div>
            <div className="row kv"><span>N1 / N2</span><b>{pct(engine.n1)} / {pct(engine.n2)}</b></div>
            <Toggle k="cutaway" label="Cutaway" />
            <Toggle k="airflow" label="Airflow" />
          </Section>
          <Section title="View">
            <select value={view} onChange={(e) => { useUi.setState({ view: e.target.value }); factory.actions.flyTo(e.target.value); }}>
              {Object.entries(factory.views).map(([id, v]) => <option key={id} value={id}>{v.name}</option>)}
            </select>
            <Toggle k="orbit" label="Orbit camera" />
          </Section>
          <Section title="Data in the scene">
            {[['orders', 'Production orders on the engines'], ['tags', 'Live tag boards']].map(([k, label]) => (
              <label key={k} className="row toggle">
                <input type="checkbox" checked={labels[k]} onChange={(e) => useUi.setState({ labels: { ...labels, [k]: e.target.checked } })} />
                {label}
              </label>
            ))}
            <div className="row kv"><span>Tag source</span><b>{mqtt.state === 'off' ? 'Simulated' : `MQTT: ${mqtt.state}`}</b></div>
            <button className="row" onClick={() => useUi.setState({ configOpen: true })}>Factory configuration…</button>
          </Section>
          <Section title="Lines" open={false}>
            <Toggle k="lineRunning" label="Run assembly lines" />
            <div className="row kv"><span>Pulse</span><b>{takt.untilMove > 0 ? `AGVs move in ${Math.ceil(takt.untilMove)} s` : 'AGVs moving…'}</b></div>
            <label className="row">AFP program speed ×
              <select value={afpSpeed} onChange={(e) => { const v = Number(e.target.value); useUi.setState({ afpSpeed: v }); factory.actions.setAfpSpeed(v); }}>
                {[1, 5, 10, 25, 50, 100].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            {factory.line.afp && (
              <button className="row" onClick={() => useUi.setState({ listing: { title: 'AFP program · N0 inlet fixed-structure panel', lines: factory.line.afp.program.listing } })}>
                Show AFP program
              </button>
            )}
          </Section>
          <Section title="Building" open={false}>
            <Toggle k="walls" label="Building walls" />
            <Toggle k="roof" label="Building roof" />
            <Toggle k="mannequin" label="Mannequin (1.75 m)" />
          </Section>
          <Section title="Catalog" open={false}>
            {[['asset', 'Factory assets'], ['product', 'Products']].map(([kind, title]) => (
              <div key={kind} className="catalog">
                <div className="muted small">{title}</div>
                <ul>
                  {listPackages(kind).map((p) => (
                    <li key={p.id} title={p.description ?? ''}>
                      <b>{p.name}</b> <span className="muted small">{p.id} · {p.category}</span>
                      <span className="count">{kind === 'asset' ? instanceCount[p.id] ?? 0 : p.partNumber}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Section>
          <Section title="Component" open={false}>
            <select value={selectedId ?? ''} onChange={(e) => factory.actions.select(e.target.value)}>
              <option value="">(none)</option>
              {components.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Section>
        </div>
      )}
    </aside>
  );
}
