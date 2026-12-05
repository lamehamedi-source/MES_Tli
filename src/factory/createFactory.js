// The smart-factory scene: lights, ground, factory building, showcase engine, mannequin, assembly lines and the AFP
// cell, built into a scene that React Three Fiber owns. React renders and drives the frame loop; this module keeps
// the scene's own logic (engine simulation, line time, camera flights, picking) and exposes actions and state.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createEngine } from '../engine.js';
import { createAirflow } from '../flow.js';
import { createMannequin } from '../mannequin.js';
import { createBuilding } from '../building.js';
import { createInspector } from '../inspector.js';
import componentData from '../data/components.json';
import stationData from '../data/stations.json';
import { createAssemblyLine, TAKT, DWELL } from '../assemblyLine.js';

// Scale reference: the fan is ~1.98 m across on a LEAP-1A and 1.8 units here.
export const UNITS_PER_METER = 1.8 / 1.98;

// nacelle station → slot (0-based station index) of the engine whose parts it is building
const NACELLE_WORK = [
  { stationId: 'nacelle-1', engineSlot: 1 },
  { stationId: 'nacelle-2', engineSlot: 2 },
  { stationId: 'nacelle-3', engineSlot: 3 },
];

export function createFactory({ scene, gl, camera, getControls }) {
  const added = [];
  const add = (...objs) => { scene.add(...objs); added.push(...objs); };

  gl.localClippingEnabled = true;
  scene.background = new THREE.Color(0x1b1f25);
  const pmrem = new THREE.PMREMGenerator(gl);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-3, 6, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  add(sun, new THREE.HemisphereLight(0xbfd4ff, 0x30281f, 0.6));

  // Ground outside the factory building (the building brings its own concrete floor).
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 100), new THREE.MeshStandardMaterial({ color: 0x2a2f37, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -1.33, -10);
  floor.receiveShadow = true;
  add(floor);

  // Showcase engine: axis along world X, intake toward -X.
  const engine = createEngine();
  engine.group.rotation.z = -Math.PI / 2;
  engine.group.position.x = -2;
  add(engine.group);
  const airflow = createAirflow();
  engine.group.add(airflow.points);

  // Factory building: 7 × 5 sections of 10 m around the showcase engine and both lines.
  const building = createBuilding({
    lengthSections: 7, widthSections: 5, center: new THREE.Vector3(0, -1.3, -8.27),
    unitsPerMeter: UNITS_PER_METER, docksAtZ: [-11, -23], doorsAt: [1, 5],
  });
  add(building.group);

  const mannequin = createMannequin();
  mannequin.group.scale.setScalar(UNITS_PER_METER);
  mannequin.group.position.set(-3.4, -1.33, -0.3);
  mannequin.group.rotation.y = Math.atan2(-5.2 + 3.4, 5.6 + 0.3);
  add(mannequin.group);

  // Data shown in the details panel; the assembly line adds live AGV entries to it.
  const data = { ...componentData.components, ...stationData.stations };
  const line = createAssemblyLine({ data });
  add(line.group);
  // ?t=<seconds> in the URL starts the lines at that time (handy for screenshots).
  let lineTime = Number(new URLSearchParams(location.search).get('t')) || 0;

  // Cutaway removes the half of the engine shells facing the default camera (z > 0).
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const settings = { cutaway: true, airflow: true, walls: true, roof: true, mannequin: true, orbit: false, lineRunning: true, throttle: 0.5 };

  const components = new Map([...engine.components, ...line.components]);
  const inspector = createInspector({ camera, renderer: gl, roots: [engine.group, line.group], components, data, panel: false });

  // Camera views: the showcase engine, the lines, or one station.
  const views = {
    engine: { name: 'Showcase engine', pos: new THREE.Vector3(-5.2, 1.4, 5.6), target: new THREE.Vector3(-0.8, -0.3, 0) },
    line: { name: 'Both lines (overview)', pos: new THREE.Vector3(0, 28, 16), target: new THREE.Vector3(0, -1, -16) },
    nacelle: { name: 'Nacelle line', pos: new THREE.Vector3(0, 19, -3), target: new THREE.Vector3(0, -1, -22) },
  };
  for (const st of line.stations) {
    const c = st.center;
    views[st.id] = { name: stationData.stations[st.id]?.name ?? st.title, pos: new THREE.Vector3(c.x - 3.2, 1.9, c.z + 7), target: new THREE.Vector3(c.x, 0, c.z) };
  }
  let flight = null;
  function flyTo(id) {
    const v = views[id];
    const controls = getControls();
    if (!v || !controls) return;
    flight = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), ...v };
  }
  /** Fly to look at a world point from the default station angle (used for production orders). */
  function flyToPoint(p) {
    const controls = getControls();
    if (!controls) return;
    flight = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), pos: new THREE.Vector3(p.x - 3.2, 2.4, p.z + 7), target: p.clone() };
  }

  // Engine simulation: n1/n2 are spool speeds (0..1), heat is combustor output; each eases toward a target with its
  // own time constant, so the core spools up before the fan and the flame dies faster than the rotors slow.
  const sim = { state: 'starting', n1: 0, n2: 0, heat: 0 };
  const IGNITION_N2 = 0.18;
  const approach = (x, target, tau, dt) => x + (target - x) * (1 - Math.exp(-dt / tau));
  function stepSim(dt) {
    let n2Target = 0, n2Tau = 3, heatTarget = 0, heatTau = 0.4, n1Ratio = 1;
    if (sim.state === 'starting') {
      n2Target = 0.24; n2Tau = 1.5; n1Ratio = 0.4;
      if (sim.n2 > IGNITION_N2) sim.state = 'running';
    } else if (sim.state === 'running') {
      n2Target = 0.25 + 0.75 * settings.throttle; n2Tau = 1.2;
      heatTarget = 0.4 + 0.6 * settings.throttle; heatTau = 0.8;
    } else if (sim.state === 'stopping' && sim.n2 < 0.005) {
      sim.state = 'off';
    }
    sim.n2 = approach(sim.n2, n2Target, n2Tau, dt);
    sim.n1 = approach(sim.n1, sim.n2 * n1Ratio, 2.0, dt);
    sim.heat = approach(sim.heat, heatTarget, heatTau, dt);
  }

  const actions = {
    start() { if (sim.state === 'off' || sim.state === 'stopping') sim.state = 'starting'; },
    stop() { if (sim.state !== 'off') sim.state = 'stopping'; },
    set(key, value) {
      settings[key] = value;
      if (key === 'cutaway') for (const m of engine.shellMaterials) m.clippingPlanes = value ? [cutPlane] : [];
      if (key === 'airflow') airflow.points.visible = value;
      if (key === 'walls') building.options.walls = value;
      if (key === 'roof') building.options.roof = value;
      if (key === 'mannequin') mannequin.group.visible = value;
      if (key === 'orbit') { const c = getControls(); if (c) { c.autoRotate = value; c.autoRotateSpeed = 0.8; } }
    },
    setAfpSpeed(v) { line.afp?.setSpeed(v); },
    flyTo,
    flyToPoint,
    select(id) { inspector.select(id || null); },
  };
  actions.set('cutaway', true);

  let elapsed = 0;
  function update(dt) {
    elapsed += dt;
    stepSim(dt);
    engine.lp.rotation.y += dt * sim.n1 * 10;
    engine.hp.rotation.y += dt * sim.n2 * 24;
    const flicker = 1 + (Math.random() - 0.5) * 0.15 * sim.heat;
    for (const m of engine.combustorMaterials) m.emissiveIntensity = sim.heat * (0.8 + 1.6 * sim.n2) * flicker;
    for (const m of engine.turbineMaterials) m.emissiveIntensity = sim.heat * sim.n2 * 0.35;
    mannequin.update(elapsed);
    if (settings.lineRunning) lineTime += dt;
    line.update(lineTime, dt);
    if (flight) {
      const controls = getControls();
      flight.t = Math.min(1, flight.t + dt / 1.2);
      const k = flight.t * flight.t * (3 - 2 * flight.t);
      camera.position.lerpVectors(flight.fromPos, flight.pos, k);
      controls?.target.lerpVectors(flight.fromTarget, flight.target, k);
      if (flight.t === 1) flight = null;
    }
    inspector.update();
    if (settings.airflow) airflow.update(dt, sim.n1, sim.n2, sim.heat);
    building.update(camera);
  }

  /** A snapshot of the scene's live state, for the stores (sampled a few times a second). */
  function snapshot() {
    const untilMove = DWELL - (lineTime % TAKT);
    return {
      engine: { state: sim.state, n1: sim.n1, n2: sim.n2, heat: sim.heat, throttle: settings.throttle },
      lineTime,
      takt: { untilMove, moving: untilMove <= 0, takt: TAKT, dwell: DWELL },
      afp: line.afp ? { ...line.afp.status } : null,
      products: line.products.map((p) => p.state()).filter(Boolean),
      // Each nacelle station builds the parts for the engine that reaches station 6 a few takts later: N1 for the
      // engine now at station 2, N2 at station 3, N3 at station 4 (N4 kits it while that engine is at station 5).
      nacelle: NACELLE_WORK.map(({ stationId, engineSlot }) => {
        const p = line.products.map((x) => x.state()).find((st) => st && st.slot === engineSlot);
        return { stationId, serial: p ? p.serial : null, moving: p ? p.moving : false, progress: p ? p.progress : 0 };
      }),
    };
  }

  return {
    update, snapshot, actions, settings, views, data, components, inspector, line, engine,
    stations: line.stations,
    buildingReady: building.ready.then((r) => ({ ...r, textureFailures: building.textureFailures })),
    dispose() { for (const o of added) scene.remove(o); pmrem.dispose(); },
  };
}
