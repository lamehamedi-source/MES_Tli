import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { createEngine } from './engine.js';
import { createAirflow } from './flow.js';
import { createMannequin } from './mannequin.js';
import { createBuilding } from './building.js';
import { createInspector } from './inspector.js';
import componentData from './data/components.json';
import stationData from './data/stations.json';
import { createAssemblyLine, TAKT, DWELL } from './assemblyLine.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1f25);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, 100);
camera.position.set(-5.2, 1.4, 5.6);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(-0.8, -0.3, 0);

const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-3, 6, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
scene.add(sun, new THREE.HemisphereLight(0xbfd4ff, 0x30281f, 0.6));

// Ground outside the factory building (the building brings its own concrete floor).
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 100),
  new THREE.MeshStandardMaterial({ color: 0x2a2f37, roughness: 0.95 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.set(0, -1.33, -10);
floor.receiveShadow = true;
scene.add(floor);

// Engine axis along world X: intake faces -X, exhaust +X.
const engine = createEngine();
engine.group.rotation.z = -Math.PI / 2;
engine.group.position.x = -2;
scene.add(engine.group);

// Scale reference: the fan is ~1.98 m across on a LEAP-1A and 1.8 units here.
const UNITS_PER_METER = 1.8 / 1.98;

// Factory building from the Open Industry Project's modules: 7 × 5 sections of 10 m (70 m × 50 m), around the
// showcase engine at the front and both assembly lines behind it, with loading docks where the lines meet the
// side walls.
const building = createBuilding({
  lengthSections: 7,
  widthSections: 5,
  center: new THREE.Vector3(0, -1.3, -8.27),
  unitsPerMeter: UNITS_PER_METER,
  docksAtZ: [-11, -23],
  doorsAt: [1, 5],
});
scene.add(building.group);

// A small status line while the building loads, and its reason if it cannot load, so a problem on a
// device shows on screen rather than only in the browser console.
const buildingStatus = Object.assign(document.createElement('div'), { textContent: 'Building: loading…' });
Object.assign(buildingStatus.style, {
  position: 'fixed', left: '12px', bottom: '12px', zIndex: 5, padding: '4px 8px', borderRadius: '4px',
  background: 'rgba(15,18,23,.85)', color: '#e8edf3', font: '12px/1.4 system-ui, sans-serif', pointerEvents: 'none',
});
document.body.appendChild(buildingStatus);
building.ready.then(({ ok, error }) => {
  setTimeout(() => {
    const textureProblems = building.textureFailures;
    if (ok && textureProblems.length === 0) {
      buildingStatus.textContent = 'Building: loaded';
      setTimeout(() => buildingStatus.remove(), 4000);
    } else {
      buildingStatus.style.background = 'rgba(120,20,20,.9)';
      buildingStatus.textContent = `Building: ${ok ? 'loaded, but' : 'not loaded:'} ${[error, ...textureProblems].filter(Boolean).join('; ')}`;
    }
  }, 1500); // give the textures a moment to report
});
const mannequin = createMannequin();
mannequin.group.scale.setScalar(UNITS_PER_METER);
// Stands off to the side of the intake, facing the default camera.
mannequin.group.position.set(-3.4, floor.position.y, -0.3);
mannequin.group.rotation.y = Math.atan2(camera.position.x + 3.4, camera.position.z + 0.3);
scene.add(mannequin.group);

// Data shown by the inspector. The assembly line adds live AGV entries to it.
const allData = { ...componentData.components, ...stationData.stations };

// Seven-station engine pulse line and four-station nacelle line, behind the
// showcase engine. AGVs carry the products between stations.
const line = createAssemblyLine({ data: allData });
// ?t=<seconds> in the URL starts the lines at that time (handy for screenshots).
let lineTime = Number(new URLSearchParams(location.search).get('t')) || 0;
scene.add(line.group);

const airflow = createAirflow();
engine.group.add(airflow.points);

// Cutaway removes the half of the shells facing the default camera (z > 0).
const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

const params = {
  cutaway: true,
  airflow: true,
  mannequin: true,
  walls: true,
  roof: true,
  orbit: false,
  view: 'engine',
  lineRunning: true,
  takt: '',
  throttle: 0.5,
  status: 'Off',
  n1: '0 %',
  n2: '0 %',
  start: () => { if (sim.state === 'off' || sim.state === 'stopping') sim.state = 'starting'; },
  stop: () => { if (sim.state !== 'off') sim.state = 'stopping'; },
};
let inspector = null; // created below, once the GUI exists
const applyCutaway = () => {
  for (const m of engine.shellMaterials) m.clippingPlanes = params.cutaway ? [cutPlane] : [];
  inspector?.refresh();
};
applyCutaway();

const gui = new GUI({ title: 'LEAP-style turbofan' });
gui.add(params, 'start').name('▶ Start engine');
gui.add(params, 'stop').name('■ Shut down');
gui.add(params, 'throttle', 0, 1, 0.01).name('Throttle');
gui.add(params, 'status').name('Status').listen().disable();
gui.add(params, 'n1').name('N1 (fan)').listen().disable();
gui.add(params, 'n2').name('N2 (core)').listen().disable();
gui.add(params, 'cutaway').name('Cutaway').onChange(applyCutaway);
gui.add(params, 'airflow').name('Airflow').onChange((v) => { airflow.points.visible = v; });
gui.add(params, 'walls').name('Building walls').onChange((v) => { building.options.walls = v; });
gui.add(params, 'roof').name('Building roof').onChange((v) => { building.options.roof = v; });
gui.add(params, 'mannequin').name('Mannequin (1.75 m)').onChange((v) => { mannequin.group.visible = v; });
gui.add(params, 'orbit').name('Orbit camera').onChange((v) => { controls.autoRotate = v; });

// Component data: hover for name and serial number, click for full details.
const allComponents = new Map([...engine.components, ...line.components]);
inspector = createInspector({ camera, renderer, roots: [engine.group, line.group], components: allComponents, data: allData });
const componentNames = { '(none)': '' };
for (const id of allComponents.keys()) componentNames[allData[id]?.name ?? id] = id;
params.component = '';
const componentCtrl = gui.add(params, 'component', componentNames).name('Component');
componentCtrl.onChange((id) => inspector.select(id || null));
inspector.onSelect((id) => { params.component = id ?? ''; componentCtrl.updateDisplay(); });
controls.autoRotateSpeed = 0.8;

// Camera views: the showcase engine, the whole line, or one station.
const views = {
  engine: { pos: new THREE.Vector3(-5.2, 1.4, 5.6), target: new THREE.Vector3(-0.8, -0.3, 0) },
  line: { pos: new THREE.Vector3(0, 28, 16), target: new THREE.Vector3(0, -1, -16) },
  nacelle: { pos: new THREE.Vector3(0, 19, -3), target: new THREE.Vector3(0, -1, -22) },
};
const viewNames = { 'Showcase engine': 'engine', 'Both lines (overview)': 'line', 'Nacelle line': 'nacelle' };
for (const st of line.stations) {
  const c = st.center;
  views[st.id] = { pos: new THREE.Vector3(c.x - 3.2, 1.9, c.z + 7), target: new THREE.Vector3(c.x, 0, c.z) };
  viewNames[stationData.stations[st.id]?.name ?? st.title] = st.id;
}
let flight = null;
function flyTo(name) {
  const v = views[name];
  if (!v) return;
  flight = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), ...v };
}
gui.add(params, 'view', viewNames).name('View').onChange(flyTo);
gui.add(params, 'lineRunning').name('Run assembly lines');

// The AFP cell at nacelle station N0: playback speed of its program, and the program listing.
if (line.afp) {
  params.afpSpeed = 25;
  gui.add(params, 'afpSpeed', [1, 5, 10, 25, 50, 100]).name('AFP program speed ×').onChange((v) => line.afp.setSpeed(Number(v)));
  params.showAfp = () => showListing('AFP program · N0 inlet fixed-structure panel', line.afp.program.listing);
  gui.add(params, 'showAfp').name('Show AFP program');
}

function showListing(title, lines) {
  document.getElementById('listing')?.remove();
  const box = document.createElement('div');
  box.id = 'listing';
  Object.assign(box.style, {
    position: 'fixed', inset: '5% 8%', zIndex: 20, display: 'flex', flexDirection: 'column',
    background: 'rgba(20,24,30,.97)', color: '#e8edf3', border: '1px solid #343c47', borderRadius: '8px',
    boxShadow: '0 8px 24px rgba(0,0,0,.5)', font: '13px/1.45 system-ui, sans-serif',
  });
  const head = document.createElement('div');
  Object.assign(head.style, { display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 14px', borderBottom: '1px solid #2c333d' });
  const h = Object.assign(document.createElement('strong'), { textContent: title });
  h.style.flex = '1';
  const close = Object.assign(document.createElement('button'), { textContent: 'Close', onclick: () => box.remove() });
  Object.assign(close.style, { background: '#2563eb', color: '#fff', border: 0, borderRadius: '5px', padding: '6px 12px', cursor: 'pointer' });
  head.append(h, close);
  const pre = Object.assign(document.createElement('pre'), { textContent: lines.join('\n') });
  Object.assign(pre.style, { margin: 0, padding: '12px 14px', overflow: 'auto', flex: '1', font: '12px/1.5 ui-monospace, Menlo, Consolas, monospace', whiteSpace: 'pre' });
  box.append(head, pre);
  document.body.appendChild(box);
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') document.getElementById('listing')?.remove(); });
gui.add(params, 'takt').name('Pulse').listen().disable();
// Selecting a station (by click or dropdown) flies the camera to it.
inspector.onSelect((id) => {
  if (id && views[id] && params.view !== id) {
    params.view = id;
    gui.controllers.find((c) => c.property === 'view').updateDisplay();
    flyTo(id);
  }
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Engine simulation. n1/n2 are spool speeds (0..1), heat is combustor output.
// Each value eases toward a target with its own time constant, so the core
// spools up before the fan and the flame dies faster than the rotors slow.
const sim = { state: 'starting', n1: 0, n2: 0, heat: 0 };
const IGNITION_N2 = 0.18;
const approach = (x, target, tau, dt) => x + (target - x) * (1 - Math.exp(-dt / tau));

function stepSim(dt) {
  let n2Target = 0, n2Tau = 3, heatTarget = 0, heatTau = 0.4, n1Ratio = 1;
  switch (sim.state) {
    case 'starting':
      // Starter motor turns the core; light up once it is fast enough.
      n2Target = 0.24; n2Tau = 1.5; n1Ratio = 0.4;
      if (sim.n2 > IGNITION_N2) sim.state = 'running';
      break;
    case 'running':
      n2Target = 0.25 + 0.75 * params.throttle; n2Tau = 1.2;
      heatTarget = 0.4 + 0.6 * params.throttle; heatTau = 0.8;
      break;
    case 'stopping':
      if (sim.n2 < 0.005) sim.state = 'off';
      break;
  }
  sim.n2 = approach(sim.n2, n2Target, n2Tau, dt);
  sim.n1 = approach(sim.n1, sim.n2 * n1Ratio, 2.0, dt);
  sim.heat = approach(sim.heat, heatTarget, heatTau, dt);

  params.status = { off: 'Off', starting: 'Starting…', running: 'Running', stopping: 'Shutting down…' }[sim.state];
  params.n1 = `${Math.round(sim.n1 * 100)} %`;
  params.n2 = `${Math.round(sim.n2 * 100)} %`;
}

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  stepSim(dt);

  engine.lp.rotation.y += dt * sim.n1 * 10;
  engine.hp.rotation.y += dt * sim.n2 * 24;

  const flicker = 1 + (Math.random() - 0.5) * 0.15 * sim.heat;
  for (const m of engine.combustorMaterials) m.emissiveIntensity = sim.heat * (0.8 + 1.6 * sim.n2) * flicker;
  for (const m of engine.turbineMaterials) m.emissiveIntensity = sim.heat * sim.n2 * 0.35;

  mannequin.update(clock.elapsedTime);
  if (params.lineRunning) lineTime += dt;
  line.update(lineTime, dt);
  const untilMove = DWELL - (lineTime % TAKT);
  params.takt = untilMove > 0 ? `AGVs move in ${Math.ceil(untilMove)} s` : 'AGVs moving…';
  if (inspector.selected && line.changed.has(inspector.selected)) inspector.refresh();
  if (flight) {
    flight.t = Math.min(1, flight.t + dt / 1.2);
    const k = flight.t * flight.t * (3 - 2 * flight.t);
    camera.position.lerpVectors(flight.fromPos, flight.pos, k);
    controls.target.lerpVectors(flight.fromTarget, flight.target, k);
    if (flight.t === 1) flight = null;
  }
  inspector.update();
  if (params.airflow) airflow.update(dt, sim.n1, sim.n2, sim.heat);

  controls.update();
  building.update(camera);
  renderer.render(scene, camera);
});
