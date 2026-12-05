// The smart-factory scene, built OIP-style from two catalogs kept apart: the factory's assets (src/catalog: building,
// bays, equipment, robots, AGVs, operators), placed by the layout (public/layout/factory.layout.json), and the products
// (src/products: engine, nacelle parts, AFP panel), which the lines create and put on the assets' mount points.
// React Three Fiber owns the scene. React renders and drives the frame loop; this module keeps
// the scene's own logic (engine simulation, line time, camera flights, picking) and exposes actions and state.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createAirflow } from '../flow.js';
import { createInspector } from '../inspector.js';
import { collectComponents } from '../engine.js';
import { instantiate, removePackage } from '../catalog/index.js';
import { saveLayoutFile, saveImportFile, readImportFile, deleteImportFile } from '../layout/layoutStore.js';
import { import3DXML } from '../importers/importModel.js';
import { productData } from '../products/index.js';
import assetData from '../layout/assetData.json';
import { loadLayout } from '../layout/loadLayout.js';
import { createLines } from '../sim/lines.js';

// Scale reference: the fan is ~1.98 m across on a LEAP-1A and 1.8 units here.
export const UNITS_PER_METER = 1.8 / 1.98;


/**
 * layout: the factory layout (public/layout/factory.layout.json, loaded by the caller). layoutSource: 'file' or
 * 'browser' (where it came from).
 */
export function createFactory({ scene, gl, camera, getControls, layout, layoutSource = 'file' }) {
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

  // Data shown in the details panel: product master data and asset data; the lines add live entries.
  const tagKind = (entries, kind) => Object.fromEntries(Object.entries(entries).map(([id, d]) => [id, { kind, ...d }]));
  const data = { ...tagKind(productData.components, 'product'), ...tagKind(assetData.stations, 'asset') };

  // Showcase engine: a product instance on display (axis along world X, intake toward -X).
  const display = layout.displays[0];
  const showcase = instantiate(display.product, { id: display.id, params: display.params, tagMeshes: false });
  showcase.object.position.fromArray(display.position);
  add(showcase.object);
  const engine = showcase.api.engine;
  const airflow = createAirflow();
  engine.group.add(airflow.points);

  // The factory: every asset instance of the layout. The AFP cell's workpiece is a product instance.
  const workpiece = instantiate(layout.lines.nacelle.afp.product, { id: 'inlet-fs-panel' });
  // instances of imported packages wait until their files are read back (restoreImports below)
  layout.packages ??= [];
  const importedIds = new Set(layout.packages.map((p) => p.id));
  const assets = loadLayout({ ...layout, assets: layout.assets.filter((a) => !importedIds.has(a.packageId)) }, {
    ctx: (a) => (a.id === layout.lines.nacelle.afp.cell ? { workpiece } : {}),
    selectable: (id) => id in data || /^agv-|kit-agv$/.test(id),
  });
  add(assets.root);
  const building = assets.get('building').api;
  const mannequin = assets.get('showcase-mannequin');

  const line = createLines({ layout, assets, data, afpWorkpiece: workpiece });
  const { TAKT, DWELL } = line;
  // ?t=<seconds> in the URL starts the lines at that time (handy for screenshots).
  let lineTime = Number(new URLSearchParams(location.search).get('t')) || 0;

  // Cutaway removes the half of the engine shells facing the default camera (z > 0).
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const settings = { cutaway: true, airflow: true, walls: true, roof: true, mannequin: true, orbit: false, lineRunning: true, throttle: 0.5 };

  // pickable things: the showcase engine's components, and every asset and product instance on the lines
  const components = new Map([...engine.components, ...collectComponents(assets.root)]);
  const inspector = createInspector({ camera, renderer: gl, roots: [engine.group, assets.root], components, data, panel: false });

  // Camera views: the showcase engine, the lines, or one station.
  const views = {
    engine: { name: 'Showcase engine', pos: new THREE.Vector3(-5.2, 1.4, 5.6), target: new THREE.Vector3(-0.8, -0.3, 0) },
    line: { name: 'Both lines (overview)', pos: new THREE.Vector3(0, 28, 16), target: new THREE.Vector3(0, -1, -16) },
    nacelle: { name: 'Nacelle line', pos: new THREE.Vector3(0, 19, -3), target: new THREE.Vector3(0, -1, -22) },
  };
  for (const st of line.stations) {
    const c = st.center;
    views[st.id] = { name: assetData.stations[st.id]?.name ?? st.title, pos: new THREE.Vector3(c.x - 3.2, 1.9, c.z + 7), target: new THREE.Vector3(c.x, 0, c.z) };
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

  // ---- imported packages (3D XML) and their instances ----
  function nextImportId() {
    let n = 1;
    while (assets.instances.has(`imported-${n}`) || layout.assets.some((a) => a.id === `imported-${n}`)) n++;
    return `imported-${n}`;
  }
  function placeImported(pkg, entry, report) {
    const inst = instantiate(pkg.id, { id: entry.id, ctx: { instanceId: entry.id } });
    inst.object.position.fromArray(entry.position);
    inst.object.rotation.y = entry.rotationY ?? 0;
    inst.parent = entry.parent ?? null;
    (entry.parent ? assets.get(entry.parent).object : assets.root).add(inst.object);
    assets.instances.set(entry.id, inst);
    inst.object.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    // pickable: its parts (or the whole) join the inspector's components, with their own base colours
    for (const [cid, c] of collectComponents(inst.object)) {
      for (const m of c.materials.values()) m.userData.baseColor = m.color.clone();
      components.set(cid, c);
    }
    const where = entry.parent ? (data[entry.parent]?.name ?? entry.parent) : 'Showcase area';
    data[entry.id] = {
      name: `${pkg.name} (imported)`, kind: pkg.kind, package: pkg.id, location: where,
      description: `${pkg.description} ${report.parts} parts, ${Math.round(report.triangles).toLocaleString()} triangles, ${report.sizeMeters.join(' × ')} m.`,
      structure: report.structure, notes: report.warnings.length ? report.warnings.join(' ') : undefined,
    };
    for (const p of inst.api.partIds) {
      data[p.id] = { name: p.name, kind: pkg.kind, package: pkg.id, partOf: `${pkg.name} (${entry.id})`, reference: p.reference, location: where };
    }
    return inst;
  }
  /** Read the layout's imported packages back from their files and place their instances. → problems found */
  async function restoreImports() {
    const problems = [];
    for (const p of layout.packages) {
      try {
        const name = p.source.file.replace(/^imports\//, '');
        const bytes = await readImportFile(name);
        const { pkg, report } = await import3DXML({ name: p.source.originalName ?? name, arrayBuffer: async () => bytes },
          { kind: p.kind, units: p.source.units, zUp: p.source.zUp, id: p.id, name: p.name });
        for (const entry of layout.assets.filter((a) => a.packageId === p.id)) placeImported(pkg, entry, report);
      } catch (e) {
        problems.push(`${p.name}: ${e.message}`);
      }
    }
    return problems;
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
      if (key === 'mannequin') mannequin.object.visible = value;
      if (key === 'orbit') { const c = getControls(); if (c) { c.autoRotate = value; c.autoRotateSpeed = 0.8; } }
    },
    setAfpSpeed(v) { line.afp?.setSpeed(v); },
    flyTo,
    flyToPoint,
    select(id) { inspector.select(id || null); },
    /**
     * Import a 3D XML file as a catalog package, place one instance (on a work centre's bay, or in the showcase
     * area), and save both to the layout. Returns the import report and where it was saved.
     */
    async importModel(file, { kind, units, zUp, placeAt }) {
      const { pkg, bytes, report } = await import3DXML(file, { kind, units, zUp });
      const fileName = `${pkg.id.replace(/^import\./, '')}.3dxml`;
      const id = nextImportId();
      const bay = placeAt && placeAt !== 'showcase' ? placeAt : null;
      const k = [...assets.instances.values()].filter((a) => a.packageId.startsWith('import.') && a.parent === bay).length;
      const entry = bay
        ? { id, packageId: pkg.id, position: [-1.9 + 1.6 * (k % 3), 0, 2.3], parent: bay }
        : { id, packageId: pkg.id, position: [4.2 + 3 * (k % 3), -1.3, 1.6 + 3 * Math.floor(k / 3)] };
      placeImported(pkg, entry, report);
      // save: the file first, then the layout that points to it
      const savedFile = await saveImportFile(fileName, bytes);
      layout.packages.push({ id: pkg.id, kind: pkg.kind, name: pkg.name, source: { format: '3DXML', file: `imports/${fileName}`, originalName: file.name, units, zUp } });
      layout.assets.push(entry);
      const saved = await saveLayoutFile(layout);
      return { id, ...report, savedTo: [saved, savedFile].some((x) => x.savedTo === 'none') ? 'none' : saved.savedTo === 'file' && savedFile.savedTo === 'file' ? 'file' : 'browser', reason: saved.reason ?? savedFile.reason };
    },
    /** Remove an imported instance from the scene and the layout (and its package and file, if no longer used). */
    async removeImported(id) {
      const inst = assets.instances.get(id);
      if (!inst || !inst.packageId.startsWith('import.')) return null;
      inst.object.removeFromParent();
      assets.instances.delete(id);
      for (const key of [...components.keys()]) if (key === id || key.startsWith(`${id}/`)) { components.delete(key); delete data[key]; }
      if (inspector.selected === id || inspector.selected?.startsWith(`${id}/`)) inspector.select(null);
      layout.assets = layout.assets.filter((a) => a.id !== id);
      if (!layout.assets.some((a) => a.packageId === inst.packageId)) {
        const pkg = layout.packages.find((p) => p.id === inst.packageId);
        layout.packages = layout.packages.filter((p) => p.id !== inst.packageId);
        removePackage(inst.packageId);
        if (pkg) await deleteImportFile(pkg.source.file.replace(/^imports\//, ''));
      }
      return saveLayoutFile(layout);
    },
    /** The imported instances now in the layout. */
    imported() {
      return layout.assets.filter((a) => a.packageId.startsWith('import.') && assets.instances.has(a.id))
        .map((a) => ({ id: a.id, name: data[a.id]?.name ?? a.id, kind: assets.get(a.id).kind, location: data[a.id]?.location ?? '' }));
    },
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
    mannequin.api.update(elapsed);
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
      nacelle: line.nacelleWork.map(({ stationId, engineSlot }) => {
        const p = line.products.map((x) => x.state()).find((st) => st && st.slot === engineSlot);
        return { stationId, serial: p ? p.serial : null, moving: p ? p.moving : false, progress: p ? p.progress : 0 };
      }),
    };
  }

  return {
    update, snapshot, actions, settings, views, data, components, inspector, line, engine, assets, layout, layoutSource,
    importsReady: restoreImports(),
    stations: line.stations,
    buildingReady: building.ready.then((r) => ({ ...r, textureFailures: building.textureFailures })),
    dispose() { for (const o of added) scene.remove(o); pmrem.dispose(); },
  };
}
