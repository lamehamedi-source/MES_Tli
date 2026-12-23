// Factory configuration: edit rtfdt.xml (MQTT server, topics, data settings). "Apply and save" applies it at once
// and writes it to rtfdt.xml on the app's server; where the hosting is read-only it is kept in this browser.
import { useEffect, useMemo, useState } from 'react';
import bindings from '../data/bindings.json';
import { useConfig, saveConfig, resetConfig, parseConfig, serializeConfig, validateConfig, CONFIG_URL } from '../config/factoryConfig.js';
import { useTags, useUi } from '../state/store.js';

// every tag a topic can feed: the named tags plus each station board's and battery station board's tags
function knownTagIds() {
  const ids = Object.keys(bindings.tags);
  for (const b of bindings.boards) {
    if (b.station) for (const st of bindings.stationTags) ids.push(`${b.id}.${st.suffix}`);
    if (b.feeder) for (const st of bindings.feederTags) ids.push(`${b.id}.${st.suffix}`);
  }
  return [...new Set(ids)].sort();
}

const SOURCE = { file: 'rtfdt.xml', browser: 'this browser, for this session (rtfdt.xml could not be written)', defaults: 'built-in defaults' };

function Field({ label, hint, children }) {
  return (
    <label className="cfg-field">
      <span className="cfg-label">{label}</span>
      {children}
      {hint && <span className="cfg-hint">{hint}</span>}
    </label>
  );
}

export function FactoryConfigDialog() {
  const open = useUi((s) => s.configOpen);
  const { config, source, error, password } = useConfig();
  const mqtt = useTags((s) => s.mqtt);
  const [draft, setDraft] = useState(config);
  const [pw, setPw] = useState(password);
  const [view, setView] = useState('form');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const tagIds = useMemo(knownTagIds, []);
  const problems = useMemo(() => validateConfig(draft, new Set(tagIds)), [draft, tagIds]);
  const xml = useMemo(() => serializeConfig(draft), [draft]);

  // start from the configuration in use each time the dialog opens
  useEffect(() => { if (open) { setDraft(config); setPw(password); setNote(''); setView('form'); setDirty(false); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // follow the configuration in use (it may finish loading after the dialog opens) until the user edits
  useEffect(() => { if (open && !dirty) setDraft(config); }, [config]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') useUi.setState({ configOpen: false }); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;

  const edit = (fn) => { setDirty(true); setDraft(fn); };
  const setM = (k, v) => edit((d) => ({ ...d, mqtt: { ...d.mqtt, [k]: v } }));
  const setD = (k, v) => edit((d) => ({ ...d, data: { ...d.data, [k]: v } }));
  const setT = (i, k, v) => edit((d) => ({ ...d, topics: d.topics.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }));
  const close = () => useUi.setState({ configOpen: false });

  const apply = async () => {
    if (problems.length || busy) return;
    setBusy(true);
    useConfig.setState({ password: pw });
    const r = await saveConfig(draft);
    setBusy(false);
    setDirty(false);
    setNote(r.savedTo === 'file'
      ? 'Applied and saved to rtfdt.xml.'
      : `Applied. rtfdt.xml could not be written here (${r.reason}), so the configuration is kept in this browser until the session ends.`);
  };
  const reset = async () => {
    await resetConfig();
    setDraft(useConfig.getState().config);
    setNote('Reloaded rtfdt.xml; this browser\'s changes are discarded.');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(xml); setNote('XML copied.'); }
    catch { setView('xml'); setNote('Copying was refused: select the XML below and copy it.'); }
  };
  const importFile = async (file) => {
    if (!file) return;
    try { const c = parseConfig(await file.text()); edit(() => c); setNote(`Loaded ${file.name}: check it, then Apply.`); }
    catch (e) { setNote(`Could not import ${file.name}: ${e.message}`); }
  };

  return (
    <div className="modal cfg" role="dialog" aria-label="Factory configuration">
      <header>
        <strong>Factory configuration</strong>
        <span className="muted small">rtfdt.xml · in use: {SOURCE[source]}</span>
        <div className="tabs">
          <button className={view === 'form' ? 'on' : ''} onClick={() => setView('form')}>Settings</button>
          <button className={view === 'xml' ? 'on' : ''} onClick={() => setView('xml')}>XML</button>
        </div>
        <button onClick={close}>Close</button>
      </header>
      <div className="cfg-body">
        {error && <p className="cfg-error">{error}</p>}
        {view === 'xml' ? (
          <pre className="cfg-xml">{xml}</pre>
        ) : (
          <>
            <section>
              <h3>MQTT server</h3>
              <label className="row toggle">
                <input type="checkbox" checked={draft.mqtt.enabled} onChange={(e) => setM('enabled', e.target.checked)} />
                Connect to the MQTT server
              </label>
              <div className="cfg-grid">
                <Field label="Server URL" hint="WebSocket: ws://host:port or wss://host:port/path">
                  <input value={draft.mqtt.url} onChange={(e) => setM('url', e.target.value.trim())} spellCheck={false} />
                </Field>
                <Field label="Client ID" hint="A random suffix is added per connection">
                  <input value={draft.mqtt.clientId} onChange={(e) => setM('clientId', e.target.value.trim())} spellCheck={false} />
                </Field>
                <Field label="User name">
                  <input value={draft.mqtt.username} onChange={(e) => setM('username', e.target.value)} autoComplete="username" />
                </Field>
                <Field label="Password" hint="For this session only, never saved">
                  <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
                </Field>
                <Field label="Topic prefix" hint="Topics below are relative to it">
                  <input value={draft.mqtt.topicPrefix} onChange={(e) => setM('topicPrefix', e.target.value.trim())} spellCheck={false} />
                </Field>
                <Field label="Status topic" hint="running / stopped / offline">
                  <input value={draft.mqtt.statusTopic} onChange={(e) => setM('statusTopic', e.target.value.trim())} spellCheck={false} />
                </Field>
                <Field label="Reconnect (s)">
                  <input type="number" min="1" max="300" value={draft.mqtt.reconnectSeconds} onChange={(e) => setM('reconnectSeconds', Number(e.target.value))} />
                </Field>
                <Field label="Keep-alive (s)">
                  <input type="number" min="5" max="600" value={draft.mqtt.keepAliveSeconds} onChange={(e) => setM('keepAliveSeconds', Number(e.target.value))} />
                </Field>
              </div>
              <p className="muted small">Connection: <b>{mqtt.state}</b>{mqtt.detail ? ` · ${mqtt.detail}` : ''}</p>
            </section>

            <section>
              <h3>Data</h3>
              <div className="cfg-grid">
                <Field label="Refresh rate (per second)" hint="How often data, panels and boards update">
                  <input type="number" min="1" max="20" value={draft.data.refreshRateHz} onChange={(e) => setD('refreshRateHz', Number(e.target.value))} />
                </Field>
                <Field label="Stale after (s)" hint="A live value without updates turns amber">
                  <input type="number" min="1" max="3600" value={draft.data.staleAfterSeconds} onChange={(e) => setD('staleAfterSeconds', Number(e.target.value))} />
                </Field>
              </div>
              <label className="row toggle">
                <input type="checkbox" checked={draft.data.simulateWhenOffline} onChange={(e) => setD('simulateWhenOffline', e.target.checked)} />
                Show simulated values for tags without a live value
              </label>
            </section>

            <section>
              <h3>Topics</h3>
              <p className="muted small">Each topic {draft.mqtt.topicPrefix}/<i>path</i> feeds a tag. Numbers are multiplied by scale, then offset is added.</p>
              <div className="cfg-table-wrap">
                <table className="cfg-table">
                  <thead><tr><th>Path</th><th>Tag</th><th>Type</th><th>Scale</th><th>Offset</th><th /></tr></thead>
                  <tbody>
                    {draft.topics.map((t, i) => (
                      <tr key={i}>
                        <td><input value={t.path} onChange={(e) => setT(i, 'path', e.target.value.trim())} spellCheck={false} placeholder="tags/Main/N1" /></td>
                        <td>
                          <select value={t.tag} onChange={(e) => setT(i, 'tag', e.target.value)}>
                            <option value="">Choose…</option>
                            {tagIds.map((id) => <option key={id} value={id}>{id}</option>)}
                          </select>
                        </td>
                        <td>
                          <select value={t.type} onChange={(e) => setT(i, 'type', e.target.value)}>
                            <option value="number">number</option><option value="text">text</option><option value="boolean">boolean</option>
                          </select>
                        </td>
                        <td><input type="number" step="any" value={t.scale} disabled={t.type !== 'number'} onChange={(e) => setT(i, 'scale', Number(e.target.value))} /></td>
                        <td><input type="number" step="any" value={t.offset} disabled={t.type !== 'number'} onChange={(e) => setT(i, 'offset', Number(e.target.value))} /></td>
                        <td><button title="Remove" onClick={() => edit((d) => ({ ...d, topics: d.topics.filter((_, j) => j !== i) }))}>×</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button onClick={() => edit((d) => ({ ...d, topics: [...d.topics, { path: '', tag: '', type: 'number', scale: 1, offset: 0 }] }))}>+ Add topic</button>
            </section>
          </>
        )}
        {problems.length > 0 && (
          <ul className="cfg-problems">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        )}
      </div>
      <footer>
        <span className="muted small">{note}</span>
        <label className="file-btn">Import XML…<input type="file" accept=".xml,application/xml,text/xml" onChange={(e) => importFile(e.target.files[0])} hidden /></label>
        <button onClick={copy}>Copy XML</button>
        <button onClick={reset} title={`Discard unsaved changes and reload ${CONFIG_URL}`}>Reload rtfdt.xml</button>
        <button className="primary" onClick={apply} disabled={problems.length > 0 || busy}>{busy ? 'Saving…' : 'Apply and save'}</button>
      </footer>
    </div>
  );
}
