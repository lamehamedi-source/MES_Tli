// Scene controls (replaces the lil-gui panel): engine, views, display, lines, components, live data.
import { useMemo, useState } from 'react';
import * as THREE from 'three';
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

const SAVED = {
  file: 'Saved to the layout (factory.layout.json, file in public/imports).',
  browser: 'Kept in this browser: the layout file could not be written here',
  none: 'Not saved: in the scene for this session only',
};

// Import a 3D XML file (CATIA / 3DEXPERIENCE / SOLIDWORKS, tessellated) as a catalog package, place it and save it
// to the layout; list the imported models with a Remove button.
function ImportModel({ factory }) {
  useUi((s) => s.imports); // re-render when imports change
  const problems = useUi((s) => s.importProblems);
  const [removing, setRemoving] = useState(null);
  const imported = factory.actions.imported();
  const [kind, setKind] = useState('product');
  const [units, setUnits] = useState('mm');
  const [zUp, setZUp] = useState(true);
  const [placeAt, setPlaceAt] = useState('showcase');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const run = async (file) => {
    if (!file) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await factory.actions.importModel(file, { kind, units, zUp, placeAt });
      setResult({ ok: true, ...r });
      useUi.setState((s) => ({ imports: s.imports + 1 }));
      factory.actions.select(r.id);
      if (placeAt === 'showcase') factory.actions.flyToPoint(factory.assets.get(r.id).object.getWorldPosition(new THREE.Vector3()));
      else factory.actions.flyTo(placeAt);
    } catch (e) {
      setResult({ ok: false, error: `Could not import: ${e.message}` });
    }
    setBusy(false);
  };
  return (
    <div className="import">
      <label className="row">Import as
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="product">Product</option><option value="asset">Factory asset</option>
        </select>
      </label>
      <label className="row">File units
        <select value={units} onChange={(e) => setUnits(e.target.value)}>
          <option value="mm">mm</option><option value="cm">cm</option><option value="m">m</option><option value="in">inch</option>
        </select>
      </label>
      <label className="row toggle"><input type="checkbox" checked={zUp} onChange={(e) => setZUp(e.target.checked)} /> Z up (CATIA)</label>
      <label className="row">Place at
        <select value={placeAt} onChange={(e) => setPlaceAt(e.target.value)}>
          <option value="showcase">Showcase area</option>
          {factory.stations.map((st) => <option key={st.id} value={st.id}>{factory.views[st.id]?.name ?? st.id}</option>)}
        </select>
      </label>
      <label className={`file-btn row ${busy ? 'busy' : ''}`}>{busy ? 'Importing…' : 'Choose a .3dxml file…'}
        <input type="file" accept=".3dxml,.xml" hidden disabled={busy} onChange={(e) => { run(e.target.files[0]); e.target.value = ''; }} />
      </label>
      {result && (result.ok ? (
        <div className="muted small import-result">
          Imported <b>{result.name}</b>: {result.parts} parts, {Math.round(result.triangles).toLocaleString()} triangles, {result.sizeMeters.join(' × ')} m.
          <div>{SAVED[result.savedTo]}{result.savedTo !== 'file' ? ` (${result.reason}).` : ''}</div>
          {result.warnings.map((w, i) => <div key={i} className="warn">{w}</div>)}
        </div>
      ) : <div className="small warn">{result.error}</div>)}
      {problems.map((p, i) => <div key={i} className="small warn">Not loaded from the layout: {p}</div>)}
      {imported.length > 0 && (
        <div className="catalog">
          <div className="muted small">In the layout ({factory.layoutSource === 'browser' ? 'this browser\'s copy' : 'factory.layout.json'})</div>
          <ul>
            {imported.map((m) => (
              <li key={m.id}>
                <button className="link" onClick={() => factory.actions.select(m.id)}>{m.name.replace(' (imported)', '')}</button>
                <span className="muted small">{m.kind === 'asset' ? 'asset' : 'product'} · {m.location}</span>
                <button className="count" disabled={removing === m.id} title="Remove from the scene and the layout" onClick={async () => {
                  setRemoving(m.id);
                  const r = await factory.actions.removeImported(m.id);
                  setRemoving(null);
                  setResult(r ? { ok: false, error: r.savedTo === 'file' ? `Removed ${m.name.replace(' (imported)', '')} from the layout.` : `Removed; kept in this browser (${r.reason}).` } : null);
                  useUi.setState((s) => ({ imports: s.imports + 1 }));
                }}>{removing === m.id ? '…' : 'Remove'}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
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
  const imports = useUi((s) => s.imports);
  const engine = useLive((s) => s.engine);
  const takt = useLive((s) => s.takt);
  const mqtt = useTags((s) => s.mqtt);
  const [collapsed, setCollapsed] = useState(innerWidth < 700);

  const components = useMemo(() => (factory
    ? [...factory.components.keys()].map((id) => [id, factory.data[id]?.name ?? id]).sort((a, b) => a[1].localeCompare(b[1]))
    : []), [factory, imports]); // eslint-disable-line react-hooks/exhaustive-deps
  const instanceCount = useMemo(() => {
    const n = {};
    if (factory) for (const a of factory.assets.instances.values()) n[a.packageId] = (n[a.packageId] ?? 0) + 1;
    return n;
  }, [factory, imports]); // eslint-disable-line react-hooks/exhaustive-deps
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
          <Section title="Import 3D XML" open={false}>
            <ImportModel factory={factory} />
          </Section>
          <Section title="Catalog" open={false}>
            {[['asset', 'Factory assets'], ['product', 'Products']].map(([kind, title]) => (
              <div key={kind} className="catalog">
                <div className="muted small">{title}</div>
                <ul>
                  {listPackages(kind).map((p) => ( // (re-listed after each import)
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
          <div className="build muted small" title={`Branch ${__BUILD__.branch} · built ${__BUILD__.builtAt}${__BUILD__.uncommittedChanges ? ' · with uncommitted changes' : ''} · see CHANGELOG.md`}>
            v{__BUILD__.version} · build {__BUILD__.commit}{__BUILD__.uncommittedChanges ? '+' : ''} · {__BUILD__.builtAt.slice(0, 16).replace('T', ' ')} UTC
          </div>
        </div>
      )}
    </aside>
  );
}
