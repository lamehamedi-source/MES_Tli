// The smart-factory scene, built OIP-style from the factory repository on the server (public/factory): the site
// (building, showcase), the production lines chosen to monitor (each line file holds its asset instances, its flow
// and its MES numbering) and the package catalog. Assets are placed from the line files; products (e-bikes, battery
// parts, the module in the weld cell) are created by the line simulations and put on the assets' mount points.
// React Three Fiber owns the scene. React renders and drives the frame loop; this module keeps
// the scene's own logic (showcase ride simulation, line time, camera flights, picking) and exposes actions and state.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createInspector } from '../inspector.js';
import { createFlyControls } from './flyControls.js';
import { collectComponents } from '../components.js';
import { instantiate, getPackage, hasPackage, removePackage, listPackages } from '../catalog/index.js';
import { saveJson, saveModel, savePackage, remove, addEquipment, removeEquipment } from './repoStore.js';
import { loadImported } from './loadCatalog.js';
import { import3DXML, modelFileName } from '../importers/importModel.js';
import { productData } from '../products/index.js';
import { loadLayout } from '../layout/loadLayout.js';
import { createPulseLine } from '../sim/pulseLine.js';
import { createFeederLine } from '../sim/feederLine.js';
import { createPlanRun } from '../operations/planRun.js';
import { STATUS, statusText } from '../operations/status.js';

// Scale: 1 scene unit is 1.1 m.
export const UNITS_PER_METER = 1 / 1.1;

/** The showcase bike's assist levels: name, motor support (× rider power), top speed, consumption (Wh/km). */
export const ASSIST = [
  { name: 'Off', support: 0, speed: 17, whPerKm: 0 },
  { name: 'Eco', support: 0.6, speed: 21, whPerKm: 5 },
  { name: 'Tour', support: 1.4, speed: 23.5, whPerKm: 8 },
  { name: 'Sport', support: 2.4, speed: 25, whPerKm: 11 },
  { name: 'Turbo', support: 3.4, speed: 25, whPerKm: 15 },
];
const BATTERY_WH = 540;
const RIDER_W = 120;
const WHEEL_R = 0.351; // m

/** Instances added in the app: imported models and packages placed from the catalog. */
export const isAdded = (id) => /^(imported|placed)-\d+$/.test(id);

/** The lines a selection shows: one line id, or 'all'. Unknown ids show the site's default line. */
export function linesOf(repo, selection) {
  const ids = repo.site.lines.map((l) => l.id).filter((id) => repo.lines[id]);
  if (selection === 'all') return ids;
  return ids.includes(selection) ? [selection] : ids.includes(repo.site.defaultLine) ? [repo.site.defaultLine] : ids.slice(0, 1);
}

/**
 * repo: the factory repository (loadRepository), with its catalog applied and imported packages registered.
 * selection: the line to monitor (a line id) or 'all'. importReports: what the importer found in each imported
 * package's file (for the details panel).
 */
export function createFactory({ scene, gl, camera, getControls, repo, selection, importReports = {}, operations = null }) {
  const { site } = repo;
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

  // Data shown in the details panel: product master data and every line's work-centre data; the lines add live
  // entries (carriers, products) as they run.
  const tagKind = (entries, kind) => Object.fromEntries(Object.entries(entries).map(([id, d]) => [id, { kind, ...d }]));
  const data = { ...tagKind(productData.components, 'product') };
  for (const doc of Object.values(repo.lines)) Object.assign(data, tagKind(doc.workCenterData ?? {}, 'asset'));
  const nameOf = (id) => data[id]?.name ?? id;
  const changed = new Set();
  const setData = (id, entry) => {
    const key = JSON.stringify(entry);
    if (data[id]?._key === key) return;
    data[id] = { ...entry, _key: key };
    changed.add(id);
  };
  const live = { setData, nameOf, get: (id) => data[id] };

  // Showcase bike: a product instance on display (riding toward world +X, on rollers).
  const display = site.displays[0];
  const showcase = instantiate(display.product, { id: display.id, params: display.params, tagMeshes: false });
  showcase.object.position.fromArray(display.position);
  add(showcase.object);
  const bike = showcase.api.bike;

  // The factory: the site's asset instances and those of the lines shown. Instances of packages that could not be
  // loaded (an imported model whose file is missing) are left out and reported.
  const lineIds = linesOf(repo, selection);
  const docs = lineIds.map((id) => repo.lines[id]);
  const feederDoc = docs.find((d) => d.type === 'feeder' && d.cell);
  const workpiece = feederDoc ? instantiate(feederDoc.cell.product, { id: `${feederDoc.id}/cell-workpiece`, params: feederDoc.cell.params }) : null;
  const owners = new Map(); // instance id → the document it is saved in ('site.json' or 'lines/<id>.json')
  const entries = [];
  const problems = [...(repo.problems ?? [])];
  const missing = new Set();
  for (const [file, list] of [['site.json', site.assets], ...docs.map((d) => [`lines/${d.id}.json`, d.assets])]) {
    for (const a of list) {
      if (missing.has(a.parent) || !hasPackage(a.packageId)) { missing.add(a.id); continue; }
      owners.set(a.id, file);
      entries.push(a);
    }
  }
  if (missing.size) problems.push(`${missing.size} instance(s) left out: their package is not in the catalog`);
  const carrierIds = new Set(docs.flatMap((d) => [...(d.carriers ?? []), ...(d.kit ? [d.kit.carrier] : []), ...(d.milkRun ? [d.milkRun.carrier] : [])]));
  const assets = loadLayout({ assets: entries }, {
    ctx: (a) => (feederDoc && a.id === feederDoc.cell.cell ? { workpiece } : {}),
    selectable: (id) => id in data || carrierIds.has(id) || isAdded(id),
  });
  add(assets.root);
  const building = assets.get('building').api;
  const mannequin = assets.get('showcase-mannequin');

  // the line simulations: a feeder line works for the units of the line it feeds, shown or not
  const sims = docs.map((doc) => (doc.type === 'pulse'
    ? createPulseLine({ line: doc, assets, live })
    : createFeederLine({ line: doc, fed: repo.lines[doc.feeds], assets, cellWorkpiece: workpiece, live })));
  const pulseSims = sims.filter((s) => s.type === 'pulse');
  const feederSims = sims.filter((s) => s.type === 'feeder');
  const stations = sims.flatMap((s) => s.stations);
  const cell = feederSims.find((s) => s.cell)?.cell ?? null;
  // The plan run (operations data): the lines work during their shifts and a stop holds them, so each simulation
  // runs on its line's work time; nights and weekends are skipped. Without operations data, plain line time.
  const plan = operations ? createPlanRun(operations, { lines: repo.lines }) : null;
  const simTime = (l, t) => (plan ? plan.workTime(l.id, t) : t);
  // ?t=<seconds> in the URL starts the lines at that time (handy for screenshots).
  let lineTime = Number(new URLSearchParams(location.search).get('t')) || 0;
  if (plan) lineTime = plan.skipOffShift(lineTime);
  for (const l of sims) l.update(simTime(l, lineTime), 0); // fill in the live state before anything reads it

  // the status of each work centre shown, on its bay markings, its monitor and in its details (a few times a second)
  const wcData = Object.assign({}, ...Object.values(repo.lines).map((d) => d.workCenterData ?? {}));
  let planView = null;
  let statusAge = Infinity;
  function updateStatus(dt) {
    if (!plan || (statusAge += dt) < 0.25) return;
    statusAge = 0;
    planView = plan.snapshot(lineTime, docs.map((d) => d.id));
    for (const l of planView.lines) {
      for (const [wc, st] of Object.entries(l.states)) {
        const color = STATUS[st.state]?.color ?? null;
        const text = statusText(st, nameOf);
        assets.get(wc)?.api?.setStatus?.(color);
        assets.get(`${wc}/monitor`)?.api?.setStatus?.({ color, text });
        if (wcData[wc]) setData(wc, { ...wcData[wc], status: text });
      }
    }
  }

  // Cutaway removes the half of the battery casing facing the default camera (z > 0), showing the cells inside.
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), display.position[2] ?? 0);
  const settings = { cutaway: true, walls: true, roof: true, mannequin: true, orbit: false, fly: false, lineRunning: true, assist: 2 };

  // pickable things: the showcase bike's components, and every asset and product instance on the lines
  const components = new Map([...bike.components, ...collectComponents(assets.root)]);
  const inspector = createInspector({ camera, renderer: gl, roots: [bike.group, assets.root], components, data, panel: false });

  // Camera views: the site's (showcase, overview), each line shown, each work centre.
  const v3 = (xs) => new THREE.Vector3().fromArray(xs);
  const views = {};
  for (const [id, v] of Object.entries(site.views ?? {})) views[id] = { name: v.name, pos: v3(v.pos), target: v3(v.target) };
  if (docs.length === 1) delete views.overview; // one line: its own view is the overview
  for (const doc of docs) if (doc.view) views[`line:${doc.id}`] = { name: doc.name, pos: v3(doc.view.pos), target: v3(doc.view.target) };
  for (const st of stations) {
    const c = st.center;
    views[st.id] = { name: nameOf(st.id), pos: new THREE.Vector3(c.x - 3.2, 1.9, c.z + 7), target: new THREE.Vector3(c.x, 0, c.z) };
  }
  let flight = null;
  const fly = createFlyControls({
    camera, dom: gl.domElement, getControls,
    bounds: { minX: building.bounds.minX, maxX: building.bounds.maxX, minY: -1.4, maxY: building.bounds.eaveY, minZ: building.bounds.minZ, maxZ: building.bounds.maxZ },
    onStart: () => { flight = null; },
  });
  function flyTo(id) {
    const v = views[id];
    const controls = getControls();
    if (!v || !controls) return;
    flight = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), ...v };
  }
  /** Fly to a camera position looking at a target. */
  function flyToPose(pos, target, follow = null) {
    const controls = getControls();
    if (!controls) return;
    flight = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), pos, target };
    // a moving object (an AGV): the end of the flight moves with it
    if (follow) flight.follow = { object: follow, start: follow.getWorldPosition(new THREE.Vector3()), moved: new THREE.Vector3() };
  }
  /** The line monitored (or the overview for all lines). */
  const homeView = () => (views[`line:${selection}`] ? `line:${selection}` : 'overview');
  /** Straight down onto the line monitored (all lines: the whole site). */
  function topView() {
    const v = views[homeView()];
    const target = v ? v.target.clone() : new THREE.Vector3();
    const height = selection === 'all' || !views[`line:${selection}`] ? 85 : 45;
    flyToPose(target.clone().add(new THREE.Vector3(0, height, 0.01)), target);
  }
  /**
   * Frame what is selected (a machine, AGV, bike or component), keeping the direction the camera looks from, like
   * "focus selection" (F) in the Godot editor. Returns false when nothing is selected.
   */
  function flyToSelected() {
    const id = inspector.selected;
    if (!id) return false;
    const box = new THREE.Box3();
    const c = components.get(id);
    let follow = null;
    if (c?.meshes?.length) { for (const m of c.meshes) box.expandByObject(m); follow = c.meshes[0]; }
    else if (assets.get(id)) { follow = assets.get(id).object; box.setFromObject(follow); }
    if (box.isEmpty()) return false;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const distance = Math.max(1.5, (sphere.radius * 1.3) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)));
    const controls = getControls();
    const from = camera.position.clone().sub(controls ? controls.target : sphere.center);
    if (from.lengthSq() < 1e-6) from.set(-1, 0.6, 1.4);
    from.normalize();
    if (from.y < 0.15) from.y = 0.15; // never from under the floor
    flyToPose(sphere.center.clone().addScaledVector(from.normalize(), distance), sphere.center.clone(), follow);
    return true;
  }
  // F (like Godot) or a double-click: fly to what is selected (a click selects it first)
  const onFocusKey = (e) => {
    const t = e.target;
    if (e.code !== 'KeyF' || e.ctrlKey || e.metaKey || e.altKey || (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
    if (flyToSelected()) e.preventDefault();
  };
  const onDoubleClick = () => flyToSelected();
  window.addEventListener('keydown', onFocusKey);
  gl.domElement.addEventListener('dblclick', onDoubleClick);
  /** Fly to look at a world point from the default station angle (used for production orders). */
  function flyToPoint(p) {
    const controls = getControls();
    if (!controls) return;
    flight = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), pos: new THREE.Vector3(p.x - 3.2, 2.4, p.z + 7), target: p.clone() };
  }

  // Showcase ride (the bike on rollers): the rider pedals, the motor adds its support for the assist level; speed,
  // cadence and motor power ease toward their targets. The battery drains 20 times faster than on the road (and refills
  // when nearly empty), so the charge and range move while you watch.
  const sim = { state: 'starting', speed: 0, cadence: 0, motorW: 0, soc: 0.86 };
  const approach = (x, target, tau, dt) => x + (target - x) * (1 - Math.exp(-dt / tau));
  function stepSim(dt) {
    const lvl = ASSIST[settings.assist] ?? ASSIST[0];
    let speedT = 0, cadenceT = 0, motorT = 0;
    if (sim.state === 'starting' || sim.state === 'riding') {
      speedT = lvl.speed; cadenceT = 62 + 4 * settings.assist; motorT = Math.min(600, RIDER_W * lvl.support * (sim.speed < 24.5 ? 1 : 0.4));
      if (sim.state === 'starting' && sim.speed > 5) sim.state = 'riding';
    } else if (sim.state === 'stopping' && sim.speed < 0.2) {
      sim.state = 'off';
    }
    sim.speed = approach(sim.speed, speedT, sim.state === 'stopping' ? 1.6 : 2.5, dt);
    sim.cadence = approach(sim.cadence, cadenceT, 0.8, dt);
    sim.motorW = approach(sim.motorW, motorT, 0.6, dt);
    sim.soc -= (sim.motorW * dt * 20) / 3600 / BATTERY_WH;
    if (sim.soc < 0.05) sim.soc = 1;
  }
  const rangeKm = () => {
    const lvl = ASSIST[settings.assist];
    return lvl?.whPerKm ? (sim.soc * BATTERY_WH) / lvl.whPerKm : null;
  };

  // ---- instances added in the app (imported 3D XML models, packages placed from the catalog) ----
  // Every instance id in the repository, shown or not (ids must stay unique across the site and all lines).
  const allEntries = () => [...site.assets, ...Object.values(repo.lines).flatMap((d) => d.assets)];
  function nextInstanceId(prefix) {
    const used = new Set(allEntries().map((a) => a.id));
    let n = 1;
    while (used.has(`${prefix}-${n}`)) n++;
    return `${prefix}-${n}`;
  }
  const docOf = (file) => (file === 'site.json' ? site : repo.lines[file.replace(/^lines\/|\.json$/g, '')]);
  /** Where an instance placed at a work centre (or the showcase area) goes: its line's file, or the site's. */
  function placement(packageId, placeAt) {
    const bay = placeAt && placeAt !== 'showcase' ? placeAt : null;
    const k = [...assets.instances.values()].filter((x) => isAdded(x.id) && x.parent === bay).length;
    const id = nextInstanceId(getPackage(packageId).source === 'imported' ? 'imported' : 'placed');
    const entry = bay
      ? { id, packageId, position: [-1.9 + 1.6 * (k % 3), 0, 2.3], parent: bay }
      : { id, packageId, position: [4.2 + 3 * (k % 3), -1.3, 1.6 + 3 * Math.floor(k / 3)] };
    return { entry, file: bay ? owners.get(bay) : 'site.json' };
  }
  function placeInstance(entry) {
    const pkg = getPackage(entry.packageId);
    const inst = instantiate(pkg.id, { id: entry.id, params: entry.params });
    inst.object.position.fromArray(entry.position);
    inst.object.rotation.y = entry.rotationY ?? 0;
    inst.parent = entry.parent ?? null;
    (entry.parent ? assets.get(entry.parent).object : assets.root).add(inst.object);
    assets.instances.set(entry.id, inst);
    inst.object.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.userData.componentId ??= entry.id; } });
    // pickable: its parts (or the whole) join the inspector's components, with their own base colours
    for (const [cid, c] of collectComponents(inst.object)) {
      for (const m of c.materials.values()) m.userData.baseColor = m.color.clone();
      components.set(cid, c);
    }
    const where = entry.parent ? nameOf(entry.parent) : 'Showcase area';
    const report = importReports[pkg.id] ?? pkg.manifest?.report;
    data[entry.id] = {
      name: `${pkg.name}${pkg.source === 'imported' ? ' (imported)' : ''}`, kind: pkg.kind, package: pkg.id, location: where,
      description: [pkg.description, report ? `${report.parts} parts, ${Math.round(report.triangles).toLocaleString()} triangles, ${report.sizeMeters.join(' × ')} m.` : ''].join(' ').trim(),
      structure: report?.structure, notes: report?.warnings?.length ? report.warnings.join(' ') : undefined,
    };
    for (const p of inst.api.partIds ?? []) {
      data[p.id] = { name: p.name, kind: pkg.kind, package: pkg.id, partOf: `${pkg.name} (${entry.id})`, reference: p.reference, location: where };
    }
    return inst;
  }
  // instances added earlier (in the files): picked like the rest, with their package's data
  for (const a of entries) if (isAdded(a.id)) {
    const inst = assets.get(a.id);
    const pkg = inst.package;
    const report = importReports[pkg.id] ?? pkg.manifest?.report;
    data[a.id] = {
      name: `${pkg.name}${pkg.source === 'imported' ? ' (imported)' : ''}`, kind: pkg.kind, package: pkg.id, location: a.parent ? nameOf(a.parent) : 'Showcase area',
      description: [pkg.description, report ? `${report.parts} parts, ${Math.round(report.triangles).toLocaleString()} triangles, ${report.sizeMeters.join(' × ')} m.` : ''].join(' ').trim(),
      structure: report?.structure, notes: report?.warnings?.length ? report.warnings.join(' ') : undefined,
    };
    for (const p of inst.api.partIds ?? []) data[p.id] = { name: p.name, kind: pkg.kind, package: pkg.id, partOf: `${pkg.name} (${a.id})`, reference: p.reference, location: data[a.id].location };
  }
  /** Combine save results: 'server' if all went there, 'none' if any was not saved, else 'browser'. */
  const savedTo = (rs) => ({
    savedTo: rs.some((r) => r.savedTo === 'none') ? 'none' : rs.every((r) => r.savedTo === 'server') ? 'server' : 'browser',
    reason: rs.map((r) => r.reason).filter(Boolean)[0],
  });
  const inDatabase = repo.storage === 'database';
  async function addInstance(packageId, placeAt) {
    const { entry, file } = placement(packageId, placeAt);
    if (inDatabase) {
      // the database is the master copy: the server gives the id and keeps the row; the line document follows it
      const r = await addEquipment({
        packageId, idPrefix: entry.id.replace(/-\d+$/, ''), lineId: file === 'site.json' ? null : file.replace(/^lines\/|\.json$/g, ''),
        workCenterId: entry.parent ?? null, position: entry.position, rotationY: entry.rotationY, params: entry.params,
      });
      if (r.row) entry.id = r.row.id;
      placeInstance(entry);
      if (r.row) { docOf(file).assets.push(entry); owners.set(entry.id, file); }
      return { id: entry.id, file, saved: r.row ? { savedTo: 'server' } : r };
    }
    placeInstance(entry);
    const doc = docOf(file);
    doc.assets.push(entry);
    owners.set(entry.id, file);
    return { id: entry.id, file, saved: await saveJson(file, doc) };
  }
  /** Instances of a package anywhere in the repository (shown or not). */
  const usesOf = (packageId) => allEntries().filter((a) => a.packageId === packageId).length;

  const actions = {
    start() { if (sim.state === 'off' || sim.state === 'stopping') sim.state = 'starting'; },
    stop() { if (sim.state !== 'off') sim.state = 'stopping'; },
    set(key, value) {
      settings[key] = value;
      if (key === 'cutaway') for (const m of bike.shellMaterials) m.clippingPlanes = value ? [cutPlane] : [];
      if (key === 'walls') building.options.walls = value;
      if (key === 'roof') building.options.roof = value;
      if (key === 'mannequin') mannequin.object.visible = value;
      if (key === 'fly') fly.setSwitch(value);
      if (key === 'orbit') { const c = getControls(); if (c) { c.autoRotate = value; c.autoRotateSpeed = 0.8; } }
    },
    setCellSpeed(v) { cell?.setSpeed(v); },
    flyTo,
    flyToPoint,
    flyToSelected,
    topView,
    home() { flyTo(homeView()); },
    select(id) { inspector.select(id || null); },
    /**
     * Import a 3D XML file as a catalog package and place one instance (at a work centre, or in the showcase area).
     * Saved to the server: the model (models/), the package manifest (packages/) and the instance (its line's file,
     * or site.json). Returns the import report and where it was saved.
     */
    async importModel(file, { kind, units, zUp, placeAt }) {
      const { pkg, bytes, report, manifest } = await import3DXML(file, { kind, units, zUp, taken: (id) => hasPackage(id) || id in repo.manifests });
      importReports[pkg.id] = report;
      const rModel = await saveModel(`models/${modelFileName(pkg.id)}`, bytes);
      const rPkg = await savePackage(manifest);
      repo.manifests[pkg.id] = manifest;
      const { id, file: docFile, saved } = await addInstance(pkg.id, placeAt);
      return { id, ...report, file: docFile, ...savedTo([rModel, rPkg, saved]) };
    },
    /** Place an instance of a catalog package at a work centre (or the showcase area), and save it. */
    async placePackage(packageId, placeAt) {
      if (!hasPackage(packageId)) {
        const { problems: p } = await loadImported(repo, [[{ packageId }]], importReports);
        if (p.length) throw new Error(p[0]);
      }
      const { id, file, saved } = await addInstance(packageId, placeAt);
      return { id, file, ...saved };
    },
    /** Remove an instance added in the app (imported or placed) from the scene and its file. */
    async removeInstance(id) {
      const inst = assets.instances.get(id);
      if (!inst || !isAdded(id)) return null;
      if (inDatabase && owners.has(id)) {
        const r = await removeEquipment(id);
        if (r.savedTo === 'none') return r; // refused (the server says why): it stays
      }
      inst.object.removeFromParent();
      assets.instances.delete(id);
      for (const key of [...components.keys()]) if (key === id || key.startsWith(`${id}/`)) { components.delete(key); delete data[key]; }
      if (inspector.selected === id || inspector.selected?.startsWith(`${id}/`)) inspector.select(null);
      const file = owners.get(id);
      const doc = file ? docOf(file) : null;
      if (!doc) return { savedTo: inDatabase ? 'server' : 'none' }; // placed but never saved
      doc.assets = doc.assets.filter((a) => a.id !== id);
      owners.delete(id);
      return inDatabase ? { savedTo: 'server' } : saveJson(file, doc);
    },
    /** Delete an imported package from the catalog (and its model file): only when no instance uses it. */
    async deletePackage(packageId) {
      const m = repo.manifests[packageId];
      if (!m || m.source !== 'imported') return { savedTo: 'none', reason: 'only imported packages can be deleted' };
      if (usesOf(packageId) > 0) return { savedTo: 'none', reason: `${usesOf(packageId)} instance(s) still use it` };
      const rs = [await remove(`packages/${packageId}.json`)];
      if (m.geometry?.file) rs.push(await remove(m.geometry.file));
      delete repo.manifests[packageId];
      removePackage(packageId);
      return savedTo(rs);
    },
    /** The instances added in the app that are in the scene now. */
    added() {
      return [...assets.instances.values()].filter((a) => isAdded(a.id))
        .map((a) => ({ id: a.id, name: data[a.id]?.name ?? a.id, kind: a.kind, location: data[a.id]?.location ?? '', file: owners.get(a.id) }));
    },
    /** The catalog: every package with its source and how many instances use it (in all lines, shown or not). */
    catalog() {
      const list = new Map(Object.values(repo.manifests).map((m) => [m.id, { ...m, source: m.source ?? 'built-in' }]));
      for (const p of listPackages()) list.set(p.id, p);
      return [...list.values()].map((p) => ({
        id: p.id, kind: p.kind, name: p.name, category: p.category, description: p.description, partNumber: p.partNumber,
        source: p.source, uses: usesOf(p.id), onServer: p.id in repo.manifests,
        // assets and imported models can be placed in a bay (bikes and battery parts are made by the lines)
        placeable: p.kind === 'asset' ? !['sf.building', 'sf.weld-cell'].includes(p.id) : p.source === 'imported',
      }));
    },
  };
  actions.set('cutaway', true);

  let elapsed = 0;
  function update(dt) {
    elapsed += dt;
    stepSim(dt);
    const wheelTurn = ((sim.speed / 3.6) / WHEEL_R) * dt;
    for (const w of bike.wheels) w.rotation.z -= wheelTurn;
    bike.crank.rotation.z -= ((sim.cadence * Math.PI * 2) / 60) * dt;
    const on = sim.state !== 'off' ? 1 : 0;
    for (const m of bike.screens) m.emissiveIntensity = 0.12 * on;
    for (const m of bike.lamps) m.emissiveIntensity = 1.6 * on;
    for (const m of bike.tailLamps) m.emissiveIntensity = 1.4 * on;
    mannequin.api.update(elapsed);
    if (settings.lineRunning) {
      lineTime += dt;
      if (plan) lineTime = plan.skipOffShift(lineTime);
    }
    for (const l of sims) l.update(simTime(l, lineTime), dt);
    updateStatus(dt);
    fly.update(dt);
    if (flight) {
      const controls = getControls();
      flight.t = Math.min(1, flight.t + dt / 1.2);
      const k = flight.t * flight.t * (3 - 2 * flight.t);
      const f = flight.follow;
      if (f) f.object.getWorldPosition(f.moved).sub(f.start);
      camera.position.lerpVectors(flight.fromPos, flight.pos, k);
      controls?.target.lerpVectors(flight.fromTarget, flight.target, k);
      if (f) { camera.position.addScaledVector(f.moved, k); controls?.target.addScaledVector(f.moved, k); }
      // while flying (orbit controls off), turn the camera here
      if (controls && !controls.enabled) camera.lookAt(controls.target);
      if (flight.t === 1) flight = null;
    }
    inspector.update();
    building.update(camera);
    fitClipPlanes();
  }

  // The camera's near and far planes, recomputed each frame from where the camera is: far reaches past the whole site
  // (the building and its surroundings), so walls and roof are never cut off when zooming out, and near grows with the
  // distance to what is looked at, to keep the depth precise. Zooming out stops at a few times the site's size.
  const siteBox = new THREE.Box3(
    new THREE.Vector3(building.bounds.minX, -1.4, building.bounds.minZ),
    new THREE.Vector3(building.bounds.maxX, building.bounds.eaveY + 6, building.bounds.maxZ),
  );
  const siteSphere = siteBox.getBoundingSphere(new THREE.Sphere());
  siteSphere.radius = Math.max(siteSphere.radius, 60); // the ground around the building (120 × 100)
  const toTarget = new THREE.Vector3();
  function fitClipPlanes() {
    const controls = getControls();
    if (controls) { controls.maxDistance = siteSphere.radius * 3; controls.minDistance = 0.3; }
    const lookDistance = fly.state.flying ? 5 : controls ? toTarget.subVectors(camera.position, controls.target).length() : 10;
    const far = camera.position.distanceTo(siteSphere.center) + siteSphere.radius * 1.2;
    const near = THREE.MathUtils.clamp(lookDistance * 0.004, 0.03, 0.5);
    if (Math.abs(camera.far - far) > far * 0.02 || Math.abs(camera.near - near) > near * 0.05) {
      camera.far = far;
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  /** A snapshot of the scene's live state, for the stores (sampled a few times a second). */
  function snapshot() {
    const lines = sims.map((l) => l.snapshot());
    const pulse = lines.filter((l) => l.type === 'pulse');
    return {
      bike: { state: sim.state, speed: sim.speed, cadence: sim.cadence, motorW: sim.motorW, soc: sim.soc, rangeKm: rangeKm(), assist: settings.assist },
      lineTime,
      plan: planView,
      lines,
      // the first pulse line's takt (the panel shows it), every bike on the lines shown, and the feeder work
      takt: pulse[0]?.takt ?? null,
      cell: cell ? { ...cell.status } : null,
      products: pulse.flatMap((l) => l.products),
      feeder: lines.filter((l) => l.type === 'feeder').flatMap((l) => l.work),
    };
  }

  return {
    update, snapshot, actions, settings, views, data, components, inspector, fly, bike, assets, repo, selection, plan,
    lineIds, problems, changed,
    lines: docs,
    cell,
    stations,
    // the bikes on the pulse lines shown, and the bays of the feeder lines (for labels)
    products: pulseSims.flatMap((l) => l.products),
    feederBays: Object.assign({}, ...feederSims.map((l) => l.bays)),
    buildingReady: building.ready.then((r) => ({ ...r, textureFailures: building.textureFailures })),
    dispose() {
      for (const o of added) scene.remove(o);
      for (const root of [assets.root, showcase.object]) root.traverse((o) => o.geometry?.dispose());
      pmrem.dispose();
      inspector.dispose();
      fly.dispose();
      window.removeEventListener('keydown', onFocusKey);
      gl.domElement.removeEventListener('dblclick', onDoubleClick);
    },
  };
}
