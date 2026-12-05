// Tag feeds. The simulated feed derives tags from the scene's live snapshot; the MQTT feed (optional) subscribes to a
// broker over WebSocket and overrides the simulated values it covers while they are fresh.
import bindings from '../data/bindings.json';
import { useTags } from './store.js';
import { orderOf, esnOf, NACELLE_OPS, partSerial } from './mockMes.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const STATIONS = ['station-1', 'station-2', 'station-3', 'station-4', 'station-5', 'station-6', 'station-7'];

// The AFP heater warms toward its setpoint while laying and cools otherwise (simulated).
let heater = 60;

/** Simulated tags from a live snapshot. */
export function ingestSimulated(snap, dt) {
  const now = Date.now();
  const v = {};
  const put = (id, value) => { v[id] = { value, quality: 'good', ts: now, source: 'simulated' }; };
  const e = snap.engine;
  put('engine.state', { off: 'Off', starting: 'Starting', running: 'Running', stopping: 'Shutting down' }[e.state]);
  put('engine.n1', e.n1 * 100);
  put('engine.n2', e.n2 * 100);
  put('engine.egt', 20 + e.heat * (420 + 480 * e.n2));
  put('line.pulse', Math.max(0, snap.takt.untilMove));
  put('line.wip', snap.products.filter((a) => a.slot >= 0).length);
  for (const id of STATIONS) {
    const a = snap.products.find((x) => x.stationId === id);
    const working = a && !a.moving;
    put(`${id}.state`, !a ? 'Empty' : a.moving ? 'AGV moving' : a.progress < 0.5 ? 'Working' : 'Work done');
    put(`${id}.order`, a ? orderOf(a.serial) : '—');
    put(`${id}.esn`, a ? esnOf(a.serial) : '—');
    put(`${id}.progress`, working ? Math.min(100, (a.progress / 0.5) * 100) : a?.moving ? 100 : 0);
  }
  // nacelle stations N1–N3: the parts in work and the engine and order they are for
  for (const w of snap.nacelle ?? []) {
    const id = w.stationId;
    const n = NACELLE_OPS.find((x) => x.station === id);
    const progress = w.serial == null ? 0 : w.moving ? 100 : Math.min(100, (w.progress / 0.5) * 100);
    put(`${id}.state`, w.serial == null ? 'Waiting for order' : w.moving ? 'Changeover' : progress < 100 ? 'Working' : 'Work done');
    put(`${id}.parts`, w.serial == null ? '—' : n.parts.map((pt) => partSerial(pt.prefix, w.serial).replace('DEMO-', '')).join(', '));
    put(`${id}.order`, w.serial == null ? '—' : orderOf(w.serial));
    put(`${id}.esn`, w.serial == null ? '—' : esnOf(w.serial));
    put(`${id}.progress`, progress);
    // one station-specific process value each (simulated)
    if (id === 'nacelle-1') put(`${id}.turntable`, w.serial != null && !w.moving && progress < 100 ? 1.4 : 0);
    if (id === 'nacelle-2') put(`${id}.latches`, Math.round((progress / 100) * 8));
    if (id === 'nacelle-3') put(`${id}.actuators`, progress < 60 ? 'Not tested' : progress < 100 ? 'Stroke test' : 'Passed');
  }
  const f = snap.afp;
  if (f) {
    const laying = f.phase === 'laying';
    heater += ((laying ? 230 : 60) - heater) * (1 - Math.exp(-dt / (laying ? 1.5 : 6)));
    put('afp.phase', f.mode === 'pp' ? `Pick & place: ${f.phase}` : f.phase);
    put('afp.ply', f.mode === 'pp' || f.phase === 'panel complete' ? '8 / 8' : `${f.ply} / 8 (${f.angle > 0 ? '+' : ''}${f.angle}°)`);
    put('afp.course', f.mode === 'pp' || !f.courses ? '—' : `${f.course} / ${f.courses}`);
    put('afp.towsOn', laying ? f.towsOn : 0);
    put('afp.speed', laying ? 0.6 : 0);
    put('afp.heater', heater);
    put('afp.compaction', laying ? 450 : 0);
    put('afp.time', `${clock(f.programTime)} / ${clock(f.totalTime)}`);
  }
  // live MQTT values win while fresh
  const prev = useTags.getState().tags;
  for (const [id, t] of Object.entries(prev)) if (t.source === 'mqtt') v[id] = t;
  useTags.setState({ tags: v });
}

/** Optional live feed: ?mqtt=ws://host:port[&prefix=oip]. Returns a stop function. */
export function startMqtt() {
  const params = new URLSearchParams(location.search);
  const url = params.get('mqtt');
  if (!url) return () => {};
  const cfg = bindings.mqtt;
  const prefix = params.get('prefix') || cfg.prefix;
  const setState = (state, detail = '') => useTags.setState({ mqtt: { state, detail } });
  setState('connecting', url);
  let client = null;
  let stopped = false;
  let timer = null;
  // the MQTT library is loaded only when a broker is given
  import('mqtt').then(({ default: mqtt }) => {
    if (stopped) return;
    client = mqtt.connect(url, { reconnectPeriod: 3000, connectTimeout: 8000 });
    wire(client);
  }).catch((err) => setState('error', String(err.message ?? err)));
  function wire(client) {
  client.on('connect', () => {
    setState('connected', url);
    client.subscribe([`${prefix}/tags/#`, `${prefix}/status`]);
  });
  client.on('error', (err) => setState('error', String(err.message ?? err)));
  client.on('close', () => setState('disconnected', url));
  let simulatorStatus = 'running';
  client.on('message', (topic, payload) => {
    const text = payload.toString();
    if (topic === `${prefix}/status`) { simulatorStatus = text; return; }
    const id = cfg.topics[topic.slice(`${prefix}/tags/`.length)];
    if (!id) return;
    const num = Number(text);
    const value = text === 'true' ? true : text === 'false' ? false : Number.isFinite(num) ? num : text;
    const tags = { ...useTags.getState().tags };
    tags[id] = { value, quality: simulatorStatus === 'running' ? 'good' : 'stale', ts: Date.now(), source: 'mqtt' };
    useTags.setState({ tags });
  });
  }
  // mark live values stale when they stop arriving
  timer = setInterval(() => {
    const limit = cfg.staleAfterSeconds * 1000;
    const tags = { ...useTags.getState().tags };
    let changed = false;
    for (const [id, t] of Object.entries(tags)) {
      if (t.source === 'mqtt' && t.quality === 'good' && Date.now() - t.ts > limit) { tags[id] = { ...t, quality: 'stale' }; changed = true; }
    }
    if (changed) useTags.setState({ tags });
  }, 1000);
  return () => { stopped = true; clearInterval(timer); client?.end(true); };
}

/** Display a tag value with its binding's unit and decimals. */
export function formatTag(def, t) {
  if (!t) return '—';
  const v = t.value;
  if (typeof v === 'number') return `${v.toFixed(def?.decimals ?? 1)}${def?.unit ? ` ${def.unit}` : ''}`;
  return `${v}${def?.unit && typeof v !== 'string' ? ` ${def.unit}` : ''}`;
}
