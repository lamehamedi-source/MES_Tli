// Component details (from picking in the scene), the program listing, the building load status, and the picker for
// the production line to monitor.
import { useEffect } from 'react';
import { FIELDS } from '../inspector.js';
import { useLive, useUi, setPage } from '../state/store.js';
import { chooseLine } from '../scene/FactoryScene.jsx';
import { WorkCenterPeople } from './PeopleWindow.jsx';
import { CameraToolbar } from './CameraToolbar.jsx';

export function DetailPanel() {
  const factory = useUi((s) => s.factory);
  const id = useUi((s) => s.selectedId);
  useLive((s) => s.tick); // refresh with the live data (AGV and weld cell entries change)
  if (!factory || !id) return null;
  const d = factory.data[id] ?? { name: id };
  const sample = d.sample || Object.values(d).some((v) => typeof v === 'string' && v.startsWith('DEMO-'));
  return (
    <aside className="panel detail">
      <header>
        <div>
          <h3>{d.name}</h3>
          {d.kind && <span className={`badge kind-${d.kind}`}>{d.kind === 'product' ? 'PRODUCT' : 'FACTORY ASSET'}</span>}
          {sample && <span className="badge">SAMPLE DATA</span>}
        </div>
        <button className="x" title="Close (Esc)" onClick={() => factory.actions.select(null)}>×</button>
      </header>
      <dl>
        {FIELDS.map(([key, label]) => d[key] ? (
          <div key={key} className="dl-row">
            <dt>{label}</dt>
            <dd>{Array.isArray(d[key]) ? <ol>{d[key].map((t, i) => <li key={i}>{t}</li>)}</ol> : String(d[key])}</dd>
          </div>
        ) : null)}
      </dl>
      <WorkCenterPeople workCenterId={id} />
      {d.inspectionBooklet && (
        <a className="booklet" href={d.inspectionBooklet} target="_blank" rel="noopener noreferrer">Open service manual ↗</a>
      )}
    </aside>
  );
}

export function ListingModal() {
  const listing = useUi((s) => s.listing);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') useUi.setState({ listing: null }); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  if (!listing) return null;
  return (
    <div className="modal" role="dialog" aria-label={listing.title}>
      <header>
        <strong>{listing.title}</strong>
        <button onClick={() => useUi.setState({ listing: null })}>Close</button>
      </header>
      <pre>{listing.lines.join('\n')}</pre>
    </div>
  );
}

export function BuildingStatus() {
  const s = useUi((st) => st.buildingStatus);
  if (!s.visible) return null;
  return <div className={`status-line ${s.error ? 'error' : ''}`}>{s.text}</div>;
}

/** The production line to monitor: each line of the site, or all of them. Choosing one rebuilds the factory. */
export function LinePicker() {
  const choices = useUi((s) => s.lineChoices);
  const selection = useUi((s) => s.lineSelection);
  const factory = useUi((s) => s.factory);
  const site = useUi((s) => s.siteName);
  if (!choices.length) return null;
  const loading = !factory || factory.selection !== selection;
  return (
    <div className="line-picker" title={site}>
      <label>
        <span className="muted small">Monitoring</span>
        <select aria-label="Production line to monitor" value={selection ?? ''} onChange={(e) => chooseLine(e.target.value)}>
          {choices.map((c) => <option key={c.id} value={c.id}>{c.name}{c.type === 'feeder' ? ' (feeder)' : ''}</option>)}
        </select>
      </label>
      {loading && <span className="muted small">loading…</span>}
      <button className="dash-switch" onClick={() => setPage('dashboard')} title="All the operations charts on one page (sample data)">▦ Dashboard</button>
      <CameraToolbar />
    </div>
  );
}
