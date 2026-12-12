// Airflow particles through the engine, in the engine's lathe space
// (axis = +Y, intake at y=0). Bypass air goes around the core; core air is
// heated in the combustor and leaves as hot exhaust.
import * as THREE from 'three';
import { radiusAt, CASING, HUB, COWL_OUTER, NACELLE_INNER } from './engine.js';

const START = -1.2;  // where particles spawn, ahead of the intake
const END = 6.0;     // where they are recycled, behind the exhaust
const COMBUSTOR = 2.2;

const lerp = THREE.MathUtils.lerp;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Inner and outer radius of each stream at axial station y.
function bypassBounds(y) {
  if (y < 0) {
    const t = clamp01(-y / -START);
    return [lerp(0.5, 0.6, t), lerp(0.88, 1.1, t)];
  }
  if (y < 0.85) return [0.5, radiusAt(NACELLE_INNER, Math.max(y, 0.02)) - 0.02];
  if (y < 2.6) {
    return [radiusAt(COWL_OUTER, y) + 0.015, radiusAt(NACELLE_INNER, y) - 0.015];
  }
  // Behind the fan nozzle the jet follows the core cowl and spreads slowly.
  const spread = (y - 2.6) * 0.04;
  return [radiusAt(COWL_OUTER, Math.min(y, 3.45)) + 0.015, 0.8 + spread];
}

function coreBounds(y) {
  if (y < 0) {
    const t = clamp01(-y / -START);
    return [lerp(0.08, 0.05, t), lerp(0.45, 0.5, t)];
  }
  if (y < 0.85) return [lerp(0.1, 0.31, clamp01(y / 0.85)), 0.46];
  if (y < 3.45) return [radiusAt(HUB, y) + 0.01, radiusAt(CASING, y) - 0.01];
  // Exhaust: hugs the plug until its tip, then spreads.
  const plug = y < 4.04 ? lerp(0.26, 0, clamp01((y - 3.4) / 0.64)) : 0;
  return [plug, 0.39 + Math.max(0, y - 3.45) * 0.05];
}

const COLD_BYPASS = new THREE.Color(0x3d9bff);
const COLD_CORE = new THREE.Color(0x7b6cff);
const HOT = new THREE.Color(0xff7a1a);
const HOTTEST = new THREE.Color(0xffd35a);
const SMOKE = new THREE.Color(0x9a6a4a);

export function createAirflow(count = 3000) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 0.035,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  // Per-particle state. About a third of the particles go through the core,
  // which roughly matches the screen area of the two streams.
  const isCore = new Uint8Array(count);
  const y = new Float32Array(count);
  const theta = new Float32Array(count);
  const frac = new Float32Array(count);
  const jitter = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    isCore[i] = Math.random() < 0.35 ? 1 : 0;
    y[i] = lerp(START, END, Math.random());
    theta[i] = Math.random() * Math.PI * 2;
    frac[i] = Math.random();
    jitter[i] = 0.8 + Math.random() * 0.4;
  }

  const color = new THREE.Color();

  // n1, n2: spool speeds (0..1). heat: combustor intensity (0..1).
  function update(dt, n1, n2, heat) {
    material.opacity = Math.min(1, n1 * 2.5) * 0.85;
    if (n1 < 0.005) return;

    for (let i = 0; i < count; i++) {
      const core = isCore[i] === 1;
      let yi = y[i];

      // Axial speed: bypass air is driven by the fan; core air speeds up
      // through the turbine and nozzle once it is heated.
      let speed = core ? 1.4 * n2 : 2.2 * n1;
      if (core && yi > COMBUSTOR) speed *= 1 + 1.6 * heat;
      yi += dt * speed * jitter[i];

      // Swirl behind rotating stages; guide vanes straighten the flow.
      const swirl = core ? (yi > 0.6 && yi < 3.3 ? 1.2 : 0.2) : (yi > 0.5 && yi < 1.3 ? 1.5 : 0.1);
      theta[i] += dt * swirl * n1;

      if (yi > END) {
        yi = START + Math.random() * 0.3;
        theta[i] = Math.random() * Math.PI * 2;
        frac[i] = Math.random();
      }
      y[i] = yi;

      const [r0, r1] = core ? coreBounds(yi) : bypassBounds(yi);
      const r = lerp(r0, r1, frac[i]);
      positions[i * 3] = r * Math.cos(theta[i]);
      positions[i * 3 + 1] = yi;
      positions[i * 3 + 2] = r * Math.sin(theta[i]);

      if (!core) {
        color.copy(COLD_BYPASS);
      } else if (yi < COMBUSTOR) {
        // Compression warms the air slightly.
        color.copy(COLD_CORE).lerp(HOT, clamp01((yi - 1.4) / 0.8) * 0.25 * heat);
      } else if (yi < 2.6) {
        color.copy(COLD_CORE).lerp(HOTTEST, heat);
      } else {
        // Cools through the turbines and the exhaust plume.
        const t = clamp01((yi - 2.6) / 3.2);
        color.copy(HOTTEST).lerp(HOT, Math.min(1, t * 2)).lerp(SMOKE, t);
        color.lerp(COLD_CORE, 1 - heat);
      }
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
  }

  return { points, update };
}
