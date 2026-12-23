// Scene controls (replaces the lil-gui panel): showcase bike, views, display, lines, components, live data.
import { useMemo, useState } from 'react';
import * as THREE from 'three';
import { useLive, useTags, useUi } from '../state/store.js';
import { usePrefs, switchUser, resetPersonalization } from '../state/personalization.js';
import { usePeople } from '../state/people.js';
import { useOperations } from '../state/operations.js';
import { planTime } from '../operations/status.js';
import { employeesOfLine, employeeView, todayIso } from '../people/peopleModel.js';

const pct = (x) => `${Math.round(x * 100)} %`;
const RIDE_STATE = { off: 'Parked', starting: 'Starting off…', riding: 'Riding (on rollers)', stopping: 'Braking…' };
const ASSIST = ['Off', 'Eco', 'Tour', 'Sport', 'Turbo'];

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
  server: 'Saved on the server (public/factory).',
  browser: 'Kept in this browser until the session ends: the server could not save it',
  none: 'Not saved: in the scene for this session only',
};
const savedText = (r) => `${r.savedTo === 'server' && useUi.getState().factoryStorage === 'database' ? 'Saved in the factory database.' : SAVED[r.savedTo]}${r.savedTo !== 'server' && r.reason ? ` (${r.reason}).` : ''}`;

/** Where an instance can be placed: the showcase area or a work centre of the lines shown. */
function PlaceAt({ factory, value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="showcase">Showcase area</option>
      {factory.stations.map((st) => <option key={st.id} value={st.id}>{factory.views[st.id]?.name ?? st.id}</option>)}
    </select>
  );
}

function flyToInstance(factory, id, placeAt) {
  if (placeAt === 'showcase') factory.actions.flyToPoint(factory.assets.get(id).object.getWorldPosition(new THREE.Vector3()));
  else factory.actions.flyTo(placeAt);
}

// Import a 3D XML file (CATIA / 3DEXPERIENCE / SOLIDWORKS, tessellated) as a catalog package, place it and save it
// on the server; list the instances added in the app with a Remove button.
function ImportModel({ factory }) {
  useUi((s) => s.imports); // re-render when imports change
  const problems = useUi((s) => s.importProblems);
  const [removing, setRemoving] = useState(null);
  const added = factory.actions.added();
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
      flyToInstance(factory, r.id, placeAt);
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
      <label className="row">Place at <PlaceAt factory={factory} value={placeAt} onChange={setPlaceAt} /></label>
      <label className={`file-btn row ${busy ? 'busy' : ''}`}>{busy ? 'Importing…' : 'Choose a .3dxml file…'}
        <input type="file" accept=".3dxml,.xml" hidden disabled={busy} onChange={(e) => { run(e.target.files[0]); e.target.value = ''; }} />
      </label>
      {result && (result.ok ? (
        <div className="muted small import-result">
          Imported <b>{result.name}</b>: {result.parts} parts, {Math.round(result.triangles).toLocaleString()} triangles, {result.sizeMeters.join(' × ')} m.
          <div>{savedText(result)} Instance in {result.file}.</div>
          {result.warnings.map((w, i) => <div key={i} className="warn">{w}</div>)}
        </div>
      ) : <div className="small warn">{result.error}</div>)}
      {problems.map((p, i) => <div key={i} className="small warn">Not loaded: {p}</div>)}
      {added.length > 0 && (
        <div className="catalog">
          <div className="muted small">Added in the app (in the lines shown)</div>
          <ul>
            {added.map((m) => (
              <li key={m.id}>
                <button className="link" onClick={() => factory.actions.select(m.id)}>{m.name.replace(' (imported)', '')}</button>
                <span className="muted small">{m.kind === 'asset' ? 'asset' : 'product'} · {m.location} · {m.file}</span>
                <button className="count" disabled={removing === m.id} title="Remove from the scene and its file" onClick={async () => {
                  setRemoving(m.id);
                  const r = await factory.actions.removeInstance(m.id);
                  setRemoving(null);
                  setResult(r ? { ok: false, error: r.savedTo === 'server' ? `Removed ${m.name.replace(' (imported)', '')} from ${m.file}.` : `Removed; ${savedText(r)}` } : null);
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

const SOURCE = { 'built-in': 'built-in', server: 'server', imported: 'imported' };

// The package catalog stored on the server: assets and products, where each comes from, how many instances use it.
// Assets and imported models can be placed at a work centre; an imported package no instance uses can be deleted.
function Catalog({ factory }) {
  useUi((s) => s.imports);
  const [placeAt, setPlaceAt] = useState(factory.stations[0]?.id ?? 'showcase');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const list = factory.actions.catalog();
  const act = async (id, fn) => {
    setBusy(id);
    setMsg(null);
    try { setMsg(await fn()); } catch (e) { setMsg({ warn: true, text: e.message }); }
    setBusy(null);
    useUi.setState((s) => ({ imports: s.imports + 1 }));
  };
  return (
    <>
      <label className="row">Place at <PlaceAt factory={factory} value={placeAt} onChange={setPlaceAt} /></label>
      {msg && <div className={`small ${msg.warn ? 'warn' : 'muted'}`}>{msg.text}</div>}
      {[['asset', 'Factory assets'], ['product', 'Products']].map(([kind, title]) => (
        <div key={kind} className="catalog">
          <div className="muted small">{title}</div>
          <ul>
            {list.filter((p) => p.kind === kind).map((p) => (
              <li key={p.id} title={p.description ?? ''}>
                <b>{p.name}</b> <span className="muted small">{p.id} · {p.category} · <span className={`src src-${p.source}`}>{SOURCE[p.source] ?? p.source}</span>{p.partNumber ? ` · ${p.partNumber}` : ''}</span>
                <span className="count" title="Instances in the site and all lines">{p.uses}</span>
                {p.placeable && (
                  <button className="count" disabled={busy === p.id} title={`Place one at ${placeAt === 'showcase' ? 'the showcase area' : placeAt} and save it`}
                    onClick={() => act(p.id, async () => {
                      const r = await factory.actions.placePackage(p.id, placeAt);
                      factory.actions.select(r.id);
                      flyToInstance(factory, r.id, placeAt);
                      return { warn: r.savedTo !== 'server', text: `Placed ${p.name} (${r.id}) in ${r.file}. ${savedText(r)}` };
                    })}>Place</button>
                )}
                {p.source === 'imported' && p.uses === 0 && (
                  <button className="count" disabled={busy === p.id} title="Delete the package and its model file from the server"
                    onClick={() => act(p.id, async () => {
                      const r = await factory.actions.deletePackage(p.id);
                      return { warn: r.savedTo !== 'server', text: r.savedTo === 'none' ? `Not deleted: ${r.reason}.` : `Deleted ${p.name}. ${savedText(r)}` };
                    })}>Delete</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

// The operations (sample data): plan time and shift, and the Operations window (shift, stops and what-if, buffers,
// performance, quality, stock and demand).
function Operations() {
  const plan = useLive((s) => s.plan);
  const { storage, error } = useOperations();
  if (!plan) return <div className="muted small">Not available{error ? `: ${error}` : ''}.</div>;
  return (
    <>
      <div className="row kv"><span>Plan time</span><b>{planTime(plan.time)}</b></div>
      <div className="row kv"><span>Shift</span><b>{plan.shift?.name ?? 'none'}</b></div>
      <div className="row kv"><span>Source</span><b>{storage === 'database' ? 'Database' : 'Exported file'}</b></div>
      <div className="row btns">
        <button onClick={() => useUi.setState({ opsOpen: { tab: 'shift' } })}>Shift…</button>
        <button onClick={() => useUi.setState({ opsOpen: { tab: 'stops' } })}>Stops…</button>
        <button onClick={() => useUi.setState({ opsOpen: { tab: 'buffers' } })}>Buffers…</button>
      </div>
      <div className="row btns">
        <button onClick={() => useUi.setState({ opsOpen: { tab: 'performance' } })}>Performance…</button>
        <button onClick={() => useUi.setState({ opsOpen: { tab: 'quality' } })}>Quality, stock…</button>
      </div>
    </>
  );
}

// The people of the line monitored: how many, how many with warnings (expiring qualifications or stamps, gaps
// against work-centre requirements), and the Employees window.
function People() {
  const { ix, storage, error } = usePeople();
  const line = useUi((s) => s.lineSelection);
  if (!ix) return <div className="muted small">Not available{error ? `: ${error}` : ''}.</div>;
  const on = todayIso();
  const people = employeesOfLine(ix, line ?? 'all', on);
  const warned = people.filter((e) => employeeView(ix, e.id, on).warnings.length).length;
  return (
    <>
      <div className="row kv"><span>Employees ({line === 'all' ? 'all lines' : 'this line'})</span><b>{people.length}</b></div>
      <div className="row kv"><span>With warnings</span><b className={warned ? 'warn' : ''}>{warned}</b></div>
      <div className="row kv"><span>Source</span><b>{storage === 'database' ? 'Database' : 'Exported file'}</b></div>
      <button className="row" onClick={() => useUi.setState({ peopleOpen: { lineId: line } })}>Employees…</button>
    </>
  );
}

// The user's preferences (line, display settings, labels, panels, filters), saved in the database table
// "personalization": who they are saved for, where, and a way back to the defaults.
function Personalization() {
  const p = usePrefs();
  const [name, setName] = useState(p.named ? p.user : '');
  const [msg, setMsg] = useState('');
  const use = async (n) => {
    setMsg('');
    try { const r = await switchUser(n); setName(r.named ? r.user : ''); setMsg(r.named ? `Preferences of ${r.user}.` : 'Anonymous preferences (this browser).'); }
    catch (e) { setMsg(e.message); }
  };
  if (!p.loaded) return <div className="muted small">Loading…</div>;
  return (
    <div className="prefs">
      {p.storage === 'database' ? (
        <>
          <div className="row kv"><span>User</span><b>{p.named ? p.user : 'anonymous'}{p.source === 'sign-on' ? ' (sign-on)' : ''}</b></div>
          {p.source !== 'sign-on' && (
            <form className="row btns" onSubmit={(e) => { e.preventDefault(); use(name.trim()); }}>
              <input type="search" aria-label="User name" placeholder="User name" value={name} onChange={(e) => setName(e.target.value)} />
              <button type="submit">Use</button>
            </form>
          )}
          <div className="muted small">Saved in the database table <b>personalization</b>{p.updatedAt ? ` · last change ${p.updatedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}{p.saving ? ' · saving…' : ''}.</div>
        </>
      ) : (
        <div className="muted small">No personalization database here ({p.error}): preferences are kept in this browser for the session.</div>
      )}
      {p.storage === 'database' && p.error && <div className="small warn">{p.error}</div>}
      {msg && <div className="muted small">{msg}</div>}
      <button className="row" onClick={() => { if (confirm('Reset all your preferences to the defaults?')) resetPersonalization(); }}>Reset to defaults</button>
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
  const assist = useUi((s) => s.settings.assist);
  const cellSpeed = useUi((s) => s.cellSpeed);
  const labels = useUi((s) => s.labels);
  const selectedId = useUi((s) => s.selectedId);
  const imports = useUi((s) => s.imports);
  const bike = useLive((s) => s.bike);
  const liveLines = useLive((s) => s.lines);
  const mqtt = useTags((s) => s.mqtt);
  const collapsed = useUi((s) => s.panels.controls);
  const setCollapsed = (v) => useUi.setState((s) => ({ panels: { ...s.panels, controls: v } }));

  const components = useMemo(() => (factory
    ? [...factory.components.keys()].map((id) => [id, factory.data[id]?.name ?? id]).sort((a, b) => a[1].localeCompare(b[1]))
    : []), [factory, imports]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!factory) return null;

  return (
    <aside className={`panel right ${collapsed ? 'collapsed' : ''}`}>
      <button className="panel-title" onClick={() => setCollapsed(!collapsed)}>Smart Factory {collapsed ? '▸' : '▾'}</button>
      {!collapsed && (
        <div className="panel-body">
          <Section title="Showcase bike">
            <div className="row btns">
              <button onClick={factory.actions.start}>▶ Ride</button>
              <button onClick={factory.actions.stop}>■ Stop</button>
            </div>
            <label className="row">Assist level
              <select value={assist} onChange={(e) => {
                const v = Number(e.target.value);
                useUi.setState((s) => ({ settings: { ...s.settings, assist: v } }));
                factory.actions.set('assist', v);
              }}>
                {ASSIST.map((name, i) => <option key={name} value={i}>{name}</option>)}
              </select>
            </label>
            <div className="row kv"><span>Status</span><b>{RIDE_STATE[bike.state]}</b></div>
            <div className="row kv"><span>Speed · cadence</span><b>{bike.speed.toFixed(1)} km/h · {Math.round(bike.cadence)} rpm</b></div>
            <div className="row kv"><span>Motor</span><b>{Math.round(bike.motorW)} W</b></div>
            <div className="row kv"><span>Battery · range</span><b>{pct(bike.soc)} · {bike.rangeKm == null ? '—' : `${Math.round(bike.rangeKm)} km`}</b></div>
            <Toggle k="cutaway" label="Battery cutaway" />
          </Section>
          <Section title="View">
            <select value={view} onChange={(e) => { useUi.setState({ view: e.target.value }); factory.actions.flyTo(e.target.value); }}>
              {Object.entries(factory.views).map(([id, v]) => <option key={id} value={id}>{v.name}</option>)}
            </select>
            <Toggle k="orbit" label="Orbit camera" />
          </Section>
          <Section title="Data in the scene">
            {[['orders', 'Production orders on the bikes'], ['tags', 'Live tag boards']].map(([k, label]) => (
              <label key={k} className="row toggle">
                <input type="checkbox" checked={labels[k]} onChange={(e) => useUi.setState({ labels: { ...labels, [k]: e.target.checked } })} />
                {label}
              </label>
            ))}
            <div className="row kv"><span>Tag source</span><b>{mqtt.state === 'off' ? 'Simulated' : `MQTT: ${mqtt.state}`}</b></div>
            <button className="row" onClick={() => useUi.setState({ configOpen: true })}>Factory configuration…</button>
          </Section>
          <Section title="Lines shown" open={false}>
            <Toggle k="lineRunning" label="Run assembly lines" />
            {liveLines.filter((l) => l.type === 'pulse').map((l) => (
              <div key={l.id} className="row kv"><span>{l.name}</span><b>{l.takt.untilMove > 0 ? `AGVs move in ${Math.ceil(l.takt.untilMove)} s` : 'AGVs moving…'}</b></div>
            ))}
            {factory.cell && <label className="row">Weld program speed ×
              <select value={cellSpeed} onChange={(e) => { const v = Number(e.target.value); useUi.setState({ cellSpeed: v }); factory.actions.setCellSpeed(v); }}>
                {[1, 2, 3, 5, 10, 20].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>}
            {factory.cell && (
              <button className="row" onClick={() => useUi.setState({ listing: { title: 'Weld program · B2 cell module 10S3P', lines: factory.cell.program.listing } })}>
                Show weld program
              </button>
            )}
          </Section>
          <Section title="Operations" open={false}>
            <Operations />
          </Section>
          <Section title="People" open={false}>
            <People />
          </Section>
          <Section title="Personalization" open={false}>
            <Personalization />
          </Section>
          <Section title="Building" open={false}>
            <Toggle k="walls" label="Building walls" />
            <Toggle k="roof" label="Building roof" />
            <Toggle k="mannequin" label="Mannequin (1.75 m)" />
          </Section>
          <Section title="Import 3D XML" open={false}>
            <ImportModel factory={factory} />
          </Section>
          <Section title="Catalog (server)" open={false}>
            <Catalog factory={factory} />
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
