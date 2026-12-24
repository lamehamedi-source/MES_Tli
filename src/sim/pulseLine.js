// A pulse line (lines/<id>.json, type "pulse"): AGVs carry bikes through the work centres; every takt they all move
// one station forward. It works on instances only: the carriers come from the line's assets, and the bikes are
// product instances it creates from the line's product packages and puts on the carriers' mount points. A line can
// build several models mixed ("products"; its mes block says how many: "models"): consecutive serials take the models
// in turn (the number of carriers is a multiple of their number, so each carrier keeps its model). The build state of each bike follows from the operations of the product's
// routing done on it (operation i at work centre i); the models share one routing.
import * as THREE from 'three';
import { instantiate, getPackage } from '../catalog/index.js';
import { pulseAt, esnOf, orderOf, modelIndexOf } from './schedule.js';
import { productData } from '../products/index.js';

/**
 * line: the line document. assets: the loaded instances (loadLayout). live: { setData, nameOf } from the factory.
 */
export function createPulseLine({ line, assets, live }) {
  const { setData, nameOf } = live;
  const models = (line.products?.length ? line.products : [line.product]).map((id) => getPackage(id));
  const routing = models[0].routing ?? [];
  for (const pkg of models) {
    if ((pkg.routing ?? []).length !== line.workCenters.length) {
      throw new Error(`${line.id}: ${line.workCenters.length} work centres for ${(pkg.routing ?? []).length} operations of ${pkg.id}`);
    }
  }
  if (line.carriers.length % models.length) throw new Error(`${line.id}: ${line.carriers.length} carriers for ${models.length} models (need a multiple)`);
  const worldOf = (id) => assets.get(id).object.getWorldPosition(new THREE.Vector3());
  const stations = line.workCenters.map((id) => {
    const c = worldOf(id);
    return { id, lineId: line.id, title: nameOf(id), center: new THREE.Vector3(c.x, 0, c.z) };
  });
  const slotXs = [line.buffer, ...line.workCenters, line.exit].map((id) => worldOf(id).x);
  const slotX = (slot) => slotXs[slot + 1];
  const lastSlot = line.workCenters.length - 1;
  const { mes } = line;

  if ((line.mes.models ?? 1) !== models.length) throw new Error(`${line.id}: mes.models must be ${models.length}`);
  const modelOf = (serial) => models[modelIndexOf(line.mes, serial)];
  const first = pulseAt(line, 0).units;
  const products = line.carriers.map((agvId, k) => {
    const carrier = assets.get(agvId);
    const pkg = modelOf(first[k].serial);
    const product = instantiate(pkg.id, { id: `${line.id}/unit-${k + 1}`, params: { mode: 'build' } });
    // its components are picked one by one, as <unit>/<component> (the box around the bike stands for the whole)
    for (const m of product.api.componentMeshes ?? []) m.userData.componentId = `${product.id}/${m.userData.componentId}`;
    product.api.setWhole?.(false);
    carrier.api.mounts.carry.add(product.object);
    return { k, agvId, carrier, product, pkg, state: null, partsKey: null };
  });
  // the operation (and station) that installs each component
  const installOp = new Map(routing.flatMap((op, i) => (op.installs ?? []).map((c) => [c, i])));
  const codeOf = (partNumber = '') => partNumber.split('-')[2] ?? 'PART';

  /** The live data of the components installed on a bike (when its serial or build state changes). */
  function partsData(x, serial, esn, orderNo) {
    const key = `${serial}:${x.product.api.opsDone}`;
    if (x.partsKey === key) return;
    x.partsKey = key;
    for (const cid of x.product.api.installed ?? []) {
      const c = productData.components[cid];
      if (!c) continue;
      const i = installOp.get(cid);
      setData(`${x.product.id}/${cid}`, {
        name: c.name, kind: 'product', sample: true, section: c.section, partNumber: c.partNumber,
        serialNumber: `DEMO-${codeOf(c.partNumber)}-${serial}`,
        partOf: `${x.pkg.name} · ${esn}`, orderNo,
        installedAt: i == null ? undefined : `${routing[i].op} ${routing[i].title} (${nameOf(line.workCenters[i])})`,
        inspectionBooklet: c.inspectionBooklet, notes: c.notes,
      });
    }
  }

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
      x.product.api.update?.(slot, p, dt);

      const wc = slot >= 0 ? line.workCenters[slot] : null;
      const esn = esnOf(mes, serial);
      // the whole bike is picked at the last station only (while it is docked there); before, its components
      x.product.api.setWhole?.(slot === lastSlot && !p.moving);
      partsData(x, serial, esn, orderOf(mes, serial));
      x.state = {
        lineId: line.id, agvId: x.agvId, productId: x.product.id, model: x.pkg.name, packageId: x.pkg.id, serial, esn, orderNo: orderOf(mes, serial),
        slot, moving: p.moving, travel: p.travel, progress: p.progress, stage: opsDone,
        stationId: wc, stationTitle: wc ? routing[slot].title : 'Incoming buffer',
        nextStationId: slot < lastSlot ? line.workCenters[slot + 1] : null,
        done: routing[opsDone].done,
      };
      const here = wc ? nameOf(wc) : 'Incoming buffer';
      const next = slot < lastSlot ? nameOf(line.workCenters[slot + 1]) : (line.exitName ?? 'Outgoing');
      const location = p.moving ? `Moving to ${next}` : here;
      setData(x.product.id, {
        name: `${x.pkg.name} · ${esn}`, kind: 'product', package: x.pkg.id, sample: true,
        esn, partNumber: x.pkg.partNumber, location, carrier: nameOf(x.agvId), buildStage: routing[opsDone].done,
        description: `${line.unitName ?? 'Unit'} in build on the ${line.name}. Operation ${wc ? routing[slot].op : '—'} ${wc ? routing[slot].title : 'waiting to enter the line'}.`,
      });
      setData(x.agvId, {
        name: `${line.name} · AGV ${x.k + 1}`, kind: 'asset', package: x.carrier.packageId, sample: true,
        assetNumber: `DEMO-AGV-${line.id.toUpperCase()}-${String(x.k + 1).padStart(2, '0')}`,
        description: 'Automated guided vehicle on the pulse line. Every takt, all AGVs move one station forward together.',
        location, carrying: esn, state: p.moving ? 'Moving' : 'Docked at station',
      });
    }
  }

  /**
   * Register each bike as a whole in the inspector's components (from its component parts, so the whole bike lights
   * up when hovered or selected). components: the map from collectComponents, with the parts already in it.
   */
  function registerWhole(components) {
    for (const x of products) {
      const own = components.get(x.product.id) ?? { meshes: [], materials: new Map() };
      const whole = { meshes: [...own.meshes], materials: new Map(own.materials) };
      for (const [id, c] of components) {
        if (!id.startsWith(`${x.product.id}/`)) continue;
        whole.meshes.push(...c.meshes);
        for (const [k, v] of c.materials) whole.materials.set(`${id}:${k.uuid}`, v);
      }
      components.set(x.product.id, whole);
    }
  }

  return {
    id: line.id, type: 'pulse', line, stations, update, registerWhole,
    carriers: new Set(line.carriers),
    // the bikes on the line: each product (the order data belongs to it), the AGV carrying it, and live state
    products: products.map((x) => ({ lineId: line.id, agvId: x.agvId, productId: x.product.id, object: x.product.object, state: () => x.state })),
    productObjects: products.map((x) => x.product.object),
    snapshot: () => ({
      id: line.id, type: 'pulse', name: line.name, tagPrefix: line.tagPrefix,
      takt: { untilMove: last.dwell - last.u, moving: last.moving, takt: last.takt, dwell: last.dwell },
      products: products.map((x) => x.state).filter(Boolean),
    }),
  };
}
