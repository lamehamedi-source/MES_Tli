// Fly-through overlay: a hint at the bottom while flying (speed and keys), and on touch screens, while the Fly switch
// is on, an on-screen joystick (fly forward / back / sideways), up and down buttons, and speed buttons. A finger
// dragged on the 3D view looks around. See src/factory/flyControls.js.
import { useEffect, useRef, useState } from 'react';
import { useUi } from '../state/store.js';

const touchScreen = () => typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);

export function FlyOverlay() {
  const factory = useUi((s) => s.factory);
  const flySwitch = useUi((s) => s.settings.fly);
  const [state, setState] = useState({ flying: false, speed: 5 });
  const [touch] = useState(touchScreen);

  // the fly state lives in the scene: sample it a few times a second
  useEffect(() => {
    if (!factory?.fly) return undefined;
    const id = setInterval(() => {
      const { flying, speed } = factory.fly.state;
      setState((s) => (s.flying === flying && s.speed === speed ? s : { flying, speed }));
    }, 200);
    return () => clearInterval(id);
  }, [factory]);

  if (!factory?.fly) return null;
  const fly = factory.fly;
  const speed = `${state.speed < 10 ? state.speed.toFixed(1) : Math.round(state.speed)} m/s`;
  return (
    <>
      {state.flying && (
        <div className={`fly-hint ${touch && flySwitch ? 'touch' : ''}`}>
          <b>Flying</b> · {speed} ·{' '}
          {touch && flySwitch
            ? 'joystick: move · drag the view: look · ▲ ▼: up / down'
            : 'mouse: look · W A S D: move · Q / E: down / up · Shift: faster · wheel: speed'}
        </div>
      )}
      {touch && flySwitch && <FlyPad fly={fly} />}
    </>
  );
}

function FlyPad({ fly }) {
  const base = useRef(null);
  const [knob, setKnob] = useState([0, 0]);
  const drive = (e) => {
    const r = base.current.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    setKnob([x, y]);
    fly.setAnalog({ right: x, forward: -y });
  };
  const release = () => { setKnob([0, 0]); fly.setAnalog({ right: 0, forward: 0 }); };
  const hold = (up) => ({
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); fly.setAnalog({ up }); },
    onPointerUp: () => fly.setAnalog({ up: 0 }),
    onPointerCancel: () => fly.setAnalog({ up: 0 }),
  });
  return (
    <div className="fly-pad">
      <div
        className="fly-stick"
        ref={base}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drive(e); }}
        onPointerMove={(e) => { if (e.buttons) drive(e); }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <i style={{ transform: `translate(${knob[0] * 40}px, ${knob[1] * 40}px)` }} />
      </div>
      <div className="fly-buttons">
        <button type="button" aria-label="Fly up" {...hold(1)}>▲</button>
        <button type="button" aria-label="Fly down" {...hold(-1)}>▼</button>
      </div>
      <div className="fly-buttons">
        <button type="button" aria-label="Faster" onClick={() => fly.changeSpeed(1)}>＋</button>
        <button type="button" aria-label="Slower" onClick={() => fly.changeSpeed(-1)}>－</button>
      </div>
    </div>
  );
}
