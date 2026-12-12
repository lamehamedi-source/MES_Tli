// The pulse schedule of a line, as a pure function of time: where every carrier is, which engine (serial) it
// carries, how far the takt has got. The pulse line moves its AGVs from it, and a feeder line works for the engines
// of the line it feeds from it too, whether or not that line is in the scene.
export const ease = (t) => t * t * (3 - 2 * t);

/** line: a pulse line document (lines/<id>.json). t: line time in seconds. */
export function pulseAt(line, t) {
  const { dwell, move } = line.pulse;
  const takt = dwell + move;
  const cycle = Math.floor(t / takt);
  const u = t - cycle * takt;
  const moving = u >= dwell;
  const C = line.carriers.length;
  return {
    takt, dwell, move, cycle, u, moving,
    progress: moving ? 1 : u / dwell,
    travel: moving ? ease((u - dwell) / move) : 0,
    // slot -1 is the incoming buffer, 0..n-1 the work centres; one engine per carrier at a time
    units: line.carriers.map((agvId, k) => ({
      k, agvId,
      slot: ((k + cycle) % C) - 1,
      serial: line.mes.firstSerial + Math.floor((k + cycle) / C) * C + k,
    })),
  };
}

/** The engine at a work centre of a pulse line at time t, or null. → { serial, moving, progress } */
export function engineAt(line, workCenter, t) {
  const p = pulseAt(line, t);
  const slot = line.workCenters.indexOf(workCenter);
  const unit = p.units.find((x) => x.slot === slot);
  return unit ? { serial: unit.serial, moving: p.moving, progress: p.progress } : null;
}

/** MES numbering of a line (its "mes" block): engine serial number and production order of a serial. */
export const esnOf = (mes, serial) => `${mes.esnPrefix}${serial}`;
export const orderOf = (mes, serial) => `${mes.orderPrefix}${mes.firstOrder + Math.floor((serial - mes.firstSerial) / mes.unitsPerOrder)}`;
