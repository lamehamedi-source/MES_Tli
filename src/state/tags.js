// Tag feeds. The simulated feed derives tags from the scene's live snapshot; the MQTT feed (optional) subscribes to a
// broker over WebSocket and overrides the simulated values it covers while they are fresh.
import { useConfig } from '../config/factoryConfig.js';
import { useOrders, useTags } from './store.js';
import { partSerial } from './mockMes.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

const ASSIST = ['Off', 'Eco', 'Tour', 'Sport', 'Turbo'];

/** Simulated tags from a live snapshot. */
export function ingestSimulated(snap) {
  const now = Date.now();
  const v = {};
  const put = (id, value) => { v[id] = { value, quality: 'good', ts: now, source: 'simulated' }; };
  const b = snap.bike;
  put('bike.state', { off: 'Parked', starting: 'Starting off', riding: 'Riding', stopping: 'Braking' }[b.state]);
  put('bike.assist', ASSIST[b.assist] ?? '—');
  put('bike.speed', b.speed);
  put('bike.cadence', b.cadence);
  put('bike.motor', b.motorW);
  put('bike.soc', b.soc * 100);
  put('bike.range', b.rangeKm ?? '—');
  // each pulse line shown: its pulse and work in progress (tags <tagPrefix>.*), and each of its work centres
  const mesLines = useOrders.getState().lines;
  for (const l of snap.lines.filter((x) => x.type === 'pulse')) {
    put(`${l.tagPrefix}.pulse`, Math.max(0, l.takt.untilMove));
    put(`${l.tagPrefix}.wip`, l.products.filter((a) => a.slot >= 0).length);
    for (const op of mesLines[l.id]?.operations ?? []) {
      const id = op.station;
      const a = l.products.find((x) => x.stationId === id);
      const working = a && !a.moving;
      put(`${id}.state`, !a ? 'Empty' : a.moving ? 'AGV moving' : a.progress < 0.5 ? 'Working' : 'Work done');
      put(`${id}.order`, a ? a.orderNo : '—');
      put(`${id}.esn`, a ? a.esn : '—');
      put(`${id}.progress`, working ? Math.min(100, (a.progress / 0.5) * 100) : a?.moving ? 100 : 0);
    }
  }
  // feeder work centres: the parts in work and the bike and order they are for
  for (const w of snap.feeder ?? []) {
    const id = w.stationId;
    const n = mesLines[w.feeds]?.feederOps.find((x) => x.station === id);
    if (!n) continue;
    const progress = w.serial == null ? 0 : w.moving ? 100 : Math.min(100, (w.progress / 0.5) * 100);
    put(`${id}.state`, w.serial == null ? 'Waiting for order' : w.moving ? 'Changeover' : progress < 100 ? 'Working' : 'Work done');
    put(`${id}.parts`, w.serial == null || !n.parts.length ? '—' : n.parts.map((pt) => partSerial(pt.prefix, w.serial).replace('DEMO-', '')).join(', '));
    put(`${id}.order`, w.serial == null ? '—' : w.orderNo);
    put(`${id}.esn`, w.serial == null ? '—' : w.esn);
    put(`${id}.progress`, progress);
    // one station-specific process value each (simulated)
    if (id === 'bat-0') put(`${id}.graded`, Math.round((progress / 100) * 30));
    if (id === 'bat-1') put(`${id}.inserted`, Math.round((progress / 100) * 30));
    if (id === 'bat-3') put(`${id}.senseLeads`, Math.round((progress / 100) * 10));
    if (id === 'bat-4') put(`${id}.leakTest`, progress < 70 ? 'Not tested' : progress < 100 ? 'Testing' : 'Passed');
  }
  const c = snap.cell;
  if (c) {
    put('weld.phase', c.phase);
    put('weld.strip', c.strip ?? '—');
    put('weld.spot', `${c.spot} / ${c.spots}`);
    put('weld.current', c.welding ? 1.9 + (Math.random() - 0.5) * 0.06 : 0);
    put('weld.force', c.phase === 'welding' || c.phase === 'electrodes down' ? 30 : 0);
    put('weld.time', `${clock(c.programTime)} / ${clock(c.totalTime)}`);
  }
  // tags fed by MQTT topics show no simulated value when the configuration says so
  const cfg = useConfig.getState().config;
  if (!cfg.data.simulateWhenOffline) for (const t of cfg.topics) delete v[t.tag];
  // live MQTT values win while fresh
  const prev = useTags.getState().tags;
  for (const [id, t] of Object.entries(prev)) if (t.source === 'mqtt') v[id] = t;
  useTags.setState({ tags: v });
}

/**
 * Live feed from the MQTT broker in the factory configuration (rtfdt.xml): connects when MQTT is enabled there (or
 * when the URL has ?mqtt=ws://…), subscribes to the configured topics, and writes their values over the simulated
 * ones. Returns a stop function; FactoryScene restarts it when the configuration changes.
 */
export function startMqtt() {
  const { config, password } = useConfig.getState();
  const params = new URLSearchParams(location.search);
  const m = config.mqtt;
  const url = params.get('mqtt') || (m.enabled ? m.url : '');
  const setState = (state, detail = '') => useTags.setState({ mqtt: { state, detail } });
  if (!url) { setState('off'); return () => {}; }
  const prefix = params.get('prefix') || m.topicPrefix;
  const statusTopic = `${prefix}/${m.statusTopic}`;
  const byTopic = new Map(config.topics.map((t) => [`${prefix}/${t.path}`, t]));
  setState('connecting', url);
  let client = null;
  let stopped = false;
  // the MQTT library is loaded only when a broker is configured
  import('mqtt').then(({ default: mqtt }) => {
    if (stopped) return;
    client = mqtt.connect(url, {
      clientId: `${m.clientId}-${Math.random().toString(16).slice(2, 8)}`,
      username: m.username || undefined,
      password: password || undefined,
      reconnectPeriod: m.reconnectSeconds * 1000,
      keepalive: m.keepAliveSeconds,
      connectTimeout: 8000,
    });
    let sourceStatus = 'running';
    client.on('connect', () => {
      setState('connected', url);
      client.subscribe([statusTopic, ...byTopic.keys()]);
    });
    client.on('error', (err) => setState('error', String(err.message ?? err)));
    client.on('close', () => { if (!stopped) setState('disconnected', url); });
    client.on('message', (topic, payload) => {
      const raw = payload.toString();
      if (topic === statusTopic) { sourceStatus = raw; return; }
      const map = byTopic.get(topic);
      if (!map) return;
      let value = raw;
      if (map.type === 'number') {
        const n = Number(raw);
        if (!Number.isFinite(n)) return;
        value = n * map.scale + map.offset;
      } else if (map.type === 'boolean') {
        value = raw === 'true' || raw === '1';
      }
      const tags = { ...useTags.getState().tags };
      tags[map.tag] = { value, quality: sourceStatus === 'running' ? 'good' : 'stale', ts: Date.now(), source: 'mqtt' };
      useTags.setState({ tags });
    });
  }).catch((err) => setState('error', String(err.message ?? err)));
  // mark live values stale when they stop arriving
  const timer = setInterval(() => {
    const limit = useConfig.getState().config.data.staleAfterSeconds * 1000;
    const tags = { ...useTags.getState().tags };
    let changed = false;
    for (const [id, t] of Object.entries(tags)) {
      if (t.source === 'mqtt' && t.quality === 'good' && Date.now() - t.ts > limit) { tags[id] = { ...t, quality: 'stale' }; changed = true; }
    }
    if (changed) useTags.setState({ tags });
  }, 1000);
  return () => {
    stopped = true;
    clearInterval(timer);
    client?.end(true);
    // drop live values, so the simulated ones (if enabled) take over again
    const tags = Object.fromEntries(Object.entries(useTags.getState().tags).filter(([, t]) => t.source !== 'mqtt'));
    useTags.setState({ tags, mqtt: { state: 'off', detail: '' } });
  };
}

/** Display a tag value with its binding's unit and decimals. */
export function formatTag(def, t) {
  if (!t) return '—';
  const v = t.value;
  if (typeof v === 'number') return `${v.toFixed(def?.decimals ?? 1)}${def?.unit ? ` ${def.unit}` : ''}`;
  return `${v}${def?.unit && typeof v !== 'string' ? ` ${def.unit}` : ''}`;
}
