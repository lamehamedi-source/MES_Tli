// Builds the factory into the R3F scene, runs it every frame, and samples it into the stores a few times a second.
import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { createFactory } from '../factory/createFactory.js';
import { useLive, useUi } from '../state/store.js';
import { ingestMes } from '../state/mockMes.js';
import { ingestSimulated, startMqtt } from '../state/tags.js';
import { loadConfig, useConfig } from '../config/factoryConfig.js';
import { ProductLabels } from './ProductLabels.jsx';
import { TagBoards } from './TagBoards.jsx';
import { NacellePartLabels } from './NacellePartLabels.jsx';


export function FactoryScene() {
  const { scene, gl, camera, get } = useThree();
  const [factory, setFactory] = useState(null);

  useEffect(() => {
    const f = createFactory({ scene, gl, camera, getControls: () => get().controls });
    setFactory(f);
    useUi.setState({ factory: f });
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
    return () => { unsubscribe(); stopMqtt(); f.dispose(); };
  }, [scene, gl, camera, get]);

  const acc = useRef(0);
  const tick = useRef(0);
  useFrame((_, delta) => {
    if (!factory) return;
    const dt = Math.min(delta, 0.1);
    factory.update(dt);
    acc.current += dt;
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
