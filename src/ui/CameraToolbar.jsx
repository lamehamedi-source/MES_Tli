// Camera toolbar, next to the line picker: Orbit or Fly mode, fly to what is selected (also F or a double-click),
// and one-click views (the line monitored, straight down onto it, all lines).
import { useUi } from '../state/store.js';

export function CameraToolbar() {
  const factory = useUi((s) => s.factory);
  const flyOn = useUi((s) => s.settings.fly);
  const selectedId = useUi((s) => s.selectedId);
  if (!factory) return null;
  const setFly = (on) => {
    useUi.setState((s) => ({ settings: { ...s.settings, fly: on } }));
    factory.actions.set('fly', on);
  };
  return (
    <div className="cam-toolbar" role="toolbar" aria-label="Camera">
      <div className="seg">
        <button type="button" className={!flyOn ? 'on' : ''} aria-pressed={!flyOn} onClick={() => setFly(false)}
          title="Orbit: left drag turns, wheel zooms, middle or Shift + left drag pans. Hold the right button to fly.">
          <span aria-hidden="true">⟲</span><span className="cam-label">Orbit</span>
        </button>
        <button type="button" className={flyOn ? 'on' : ''} aria-pressed={flyOn} onClick={() => setFly(true)}
          title="Fly: drag to look around, W A S D to move, Q / E down / up, Shift faster, wheel for speed. Touch: joystick.">
          <span aria-hidden="true">✈</span><span className="cam-label">Fly</span>
        </button>
      </div>
      <button type="button" disabled={!selectedId} onClick={() => factory.actions.flyToSelected()}
        title={selectedId ? 'Fly to the selection (F, or double-click it)' : 'Fly to the selection: click a machine, AGV or engine first (F, or double-click it)'}>
        <span aria-hidden="true">⌖</span><span className="cam-label">Fly to</span>
      </button>
      <button type="button" onClick={() => factory.actions.home()} title="The line monitored">
        <span aria-hidden="true">⌂</span><span className="cam-label">Home</span>
      </button>
      <button type="button" onClick={() => factory.actions.topView()} title="Straight down onto the line monitored">
        <span aria-hidden="true">⤓</span><span className="cam-label">Top</span>
      </button>
      <button type="button" onClick={() => factory.actions.flyTo('overview')} title="All lines (overview)">
        <span aria-hidden="true">▦</span><span className="cam-label">Overview</span>
      </button>
    </div>
  );
}
