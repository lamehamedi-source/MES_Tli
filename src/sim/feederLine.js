// A feeder line (lines/<id>.json, type "feeder"): builds parts for the engines of the pulse line it feeds, a few takts
// ahead: each of its operations works for the engine now at a given work centre of that line ("forEngineAt"). The
// AFP cell lays its panel, the fixtures hold the parts in work, the milk-run AGV collects the finished parts along
// the line and brings them to the kit check, and the kit AGV takes each finished kit to the fed line. It follows the fed line's pulse schedule (src/sim/schedule.js), so it runs whether or not that line is shown.
import * as THREE from 'three';
import { instantiate, getPackage } from '../catalog/index.js';
import { NACELLE_PANEL_IDS } from '../engine.js';
import { pulseAt, engineAt, ease, esnOf, orderOf } from './schedule.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/**
 * line: the feeder line document. fed: the pulse line document it feeds. assets: the loaded instances.
 * afpWorkpiece: the product instance given to the AFP cell. live: { setData, nameOf, get } from the factory.
 */
export function createFeederLine({ line, fed, assets, afpWorkpiece, live }) {
  const { setData, nameOf, get } = live;
  const worldOf = (id) => assets.get(id).object.getWorldPosition(new THREE.Vector3());
  const stations = line.workCenters.map((id) => {
    const c = worldOf(id);
    return { id, lineId: line.id, title: nameOf(id), center: new THREE.Vector3(c.x, 0, c.z) };
  });

  // parts on their fixtures
  const fixtureParts = (line.fixtures ?? []).map((f, i) => {
    const pkg = getPackage(f.product);
    const side = f.params?.side;
    const product = instantiate(f.product, { id: `${f.workCenter}/${pkg.id.split('.').pop()}${side ? `-${side}` : ''}`, params: f.params });
    product.object.position.fromArray(f.offset ?? [0, 0, 0]);
    assets.get(f.mount).api.mounts[f.point].add(product.object);
    const prefix = typeof pkg.serialPrefix === 'object' ? pkg.serialPrefix?.[side] : pkg.serialPrefix;
    return { ...f, i, pkg, product, prefix };
  });
  const afp = line.afp ? assets.get(line.afp.cell)?.api ?? null : null;
  const afpBase = line.afp ? { ...get(line.afp.workCenter) } : null;

  // the kit AGV: from the kit station to the fed line's fit station and back, once per takt
  const kit = line.kit;
  const kitCarrier = kit ? assets.get(kit.carrier) : null;
  const kitProduct = kit ? instantiate(kit.product, { id: `${line.id}/kit` }) : null;
  if (kit) {
    kitProduct.object.position.fromArray(kit.offset ?? [0, 0, 0]);
    kitCarrier.api.mounts.carry.add(kitProduct.object);
  }
  const kitHomeZ = kitCarrier?.object.position.z ?? 0;
  const milk = createMilkRun(line, assets, nameOf);
  const bays = Object.fromEntries(line.workCenters.map((id) => [id, assets.get(id).object]));
  const productObjects = [...fixtureParts.map((f) => f.product.object), ...(kitProduct ? [kitProduct.object] : []), ...(milk ? milk.objects : [])];
  const { mes } = fed;
  const esn = (serial) => esnOf(mes, serial);

  let work = [];
  function update(t) {
    if (afp) {
      afp.update(t);
      const st = afp.status;
      const buildStage = st.phase === 'panel complete'
        ? `Panel complete · ${clock(st.totalTime)} program`
        : st.mode === 'pp'
          ? `Pick & place · ${st.phase} · ${clock(st.programTime)} / ${clock(st.totalTime)}`
          : `Ply ${st.ply}/${afp.program.plies.length} (${st.angle > 0 ? '+' : ''}${st.angle}°) · course ${st.course}/${st.courses} · ${st.phase}` +
            (st.phase === 'laying' ? ` · tows on ${st.towsOn}/8` : '') + ` · ${clock(st.programTime)} / ${clock(st.totalTime)}`;
      const layup = afp.program.plies.map((p) =>
        `Ply ${p.index + 1}: ${p.angle > 0 ? '+' : ''}${p.angle}°, ${p.courses.length} courses, ${(p.towLength / (1.8 / 1.98)).toFixed(0)} m of tow`);
      setData(line.afp.workCenter, { ...afpBase, buildStage, layup });
      const wp = afpWorkpiece.package;
      setData(afpWorkpiece.id, {
        name: wp.name, kind: 'product', package: wp.id, sample: true, description: wp.description,
        partNumber: wp.partNumber, location: nameOf(line.afp.workCenter), buildStage, layup,
      });
    }

    // each operation works on the parts of the engine now at its "forEngineAt" work centre of the fed line
    work = (line.operations ?? []).map((op) => {
      const e = engineAt(fed, op.forEngineAt, t);
      return {
        lineId: line.id, feeds: fed.id, stationId: op.workCenter, op: op.op,
        serial: e ? e.serial : null, esn: e ? esn(e.serial) : null, orderNo: e ? orderOf(mes, e.serial) : null,
        moving: e ? e.moving : false, progress: e ? e.progress : 0,
      };
    });
    for (const f of fixtureParts) {
      const w = work.find((x) => x.stationId === f.workCenter);
      const serial = w?.serial;
      const side = f.params?.side ? ` (${f.params.side.toUpperCase()})` : '';
      setData(f.product.id, {
        name: `${f.pkg.name}${side}`, kind: 'product', package: f.pkg.id, sample: true, partNumber: f.pkg.partNumber,
        serialNumber: serial ? `DEMO-${f.prefix}-${serial}` : '—', builtFor: serial ? esn(serial) : '—',
        location: nameOf(f.workCenter),
        inspectionBooklet: get(`${f.pkg.id.replace('leap.', '')}${f.params?.side ? `-${f.params.side}` : ''}`)?.inspectionBooklet,
      });
    }

    // the milk run: same takt as the fed line; the kit is ready once it has handed over the parts
    const p = pulseAt(fed, t);
    let kitReady = p.dwell / 2 + 5;
    if (milk) {
      const m = milk.update(p.u, p.takt, t);
      kitReady = Math.max(p.dwell / 2 + 4, Math.min(p.dwell, m.handoverEnd ?? kitReady));
      // a part collected early in the takt was finished in the previous one: its engine has moved one station on.
      // The operations are staggered, so one loop carries parts for different engines; N4 holds them until each kit
      // is complete.
      const engines = new Map(); // ESN → part names
      for (const id of m.carrying) {
        const wc = line.milkRun.stops.find((s) => s.loads?.includes(id))?.workCenter;
        const op = line.operations?.find((o) => o.workCenter === wc);
        const at = op && fed.workCenters[fed.workCenters.indexOf(op.forEngineAt) + 1];
        const serial = at && engineAt(fed, at, t)?.serial;
        if (serial) engines.set(esn(serial), [...(engines.get(esn(serial)) ?? []), PART_NAMES[id] ?? id]);
      }
      const builtFor = [...engines].map(([e, parts]) => `${e} (${parts.join(', ')})`).join(' · ') || '—';
      setData(line.milkRun.carrier, {
        name: 'Nacelle milk-run AGV', kind: 'asset', package: milk.carrier.packageId, sample: true, assetNumber: 'DEMO-AGV-0102',
        description: `Once per takt, collects the AFP panel at ${nameOf(line.milkRun.stops[0].workCenter)} for the inlet cowl, then the finished inlet cowl, fan cowls and thrust reversers, and brings them to ${nameOf(line.milkRun.stops.at(-1).workCenter)}, which holds them until each nacelle kit is complete.`,
        location: m.status, carrying: m.carrying.length ? m.carrying.map((id) => PART_NAMES[id] ?? id).join(', ') : '—',
        builtFor, nextStop: m.next ? nameOf(m.next) : '—',
      });
      setData(milk.loadId, {
        name: 'Nacelle parts (milk run)', kind: 'product', package: 'leap.nacelle-kit', sample: true,
        description: 'Finished nacelle parts collected along the line for the nacelle kits. The work centres build for different engines, so one loop carries parts for up to three engines.',
        carrying: m.carrying.filter((id) => id !== 'inlet-fs-panel').map((id) => PART_NAMES[id] ?? id).join(', ') || '—',
        builtFor, location: m.status,
      });
    }

    if (kit) {
      const { u, dwell, moving } = p;
      let kz = kitHomeZ;
      let kitMoving = false;
      let status = `At ${nameOf(kit.from)} · nacelle kit ready`;
      if (!moving) {
        if (u < 4) { kz = THREE.MathUtils.lerp(kitHomeZ, kit.parkZ, ease(u / 4)); kitMoving = true; status = `Moving to ${nameOf(kit.to)} with nacelle kit`; }
        else if (u < dwell / 2) { kz = kit.parkZ; status = `At ${nameOf(kit.to)} · handing over nacelle`; }
        else if (u < dwell / 2 + 4) { kz = THREE.MathUtils.lerp(kit.parkZ, kitHomeZ, ease((u - dwell / 2) / 4)); kitMoving = true; status = `Returning to ${nameOf(kit.from)} (empty)`; }
        else if (u < kitReady) status = `At ${nameOf(kit.from)} · loading next kit`;
      }
      kitCarrier.object.position.z = kz;
      const aboard = moving || u < dwell / 2 || u >= kitReady;
      kitProduct.object.visible = aboard;
      kitCarrier.api.setMoving(kitMoving, t);
      const kitFor = engineAt(fed, kit.to, t)?.serial;
      setData(kit.carrier, {
        name: 'Nacelle kit AGV', kind: 'asset', package: kitCarrier.packageId, sample: true, assetNumber: 'DEMO-AGV-0101',
        description: `Carries a complete nacelle kit from ${nameOf(kit.from)} to ${nameOf(kit.to)} on the ${fed.name}, once per takt.`,
        location: status, carrying: aboard ? 'Nacelle kit' : '—',
      });
      setData(kitProduct.id, {
        name: 'Nacelle kit', kind: 'product', package: kitProduct.packageId, sample: true, partNumber: kitProduct.package.partNumber,
        builtFor: kitFor ? esn(kitFor) : '—', location: status,
        description: 'Inlet cowl, fan cowl halves and thrust reverser halves for one engine, delivered to the nacelle fit check.',
      });
    }
  }

  return {
    id: line.id, type: 'feeder', line, stations, update, afp, bays, productObjects,
    carriers: new Set([...(kit ? [kit.carrier] : []), ...(milk ? [line.milkRun.carrier] : [])]),
    fixtureParts: fixtureParts.map((f) => ({ id: f.product.id, workCenter: f.workCenter, object: f.product.object })),
    snapshot: () => ({ id: line.id, type: 'feeder', name: line.name, feeds: fed.id, nacelle: work }),
  };
}

const PART_NAMES = {
  'inlet-fs-panel': 'Inlet fixed-structure panel', 'inlet-cowl': 'Inlet cowl', 'fan-cowl-lh': 'Fan cowl LH', 'fan-cowl-rh': 'Fan cowl RH',
  'thrust-reverser-lh': 'Thrust reverser LH', 'thrust-reverser-rh': 'Thrust reverser RH',
};

/**
 * The milk-run AGV of a feeder line (line.milkRun): one loop per takt along its lane, stopping at each stop for its
 * dwell, then back to the first. Parts are loaded and unloaded halfway through a stop. The nacelle parts ride as one
 * nacelle-kit instance whose panels show as they are collected; the AFP panel as a carbon arc in the saddles.
 * The legs share the time left after the stops: a fixed part each plus a part per metre.
 */
function createMilkRun(line, assets, nameOf) {
  const cfg = line.milkRun;
  if (!cfg) return null;
  const carrier = assets.get(cfg.carrier);
  if (!carrier) return null;
  const loadId = `${line.id}/milk-run-load`;
  const load = instantiate('leap.nacelle-kit', { id: loadId });
  load.object.position.fromArray(cfg.offset ?? [0, 0, 0]);
  carrier.api.mounts.carry.add(load.object);
  const panelMeshes = new Map();
  load.object.traverse((o) => { if (o.isMesh) panelMeshes.set(NACELLE_PANEL_IDS[panelMeshes.size], o); });
  // the AFP panel: a carbon arc resting in the AGV's two saddles (on the saddle tubes: radius 1.12 − 0.06 tube − a little)
  const carbon = new THREE.MeshStandardMaterial({ color: 0x23252a, roughness: 0.45, metalness: 0.25, side: THREE.DoubleSide });
  const panel = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 1.8, 24, 1, true, -Math.PI / 2 - 0.7, 1.4), carbon);
  panel.rotation.z = Math.PI / 2; // axis along X, arc at the bottom
  carrier.api.mounts.carry.add(panel);

  // the schedule of one takt: stops and legs
  const stops = cfg.stops;
  const dist = stops.map((s, i) => Math.abs(stops[(i + 1) % stops.length].x - s.x));
  const totalDwell = stops.reduce((n, s) => n + s.dwell, 0);
  const totalDist = dist.reduce((n, x) => n + x, 0);
  const LEG_BASE = 0.6;
  function schedule(takt) {
    const k = Math.max(0, takt - totalDwell - LEG_BASE * stops.length) / totalDist;
    const seq = [];
    let t0 = 0;
    stops.forEach((s, i) => {
      seq.push({ type: 'stop', i, t0, t1: t0 + s.dwell });
      t0 += s.dwell;
      const leg = LEG_BASE + k * dist[i];
      seq.push({ type: 'leg', i, to: (i + 1) % stops.length, t0, t1: t0 + leg });
      t0 += leg;
    });
    return seq;
  }
  // when each part is aboard: from the middle of the stop that loads it to the middle of the stop that unloads it
  function aboard(seq, u) {
    const on = new Set();
    for (const st of seq.filter((x) => x.type === 'stop')) {
      const mid = (st.t0 + st.t1) / 2;
      if (u < mid) break;
      for (const id of stops[st.i].loads ?? []) on.add(id);
      for (const id of stops[st.i].unloads ?? []) on.delete(id);
    }
    return on;
  }

  return {
    carrier, loadId, objects: [load.object, panel],
    /** Place the AGV and its load at takt time u. → { status, carrying, next, handoverEnd } */
    update(u, takt, t) {
      const seq = schedule(takt);
      const cur = seq.find((x) => u >= x.t0 && u < x.t1) ?? seq.at(-1);
      let x;
      let status;
      let next;
      const name = (i) => nameOf(stops[i].workCenter);
      if (cur.type === 'stop') {
        x = stops[cur.i].x;
        const s = stops[cur.i];
        status = `At ${name(cur.i)} · ${s.kitHandover ? 'handing over the parts for the nacelle kit' : s.unloads?.length ? 'unloading and loading' : 'loading'}`;
        next = stops[(cur.i + 1) % stops.length].workCenter;
      } else {
        const f = ease((u - cur.t0) / (cur.t1 - cur.t0));
        x = THREE.MathUtils.lerp(stops[cur.i].x, stops[cur.to].x, f);
        status = cur.to === 0 ? `Returning to ${name(0)}` : `Moving to ${name(cur.to)}`;
        next = stops[cur.to].workCenter;
      }
      carrier.object.position.x = x;
      carrier.object.position.z = cfg.laneZ;
      carrier.api.setMoving(cur.type === 'leg', t);
      const on = aboard(seq, u);
      for (const [id, mesh] of panelMeshes) mesh.visible = on.has(id);
      panel.visible = on.has('inlet-fs-panel');
      const hand = seq.find((x) => x.type === 'stop' && stops[x.i].kitHandover);
      return { status, carrying: [...on], next, handoverEnd: hand ? hand.t1 : null };
    },
  };
}
