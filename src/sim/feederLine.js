// A feeder line (lines/<id>.json, type "feeder"): builds parts for the units of the pulse line it feeds, a few takts
// ahead: each of its operations works for the unit now at a given work centre of that line ("forUnitAt"). The robot
// cell works its workpiece, the fixtures hold the parts in work, the milk-run AGV carries the parts from work centre to
// work centre and brings the finished ones to the kit station, and the kit AGV takes each finished kit to the fed
// line. It follows the fed line's pulse schedule (src/sim/schedule.js), so it runs whether or not that line is shown.
import * as THREE from 'three';
import { instantiate, getPackage } from '../catalog/index.js';
import { pulseAt, unitAt, ease, esnOf, orderOf } from './schedule.js';

/**
 * line: the feeder line document. fed: the pulse line document it feeds. assets: the loaded instances.
 * cellWorkpiece: the product instance given to the line's robot cell. live: { setData, nameOf, get } from the factory.
 */
export function createFeederLine({ line, fed, assets, cellWorkpiece, live }) {
  const { setData, nameOf, get } = live;
  const worldOf = (id) => assets.get(id).object.getWorldPosition(new THREE.Vector3());
  const stations = line.workCenters.map((id) => {
    const c = worldOf(id);
    return { id, lineId: line.id, title: nameOf(id), center: new THREE.Vector3(c.x, 0, c.z) };
  });
  const unitName = fed.unitName ?? 'unit';

  // parts on their fixtures
  const fixtureParts = (line.fixtures ?? []).map((f, i) => {
    const pkg = getPackage(f.product);
    const stage = f.params?.stage;
    const product = instantiate(f.product, { id: `${f.workCenter}/${pkg.id.split('.').pop()}${stage ? `-${stage}` : ''}`, params: f.params });
    product.object.position.fromArray(f.offset ?? [0, 0, 0]);
    if (f.rotationY) product.object.rotation.y = f.rotationY;
    assets.get(f.mount).api.mounts[f.point].add(product.object);
    return { ...f, i, pkg, product, prefix: pkg.serialPrefix };
  });
  const cell = line.cell ? assets.get(line.cell.cell)?.api ?? null : null;
  const cellBase = line.cell ? { ...get(line.cell.workCenter) } : null;

  // the kit AGV: from the kit station to the fed line's fitting station and back, once per takt
  const kit = line.kit;
  const kitCarrier = kit ? assets.get(kit.carrier) : null;
  const kitProduct = kit ? instantiate(kit.product, { id: `${line.id}/kit` }) : null;
  if (kit) {
    kitProduct.object.position.fromArray(kit.offset ?? [0, 0, 0]);
    kitCarrier.api.mounts.carry.add(kitProduct.object);
  }
  const kitName = kitProduct?.package.name ?? 'Kit';
  const kitHomeZ = kitCarrier?.object.position.z ?? 0;
  const milk = createMilkRun(line, assets, nameOf);
  const partName = (id) => line.milkRun?.parts?.[id] ?? id;
  const bays = Object.fromEntries(line.workCenters.map((id) => [id, assets.get(id).object]));
  const productObjects = [...fixtureParts.map((f) => f.product.object), ...(kitProduct ? [kitProduct.object] : []), ...(milk ? milk.objects : [])];
  const { mes } = fed;
  const esn = (serial) => esnOf(mes, serial);

  let work = [];
  function update(t) {
    if (cell) {
      cell.update(t);
      const { buildStage, details } = cell.describe();
      setData(line.cell.workCenter, { ...cellBase, buildStage, weldProgram: details });
      const wp = cellWorkpiece.package;
      setData(cellWorkpiece.id, {
        name: wp.name, kind: 'product', package: wp.id, sample: true, description: wp.description,
        partNumber: wp.partNumber, location: nameOf(line.cell.workCenter), buildStage,
      });
    }

    // each operation works on the parts of the unit now at its "forUnitAt" work centre of the fed line
    work = (line.operations ?? []).map((op) => {
      const e = unitAt(fed, op.forUnitAt, t);
      return {
        lineId: line.id, feeds: fed.id, stationId: op.workCenter, op: op.op,
        serial: e ? e.serial : null, esn: e ? esn(e.serial) : null, orderNo: e ? orderOf(mes, e.serial) : null,
        moving: e ? e.moving : false, progress: e ? e.progress : 0,
      };
    });
    for (const f of fixtureParts) {
      const w = work.find((x) => x.stationId === f.workCenter);
      const serial = w?.serial;
      setData(f.product.id, {
        name: f.pkg.name, kind: 'product', package: f.pkg.id, sample: true, partNumber: f.pkg.partNumber,
        description: f.pkg.description,
        serialNumber: serial && f.prefix ? `DEMO-${f.prefix}-${serial}` : '—', builtFor: serial ? esn(serial) : '—',
        location: nameOf(f.workCenter),
      });
    }

    // the milk run: same takt as the fed line; the kit is ready once it has handed over the parts
    const p = pulseAt(fed, t);
    let kitReady = p.dwell / 2 + 5;
    if (milk) {
      const m = milk.update(p.u, p.takt, t);
      kitReady = Math.max(p.dwell / 2 + 4, Math.min(p.dwell, m.handoverEnd ?? kitReady));
      // a part collected early in the takt was finished in the previous one: its unit has moved one station on.
      // The operations are staggered, so one loop carries parts for different units.
      const units = new Map(); // serial number → part names
      for (const id of m.carrying) {
        const wc = line.milkRun.stops.find((s) => s.loads?.includes(id))?.workCenter;
        const op = line.operations?.find((o) => o.workCenter === wc);
        const at = op && fed.workCenters[fed.workCenters.indexOf(op.forUnitAt) + 1];
        const serial = at && unitAt(fed, at, t)?.serial;
        if (serial) units.set(esn(serial), [...(units.get(esn(serial)) ?? []), partName(id)]);
      }
      const builtFor = [...units].map(([e, parts]) => `${e} (${parts.join(', ')})`).join(' · ') || '—';
      const first = nameOf(line.milkRun.stops[0].workCenter);
      const last = nameOf(line.milkRun.stops.at(-1).workCenter);
      setData(line.milkRun.carrier, {
        name: `${line.name} · milk-run AGV`, kind: 'asset', package: milk.carrier.packageId, sample: true, assetNumber: line.milkRun.assetNumber ?? 'DEMO-AGV-MR',
        description: `Once per takt, collects the parts in work from ${first} on, carries each to the next work centre, and brings the finished ones to ${last}.`,
        location: m.status, carrying: m.carrying.length ? m.carrying.map(partName).join(', ') : '—',
        builtFor, nextStop: m.next ? nameOf(m.next) : '—',
      });
      setData(milk.loadId, {
        name: milk.load.package.name, kind: 'product', package: milk.load.packageId, sample: true,
        description: `${milk.load.package.description} The work centres build for different ${unitName}s, so one loop carries parts for several of them.`,
        carrying: m.carrying.map(partName).join(', ') || '—', builtFor, location: m.status,
      });
    }

    if (kit) {
      const { u, dwell, moving } = p;
      let kz = kitHomeZ;
      let kitMoving = false;
      let status = `At ${nameOf(kit.from)} · ${kitName.toLowerCase()} ready`;
      if (!moving) {
        if (u < 4) { kz = THREE.MathUtils.lerp(kitHomeZ, kit.parkZ, ease(u / 4)); kitMoving = true; status = `Moving to ${nameOf(kit.to)} with the ${kitName.toLowerCase()}`; }
        else if (u < dwell / 2) { kz = kit.parkZ; status = `At ${nameOf(kit.to)} · handing over the ${kitName.toLowerCase()}`; }
        else if (u < dwell / 2 + 4) { kz = THREE.MathUtils.lerp(kit.parkZ, kitHomeZ, ease((u - dwell / 2) / 4)); kitMoving = true; status = `Returning to ${nameOf(kit.from)} (empty)`; }
        else if (u < kitReady) status = `At ${nameOf(kit.from)} · loading the next kit`;
      }
      kitCarrier.object.position.z = kz;
      const aboard = moving || u < dwell / 2 || u >= kitReady;
      kitProduct.object.visible = aboard;
      kitCarrier.api.setMoving(kitMoving, t);
      const kitFor = unitAt(fed, kit.to, t)?.serial;
      setData(kit.carrier, {
        name: `${kitName} AGV`, kind: 'asset', package: kitCarrier.packageId, sample: true, assetNumber: kit.assetNumber ?? 'DEMO-AGV-KIT',
        description: `Carries a ${kitName.toLowerCase()} from ${nameOf(kit.from)} to ${nameOf(kit.to)} on the ${fed.name}, once per takt.`,
        location: status, carrying: aboard ? kitName : '—',
      });
      setData(kitProduct.id, {
        name: kitName, kind: 'product', package: kitProduct.packageId, sample: true, partNumber: kitProduct.package.partNumber,
        builtFor: kitFor ? esn(kitFor) : '—', location: status, description: kitProduct.package.description,
      });
    }
  }

  return {
    id: line.id, type: 'feeder', line, stations, update, cell, bays, productObjects,
    carriers: new Set([...(kit ? [kit.carrier] : []), ...(milk ? [line.milkRun.carrier] : [])]),
    fixtureParts: fixtureParts.map((f) => ({ id: f.product.id, workCenter: f.workCenter, object: f.product.object })),
    snapshot: () => ({ id: line.id, type: 'feeder', name: line.name, feeds: fed.id, work }),
  };
}

/**
 * The milk-run AGV of a feeder line (line.milkRun): one loop per takt along its lane, stopping at each stop for its
 * dwell, then back to the first. Parts are loaded and unloaded halfway through a stop. They ride in one instance of
 * the load package (milkRun.load), which shows the parts aboard (api.showParts).
 * The legs share the time left after the stops: a fixed part each plus a part per metre.
 */
function createMilkRun(line, assets, nameOf) {
  const cfg = line.milkRun;
  if (!cfg) return null;
  const carrier = assets.get(cfg.carrier);
  if (!carrier) return null;
  const loadId = `${line.id}/milk-run-load`;
  const load = instantiate(cfg.load, { id: loadId });
  load.object.position.fromArray(cfg.offset ?? [0, 0, 0]);
  carrier.api.mounts.carry.add(load.object);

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
    carrier, loadId, load, objects: [load.object],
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
        status = `At ${name(cur.i)} · ${s.kitHandover ? 'handing over the parts for the kit' : s.unloads?.length ? 'unloading and loading' : 'loading'}`;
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
      load.api.showParts?.(on);
      const hand = seq.find((x) => x.type === 'stop' && stops[x.i].kitHandover);
      return { status, carrying: [...on], next, handoverEnd: hand ? hand.t1 : null };
    },
  };
}
