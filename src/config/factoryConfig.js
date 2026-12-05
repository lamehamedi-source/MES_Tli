// Factory configuration (rtfdt.xml): MQTT server, topics and data settings. The app loads public/config/rtfdt.xml;
// the Factory configuration dialog saves back to that file through the app's server (npm run dev / preview / serve,
// see server/configFile.mjs). Where the app is hosted read-only, changes are kept in this browser instead.
import { create } from 'zustand';

export const CONFIG_URL = `${import.meta.env.BASE_URL}config/rtfdt.xml`;
const STORAGE_KEY = 'smart-factory-3d:rtfdt.xml';
const TYPES = ['number', 'text', 'boolean'];

export const DEFAULT_CONFIG = {
  mqtt: { enabled: false, url: 'ws://localhost:9001', clientId: 'smart-factory-3d', username: '', topicPrefix: 'oip', statusTopic: 'status', reconnectSeconds: 3, keepAliveSeconds: 30 },
  data: { refreshRateHz: 5, staleAfterSeconds: 5, simulateWhenOffline: true },
  topics: [],
};

/**
 * config: the configuration in use. source: where it came from ('file', 'browser' or 'defaults').
 * password: the MQTT password for this session only (never saved). fileXml: the shipped file, for "reset".
 */
export const useConfig = create(() => ({ config: DEFAULT_CONFIG, source: 'defaults', loaded: false, error: '', password: '', fileXml: '' }));

const text = (el, name, fallback) => {
  const n = el?.getElementsByTagName(name)[0];
  return n ? n.textContent.trim() : fallback;
};
const num = (v, fallback) => (Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : fallback);
const bool = (v, fallback) => (v === 'true' ? true : v === 'false' ? false : fallback);

/** Parse rtfdt.xml. Throws with a readable message if it is not a factory configuration. */
export function parseConfig(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(`The file is not valid XML: ${err.textContent.split('\n')[0]}`);
  const root = doc.documentElement;
  if (root.nodeName !== 'factoryConfiguration') throw new Error('The file is not a factory configuration (no <factoryConfiguration> element).');
  const m = root.getElementsByTagName('mqtt')[0];
  const d = root.getElementsByTagName('data')[0];
  const D = DEFAULT_CONFIG;
  return {
    mqtt: {
      enabled: bool(m?.getAttribute('enabled'), D.mqtt.enabled),
      url: text(m, 'url', D.mqtt.url),
      clientId: text(m, 'clientId', D.mqtt.clientId),
      username: text(m, 'username', D.mqtt.username),
      topicPrefix: text(m, 'topicPrefix', D.mqtt.topicPrefix),
      statusTopic: text(m, 'statusTopic', D.mqtt.statusTopic),
      reconnectSeconds: num(text(m, 'reconnectSeconds'), D.mqtt.reconnectSeconds),
      keepAliveSeconds: num(text(m, 'keepAliveSeconds'), D.mqtt.keepAliveSeconds),
    },
    data: {
      refreshRateHz: num(text(d, 'refreshRateHz'), D.data.refreshRateHz),
      staleAfterSeconds: num(text(d, 'staleAfterSeconds'), D.data.staleAfterSeconds),
      simulateWhenOffline: bool(text(d, 'simulateWhenOffline'), D.data.simulateWhenOffline),
    },
    topics: [...root.getElementsByTagName('topic')].map((t) => ({
      path: t.getAttribute('path') ?? '',
      tag: t.getAttribute('tag') ?? '',
      type: TYPES.includes(t.getAttribute('type')) ? t.getAttribute('type') : 'number',
      scale: num(t.getAttribute('scale'), 1),
      offset: num(t.getAttribute('offset'), 0),
    })),
  };
}

/** Problems with a configuration, as readable messages (empty when it is valid). */
export function validateConfig(c, knownTags = null) {
  const problems = [];
  if (c.mqtt.enabled && !/^wss?:\/\/[^\s/]+/.test(c.mqtt.url)) problems.push('MQTT server URL must start with ws:// or wss:// (browsers reach MQTT over WebSocket).');
  if (!c.mqtt.topicPrefix || /[#+\s]/.test(c.mqtt.topicPrefix)) problems.push('Topic prefix must not be empty or contain spaces, # or +.');
  if (!(c.mqtt.reconnectSeconds >= 1 && c.mqtt.reconnectSeconds <= 300)) problems.push('Reconnect must be 1 to 300 seconds.');
  if (!(c.mqtt.keepAliveSeconds >= 5 && c.mqtt.keepAliveSeconds <= 600)) problems.push('Keep-alive must be 5 to 600 seconds.');
  if (!(c.data.refreshRateHz >= 1 && c.data.refreshRateHz <= 20)) problems.push('Refresh rate must be 1 to 20 per second.');
  if (!(c.data.staleAfterSeconds >= 1 && c.data.staleAfterSeconds <= 3600)) problems.push('Stale after must be 1 to 3600 seconds.');
  const seen = new Set();
  c.topics.forEach((t, i) => {
    const row = `Topic ${i + 1}`;
    if (!t.path || /[#+\s]/.test(t.path)) problems.push(`${row}: path must not be empty or contain spaces, # or +.`);
    if (!t.tag) problems.push(`${row}: choose a tag.`);
    else if (knownTags && !knownTags.has(t.tag)) problems.push(`${row}: unknown tag "${t.tag}".`);
    if (seen.has(t.path)) problems.push(`${row}: path "${t.path}" is mapped twice.`);
    seen.add(t.path);
    if (!Number.isFinite(t.scale) || !Number.isFinite(t.offset)) problems.push(`${row}: scale and offset must be numbers.`);
  });
  return problems;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Write a configuration back to rtfdt.xml. */
export function serializeConfig(c) {
  const m = c.mqtt;
  const d = c.data;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Real-time factory data (RTFDT) configuration for Smart Factory 3D, saved from the Factory configuration dialog. -->
<factoryConfiguration version="1">
  <mqtt enabled="${m.enabled}">
    <url>${esc(m.url)}</url>
    <clientId>${esc(m.clientId)}</clientId>
    <username>${esc(m.username)}</username>
    <topicPrefix>${esc(m.topicPrefix)}</topicPrefix>
    <statusTopic>${esc(m.statusTopic)}</statusTopic>
    <reconnectSeconds>${m.reconnectSeconds}</reconnectSeconds>
    <keepAliveSeconds>${m.keepAliveSeconds}</keepAliveSeconds>
  </mqtt>
  <data>
    <refreshRateHz>${d.refreshRateHz}</refreshRateHz>
    <staleAfterSeconds>${d.staleAfterSeconds}</staleAfterSeconds>
    <simulateWhenOffline>${d.simulateWhenOffline}</simulateWhenOffline>
  </data>
  <topics>
${c.topics.map((t) => `    <topic path="${esc(t.path)}" tag="${esc(t.tag)}" type="${t.type}" scale="${t.scale}" offset="${t.offset}" />`).join('\n')}
  </topics>
</factoryConfiguration>
`;
}

const readSaved = () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } };

/** Load the shipped file, then the version saved in this browser if there is one. */
export async function loadConfig() {
  let fileXml = '';
  let config = DEFAULT_CONFIG;
  let source = 'defaults';
  let error = '';
  try {
    const res = await fetch(CONFIG_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fileXml = await res.text();
    config = parseConfig(fileXml);
    source = 'file';
  } catch (e) {
    error = `rtfdt.xml could not be loaded (${e.message}); using built-in defaults.`;
  }
  const saved = readSaved();
  if (saved) {
    try { config = parseConfig(saved); source = 'browser'; } catch (e) { error = `The configuration saved in this browser is invalid (${e.message}); using rtfdt.xml.`; }
  }
  useConfig.setState({ config, source, loaded: true, error, fileXml });
}

/**
 * Apply a configuration now and save it to rtfdt.xml on the app's server. If the server cannot write it (read-only
 * hosting), keep it in this browser. Returns { savedTo: 'file' | 'browser', reason }.
 */
export async function saveConfig(config) {
  const xml = serializeConfig(config);
  try {
    const res = await fetch(CONFIG_URL, { method: 'PUT', headers: { 'Content-Type': 'application/xml' }, body: xml });
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    useConfig.setState({ config, source: 'file', error: '', fileXml: xml });
    return { savedTo: 'file' };
  } catch (e) {
    try { localStorage.setItem(STORAGE_KEY, xml); } catch { /* storage unavailable: applies for this session */ }
    useConfig.setState({ config, source: 'browser', error: '' });
    return { savedTo: 'browser', reason: e.message };
  }
}

/** Forget this browser's version and reload rtfdt.xml from the app's server. */
export async function resetConfig() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  await loadConfig();
}
