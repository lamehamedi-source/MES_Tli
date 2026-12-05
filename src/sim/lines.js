// The line logic: a pulse line of AGVs carrying engines through the engine work centres, the nacelle line building
// nacelle parts on fixtures, the AFP cell laying its panel, and the kit AGV taking each nacelle kit to the engine
// line. It works on instances only: asset instances from the layout (carriers, fixtures, the cell) and product
// instances it creates from the product catalog and puts on the assets' mount points. Build states come from the
// product's own routing; the line only decides where each carrier is and how far the work at its station has got.
import * as THREE from 'three';
import { instantiate, getPackage } from '../catalog/index.js';

const ease = (t) => t * t * (3 - 2 * t);
const deg = THREE.MathUtils.degToRad;

/**
 * layout: the factory layout. assets: the loaded layout (loadLayout). data: the inspector's data, by id; live
 * entries for carriers and products are written into it. afpWorkpiece: the panel product given to the AFP cell.
 */
export function createLines({ layout, assets, data, afpWorkpiece }) {
  const { pulse, engine: E, nacelle: N } = layout.lines;
  const DWELL = pulse.dwell;
  const MOVE = pulse.move;
  const TAKT = DWELL + MOVE;
  const changed = new Set();
  const productPkg = getPackage(E.product);
  const routing = productPkg.routing;
  const fitOpIndex = routing.findIndex((op) => op.op === E.nacelleFitOp);

  // world position of an instance (the layout is built and placed by now)
  const worldOf = (id) => assets.get(id).object.getWorldPosition(new THREE.Vector3());
  const stations = [...E.workCenters, ...N.workCenters].map((id) => {
    const c = worldOf(id);
    return { id, title: data[id]?.name ?? id, center: new THREE.Vector3(c.x, 0, c.z) };
  });

  // ---- engine pulse line: slot -1 is the incoming buffer, 0..n-1 the work centres, n the exit ----
  const slotIds = [E.buffer, ...E.workCenters, E.exit];
  const slotXs = slotIds.map((id) => worldOf(id).x);
  const slotX = (slot) => slotXs[slot + 1];
  const carrierCount = E.carriers.length;
  const products = E.carriers.map((agvId, k) => {
    const carrier = assets.get(agvId);
    // one engine per carrier at a time; when it leaves for test, the carrier comes back with the next engine
    const product = instantiate(E.product, { id: `leap-unit-${k + 1}`, params: { mode: 'build' } });
    carrier.api.mounts.carry.add(product.object);
    return { k, agvId, carrier, product, state: null };
  });

  // ---- nacelle line: parts on their fixtures, the AFP panel in its cell, the kit on the kit AGV ----
  const fixtureParts = N.fixtures.map((f, i) => {
    const pkg = getPackage(f.product);
    const side = f.params?.side;
    const product = instantiate(f.product, { id: `${f.workCenter}/${pkg.id.split('.').pop()}${side ? `-${side}` : ''}`, params: f.params });
    product.object.position.fromArray(f.offset ?? [0, 0, 0]);
    assets.get(f.mount).api.mounts[f.point].add(product.object);
    const prefix = typeof pkg.serialPrefix === 'object' ? pkg.serialPrefix[side] : pkg.serialPrefix;
    return { ...f, i, pkg, product, prefix };
  });
  const turntables = [...assets.instances.values()].filter((a) => a.packageId === 'sf.turntable');
  const operators = [...assets.instances.values()].filter((a) => a.packageId === 'sf.operator' && a.parent);
  const afp = assets.get(N.afp.cell)?.api ?? null;
  const afpBase = { ...data[N.afp.workCenter] };

  const kitCarrier = assets.get(N.kit.carrier);
  const kitProduct = instantiate(N.kit.product, { id: 'nacelle-kit' });
  kitProduct.object.position.fromArray(N.kit.offset);
  kitCarrier.api.mounts.carry.add(kitProduct.object);
  const kitHomeZ = kitCarrier.object.position.z;
  const nacelleBays = Object.fromEntries(N.workCenters.map((id) => [id, assets.get(id).object]));
  const productObjects = [...products.map((p) => p.product.object), ...fixtureParts.map((f) => f.product.object), kitProduct.object];

  function setData(id, entry) {
    const key = JSON.stringify(entry);
    if (data[id]?._key === key) return;
    data[id] = { ...entry, _key: key };
    changed.add(id);
  }
  const esn = (serial) => `DEMO-ESN-${serial}`;
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const wcName = (id) => data[id]?.name ?? id;

  let lastT = 0;
  function update(t, dt) {
    lastT = t;
    changed.clear();
    operators.forEach((op) => op.api.update(t));
    turntables.forEach((tt) => tt.api.update(t));

    if (afp) {
      afp.update(t);
      const st = afp.status;
      const buildStage = st.phase === 'panel complete'
        ? `Panel complete · ${clock(st.totalTime)} program`
        : st.mode === 'pp'
          ? `Pick & place · ${st.phase} · ${clock(st.programTime)} / ${clock(st.totalTime)}`
          : `Ply ${st.ply}/8 (${st.angle > 0 ? '+' : ''}${st.angle}°) · course ${st.course}/${st.courses} · ${st.phase}` +
            (st.phase === 'laying' ? ` · tows on ${st.towsOn}/8` : '') + ` · ${clock(st.programTime)} / ${clock(st.totalTime)}`;
      const layup = afp.program.plies.map((p) =>
        `Ply ${p.index + 1}: ${p.angle > 0 ? '+' : ''}${p.angle}°, ${p.courses.length} courses, ${(p.towLength / (1.8 / 1.98)).toFixed(0)} m of tow`);
      setData(N.afp.workCenter, { ...afpBase, buildStage, layup });
      const wp = afpWorkpiece.package;
      setData(afpWorkpiece.id, {
        name: wp.name, kind: 'product', package: wp.id, sample: true, description: wp.description,
        partNumber: wp.partNumber, location: wcName(N.afp.workCenter), buildStage, layup,
      });
    }

    const cycle = Math.floor(t / TAKT);
    const u = t - cycle * TAKT;
    const moving = u >= DWELL;
    const progress = moving ? 1 : u / DWELL;
    const travel = moving ? ease((u - DWELL) / MOVE) : 0;
    const lastSlot = E.workCenters.length - 1;

    for (const p of products) {
      const slot = ((p.k + cycle) % carrierCount) - 1; // -1 .. n-1
      const generation = Math.floor((p.k + cycle) / carrierCount);
      const serial = E.firstSerial + generation * carrierCount + p.k;
      p.carrier.object.position.x = THREE.MathUtils.lerp(slotX(slot), slotX(slot + 1), travel);
      p.carrier.api.setMoving(moving, t);

      // operations done: the one at this station counts from halfway through the work
      const opsDone = slot < 0 ? 0 : Math.max(0, moving || progress >= 0.5 ? slot : slot - 1);
      p.product.api.setOpsDone(opsDone);
      const cowlsOpen = slot === fitOpIndex && !moving && progress >= 0.5 && progress < 0.85;
      p.product.api.easeCowls(cowlsOpen ? deg(40) : 0, dt);

      const wc = slot >= 0 ? E.workCenters[slot] : null;
      p.state = {
        agvId: p.agvId, productId: p.product.id, serial, slot, moving, travel, progress, stage: opsDone,
        stationId: wc, stationTitle: wc ? routing[slot].title : 'Incoming buffer',
        nextStationId: slot < lastSlot ? E.workCenters[slot + 1] : null,
        done: routing[opsDone].done,
      };
      const here = wc ? wcName(wc) : 'Incoming buffer';
      const next = slot < lastSlot ? wcName(E.workCenters[slot + 1]) : 'Test cell';
      const location = moving ? `Moving to ${next}` : here;
      // the product's data: what it is, where it is, how far it is built
      setData(p.product.id, {
        name: `${productPkg.name} · ${esn(serial)}`, kind: 'product', package: productPkg.id, sample: true,
        esn: esn(serial), partNumber: productPkg.partNumber, location, carrier: data[p.agvId]?.name ?? p.agvId,
        buildStage: routing[opsDone].done,
        description: `Engine in build. Operation ${wc ? routing[slot].op : '—'} ${wc ? routing[slot].title : 'waiting to enter the line'}.`,
      });
      // the carrier's data: the equipment and what it carries
      setData(p.agvId, {
        name: `AGV ${p.k + 1}`, kind: 'asset', package: p.carrier.packageId, sample: true,
        assetNumber: `DEMO-AGV-${String(p.k + 1).padStart(4, '0')}`,
        description: 'Automated guided vehicle on the engine pulse line. Every takt, all AGVs move one station forward together.',
        location, carrying: esn(serial), state: moving ? 'Moving' : 'Docked at station',
      });
    }

    // nacelle parts: each fixture holds the part for the engine now at the station the work centre feeds
    const serialAt = (stationId) => products.find((p) => p.state.stationId === stationId)?.state.serial ?? null;
    for (const f of fixtureParts) {
      const serial = serialAt(N.buildsForEngineAt[f.workCenter]);
      const side = f.params?.side ? ` (${f.params.side.toUpperCase()})` : '';
      setData(f.product.id, {
        name: `${f.pkg.name}${side}`, kind: 'product', package: f.pkg.id, sample: true, partNumber: f.pkg.partNumber,
        serialNumber: serial ? `DEMO-${f.prefix}-${serial}` : '—', builtFor: serial ? esn(serial) : '—',
        location: wcName(f.workCenter), inspectionBooklet: data[`${f.pkg.id.replace('leap.', '')}${f.params?.side ? `-${f.params.side}` : ''}`]?.inspectionBooklet,
      });
    }

    // kit AGV: out to the nacelle fit station, hand over the kit, back to the kit station for the next one
    const { parkZ } = N.kit;
    let kz = kitHomeZ;
    let kitMoving = false;
    let status = `At ${wcName(N.kit.from)} · nacelle kit ready`;
    if (!moving) {
      if (u < 4) { kz = THREE.MathUtils.lerp(kitHomeZ, parkZ, ease(u / 4)); kitMoving = true; status = `Moving to ${wcName(N.kit.to)} with nacelle kit`; }
      else if (u < DWELL / 2) { kz = parkZ; status = `At ${wcName(N.kit.to)} · handing over nacelle`; }
      else if (u < DWELL / 2 + 4) { kz = THREE.MathUtils.lerp(parkZ, kitHomeZ, ease((u - DWELL / 2) / 4)); kitMoving = true; status = `Returning to ${wcName(N.kit.from)} (empty)`; }
      else if (u < DWELL / 2 + 5) status = `At ${wcName(N.kit.from)} · loading next kit`;
    }
    kitCarrier.object.position.z = kz;
    const kitAboard = moving || u < DWELL / 2 || u >= DWELL / 2 + 5;
    kitProduct.object.visible = kitAboard;
    kitCarrier.api.setMoving(kitMoving, t);
    const kitFor = serialAt(N.kit.to);
    setData(N.kit.carrier, {
      name: 'Nacelle kit AGV', kind: 'asset', package: kitCarrier.packageId, sample: true, assetNumber: 'DEMO-AGV-0101',
      description: 'Carries a complete nacelle kit (inlet cowl, fan cowls, thrust reverser halves) from the kit station to the nacelle fit station once per takt.',
      location: status, carrying: kitAboard ? 'Nacelle kit' : '—',
    });
    setData(kitProduct.id, {
      name: 'Nacelle kit', kind: 'product', package: kitProduct.packageId, sample: true, partNumber: kitProduct.package.partNumber,
      builtFor: kitFor ? esn(kitFor) : '—', location: status,
      description: 'Inlet cowl, fan cowl halves and thrust reverser halves for one engine, delivered to the nacelle fit check.',
    });
  }

  update(0, 0); // fill in the live data before anything reads it
  return {
    stations, changed, update, afp, productObjects, TAKT, DWELL,
    // the engines on the line: each product (the order data belongs to it), the AGV carrying it, and live state
    products: products.map((p) => ({ agvId: p.agvId, productId: p.product.id, engine: p.product.object, state: () => p.state })),
    fixtureParts: fixtureParts.map((f) => ({ id: f.product.id, workCenter: f.workCenter, object: f.product.object })),
    nacelleBays,
    takt: () => ({ cycle: Math.floor(lastT / TAKT), inTakt: lastT % TAKT, dwell: DWELL, takt: TAKT }),
    /** Each nacelle work centre and the engine it builds parts for (by line slot). */
    nacelleWork: Object.entries(N.buildsForEngineAt).map(([stationId, at]) => ({ stationId, engineSlot: E.workCenters.indexOf(at) })),
  };
}
