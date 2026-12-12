// Loads the factory repository from the server (site, lines, catalog), builds the factory for the chosen line(s) into
// the R3F scene, runs it every frame, and samples it into the stores a few times a second. Choosing another line
// (useUi.lineSelection) rebuilds the factory with that line's assets and simulation.
import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { createFactory, linesOf } from '../factory/createFactory.js';
import { loadRepository } from '../factory/repoStore.js';
import { loadPersonalization } from '../state/personalization.js';
import { applyCatalog, loadImported } from '../factory/loadCatalog.js';
import { useLive, useOrders, useTags, useUi } from '../state/store.js';
import { ingestMes, configureMes } from '../state/mockMes.js';
import { ingestSimulated, startMqtt } from '../state/tags.js';
import { loadConfig, useConfig } from '../config/factoryConfig.js';
import { ProductLabels } from './ProductLabels.jsx';
import { TagBoards } from './TagBoards.jsx';
import { loadPeople } from '../state/people.js';
import { loadOperations, useOperations } from '../state/operations.js';
import { NacellePartLabels } from './NacellePartLabels.jsx';

// the repository is read once per page (a reload reads it again); imported models once per session
let repoPromise = null;
const importReports = {};
let built = 0;
function repository() {
  // the user's preferences come first: they say which line to show
  return (repoPromise ??= Promise.all([loadRepository(), loadPersonalization(), loadPeople(), loadOperations()]).then(([repo]) => {
    repo.problems.push(...applyCatalog(repo));
    const choices = [...repo.site.lines.filter((l) => repo.lines[l.id]).map((l) => ({ id: l.id, name: l.name, type: l.type })), { id: 'all', name: 'All lines', type: 'all' }];
    const wanted = new URLSearchParams(location.search).get('line') ?? useUi.getState().preferredLine ?? repo.site.defaultLine;
    const selection = choices.some((c) => c.id === wanted) ? wanted : repo.site.defaultLine;
    useUi.setState({ lineChoices: choices, lineSelection: selection, siteName: repo.site.name, factoryStorage: repo.storage });
    return repo;
  }));
}

/** Choose the line to monitor ('all' for every line); saved in the user's preferences and the URL. */
export function chooseLine(id) {
  const url = new URL(location.href);
  url.searchParams.set('line', id);
  history.replaceState(null, '', url);
  useUi.setState({ lineSelection: id, selectedId: null, selectedOrder: null, view: 'engine' });
}

export function FactoryScene() {
  const { scene, gl, camera, get } = useThree();
  const [factory, setFactory] = useState(null);
  const selection = useUi((s) => s.lineSelection);

  // load the repository (sets the selection), then build whenever the selection changes
  useEffect(() => {
    repository().catch((e) => useUi.setState({ buildingStatus: { text: `Factory not loaded: ${e.message}`, error: true, visible: true } }));
  }, []);

  useEffect(() => {
    if (!selection) return undefined;
    let f = null;
    let cancelled = false;
    let cleanup = () => {};
    useUi.setState({ buildingStatus: { text: 'Loading the line…', error: false, visible: true } });
    (async () => {
      const repo = await repository();
      const ids = linesOf(repo, selection);
      const { problems } = await loadImported(repo, [repo.site.assets, ...ids.map((id) => repo.lines[id].assets)], importReports);
      if (cancelled) return;
      f = createFactory({ scene, gl, camera, getControls: () => get().controls, repo, selection, importReports, operations: useOperations.getState().ix });
      f.problems.push(...problems);
      cleanup = start(f);
    })().catch((e) => useUi.setState({ buildingStatus: { text: e.message, error: true, visible: true } }));
    return () => {
      cancelled = true;
      cleanup();
      f?.dispose();
      setFactory(null);
    };
  }, [scene, gl, camera, get, selection]);

  function start(f) {
    // a new factory: the orders and tags start again for the lines it shows
    useOrders.setState({ orders: {}, units: {}, parts: {}, events: [] });
    useTags.setState((t) => ({ tags: Object.fromEntries(Object.entries(t.tags).filter(([, v]) => v.source === 'mqtt')) }));
    configureMes(f.repo, f.lineIds);
    setFactory(f);
    useUi.setState({ factory: f, importProblems: f.problems, imports: useUi.getState().imports + 1 });
    // the settings chosen in the panel carry over to the new factory
    for (const [k, v] of Object.entries(useUi.getState().settings)) f.actions.set(k, v);
    f.actions.setAfpSpeed(useUi.getState().afpSpeed);
    // the first build starts at the showcase engine; after choosing a line, the camera flies to it
    if (built++ > 0) {
      const view = f.lineIds.length === 1 ? `line:${f.lineIds[0]}` : 'overview';
      useUi.setState({ view });
      f.actions.flyTo(view);
    }
    f.inspector.onSelect((id) => {
      useUi.setState({ selectedId: id });
      // picking a station flies the camera to it
      if (id && f.views[id]) { useUi.setState({ view: id }); f.actions.flyTo(id); }
    });
    f.buildingReady.then(({ ok, error, textureFailures }) => {
      setTimeout(() => {
        const problems = [error, ...textureFailures].filter(Boolean);
        if (ok && problems.length === 0) {
          useUi.setState({ buildingStatus: { text: 'Building: loaded', error: false, visible: true } });
          setTimeout(() => useUi.setState({ buildingStatus: { text: '', error: false, visible: false } }), 4000);
        } else {
          useUi.setState({ buildingStatus: { text: `Building: ${ok ? 'loaded, but' : 'not loaded:'} ${problems.join('; ')}`, error: true, visible: true } });
        }
      }, 1500);
    });
    // live data: (re)start the MQTT feed whenever the factory configuration (rtfdt.xml) changes
    let stopMqtt = () => {};
    const unsubscribe = useConfig.subscribe((s, prev) => {
      if (s.loaded && (s.config !== prev.config || s.password !== prev.password || !prev.loaded)) { stopMqtt(); stopMqtt = startMqtt(); }
    });
    loadConfig();
    return () => { unsubscribe(); stopMqtt(); useUi.setState({ factory: null }); };
  }

  const acc = useRef(0);
  const tick = useRef(0);
  // Covered by the dashboard or TV mode: draw 4 frames a second; the lines still run in real time, in steps.
  const covered = useUi((s) => s.page !== '3d');
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!covered) return undefined;
    const id = setInterval(() => invalidate(), 250);
    return () => clearInterval(id);
  }, [covered, invalidate]);
  useFrame((_, delta) => {
    if (!factory) return;
    let rest = Math.min(delta, covered ? 1 : 0.1);
    while (rest > 1e-6) {
      const dt = Math.min(rest, 0.1);
      factory.update(dt);
      acc.current += dt;
      rest -= dt;
    }
    // refresh rate from the factory configuration
    if (acc.current >= 1 / useConfig.getState().config.data.refreshRateHz) {
      const snap = factory.snapshot();
      useLive.setState({ ...snap, tick: ++tick.current });
      ingestMes(snap);
      ingestSimulated(snap, acc.current);
      acc.current = 0;
    }
  });

  return factory ? (
    <>
      <ProductLabels factory={factory} />
      <NacellePartLabels factory={factory} />
      <TagBoards factory={factory} />
    </>
  ) : null;
}
