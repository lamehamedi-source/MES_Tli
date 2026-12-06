// A feeder line (lines/<id>.json, type "feeder"): builds parts for the engines of the pulse line it feeds, a few takts
// ahead: each of its operations works for the engine now at a given work centre of that line ("forEngineAt"). The
// AFP cell lays its panel, the fixtures hold the parts in work, and the kit AGV takes each finished kit to the fed
// line. It follows the fed line's pulse schedule (src/sim/schedule.js), so it runs whether or not that line is shown.
import * as THREE from 'three';
import { instantiate, getPackage } from '../catalog/index.js';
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
  const bays = Object.fromEntries(line.workCenters.map((id) => [id, assets.get(id).object]));
  const productObjects = [...fixtureParts.map((f) => f.product.object), ...(kitProduct ? [kitProduct.object] : [])];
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

    if (kit) {
      const p = pulseAt(fed, t);
      const { u, dwell, moving } = p;
      let kz = kitHomeZ;
      let kitMoving = false;
      let status = `At ${nameOf(kit.from)} · nacelle kit ready`;
      if (!moving) {
        if (u < 4) { kz = THREE.MathUtils.lerp(kitHomeZ, kit.parkZ, ease(u / 4)); kitMoving = true; status = `Moving to ${nameOf(kit.to)} with nacelle kit`; }
        else if (u < dwell / 2) { kz = kit.parkZ; status = `At ${nameOf(kit.to)} · handing over nacelle`; }
        else if (u < dwell / 2 + 4) { kz = THREE.MathUtils.lerp(kit.parkZ, kitHomeZ, ease((u - dwell / 2) / 4)); kitMoving = true; status = `Returning to ${nameOf(kit.from)} (empty)`; }
        else if (u < dwell / 2 + 5) status = `At ${nameOf(kit.from)} · loading next kit`;
      }
      kitCarrier.object.position.z = kz;
      const aboard = moving || u < dwell / 2 || u >= dwell / 2 + 5;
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
    carriers: new Set(kit ? [kit.carrier] : []),
    fixtureParts: fixtureParts.map((f) => ({ id: f.product.id, workCenter: f.workCenter, object: f.product.object })),
    snapshot: () => ({ id: line.id, type: 'feeder', name: line.name, feeds: fed.id, nacelle: work }),
  };
}
