// A pulse line (lines/<id>.json, type "pulse"): AGVs carry engines through the work centres; every takt they all move
// one station forward. It works on instances only: the carriers come from the line's assets, and the engines are
// product instances it creates from the line's product package and puts on the carriers' mount points. The build state
// of each engine follows from the operations of the product's routing done on it (operation i at work centre i).
import * as THREE from 'three';
import { instantiate, getPackage } from '../catalog/index.js';
import { pulseAt, esnOf, orderOf } from './schedule.js';

const deg = THREE.MathUtils.degToRad;

/**
 * line: the line document. assets: the loaded instances (loadLayout). live: { setData, nameOf } from the factory.
 */
export function createPulseLine({ line, assets, live }) {
  const { setData, nameOf } = live;
  const pkg = getPackage(line.product);
  const routing = pkg.routing ?? [];
  if (routing.length !== line.workCenters.length) {
    throw new Error(`${line.id}: ${line.workCenters.length} work centres for ${routing.length} operations of ${pkg.id}`);
  }
  const fitOpIndex = routing.findIndex((op) => op.op === line.nacelleFitOp);
  const worldOf = (id) => assets.get(id).object.getWorldPosition(new THREE.Vector3());
  const stations = line.workCenters.map((id) => {
    const c = worldOf(id);
    return { id, lineId: line.id, title: nameOf(id), center: new THREE.Vector3(c.x, 0, c.z) };
  });
  const slotXs = [line.buffer, ...line.workCenters, line.exit].map((id) => worldOf(id).x);
  const slotX = (slot) => slotXs[slot + 1];
  const lastSlot = line.workCenters.length - 1;
  const { mes } = line;

  const products = line.carriers.map((agvId, k) => {
    const carrier = assets.get(agvId);
    const product = instantiate(line.product, { id: `${line.id}/unit-${k + 1}`, params: { mode: 'build' } });
    carrier.api.mounts.carry.add(product.object);
    return { k, agvId, carrier, product, state: null };
  });

  let last = pulseAt(line, 0);
  function update(t, dt) {
    const p = pulseAt(line, t);
    last = p;
    for (const unit of p.units) {
      const x = products[unit.k];
      const { slot, serial } = unit;
      x.carrier.object.position.x = THREE.MathUtils.lerp(slotX(slot), slotX(slot + 1), p.travel);
      x.carrier.api.setMoving(p.moving, t);
      // operations done: the one at this station counts from halfway through the work
      const opsDone = slot < 0 ? 0 : Math.max(0, p.moving || p.progress >= 0.5 ? slot : slot - 1);
      x.product.api.setOpsDone(opsDone);
      const cowlsOpen = slot === fitOpIndex && !p.moving && p.progress >= 0.5 && p.progress < 0.85;
      x.product.api.easeCowls(cowlsOpen ? deg(40) : 0, dt);

      const wc = slot >= 0 ? line.workCenters[slot] : null;
      const esn = esnOf(mes, serial);
      x.state = {
        lineId: line.id, agvId: x.agvId, productId: x.product.id, serial, esn, orderNo: orderOf(mes, serial),
        slot, moving: p.moving, travel: p.travel, progress: p.progress, stage: opsDone,
        stationId: wc, stationTitle: wc ? routing[slot].title : 'Incoming buffer',
        nextStationId: slot < lastSlot ? line.workCenters[slot + 1] : null,
        done: routing[opsDone].done,
      };
      const here = wc ? nameOf(wc) : 'Incoming buffer';
      const next = slot < lastSlot ? nameOf(line.workCenters[slot + 1]) : 'Test cell';
      const location = p.moving ? `Moving to ${next}` : here;
      setData(x.product.id, {
        name: `${pkg.name} · ${esn}`, kind: 'product', package: pkg.id, sample: true,
        esn, partNumber: pkg.partNumber, location, carrier: nameOf(x.agvId), buildStage: routing[opsDone].done,
        description: `Engine in build on the ${line.name}. Operation ${wc ? routing[slot].op : '—'} ${wc ? routing[slot].title : 'waiting to enter the line'}.`,
      });
      setData(x.agvId, {
        name: `${line.name} · AGV ${x.k + 1}`, kind: 'asset', package: x.carrier.packageId, sample: true,
        assetNumber: `DEMO-AGV-${line.id.toUpperCase()}-${String(x.k + 1).padStart(2, '0')}`,
        description: 'Automated guided vehicle on the pulse line. Every takt, all AGVs move one station forward together.',
        location, carrying: esn, state: p.moving ? 'Moving' : 'Docked at station',
      });
    }
  }

  return {
    id: line.id, type: 'pulse', line, stations, update,
    carriers: new Set(line.carriers),
    // the engines on the line: each product (the order data belongs to it), the AGV carrying it, and live state
    products: products.map((x) => ({ lineId: line.id, agvId: x.agvId, productId: x.product.id, engine: x.product.object, state: () => x.state })),
    productObjects: products.map((x) => x.product.object),
    snapshot: () => ({
      id: line.id, type: 'pulse', name: line.name, tagPrefix: line.tagPrefix,
      takt: { untilMove: last.dwell - last.u, moving: last.moving, takt: last.takt, dwell: last.dwell },
      products: products.map((x) => x.state).filter(Boolean),
    }),
  };
}
