// Fly-through camera, like the Godot editor's freelook (Open Industry Project): hold the right mouse button and move
// the mouse to look around, W A S D to fly, Q / E down / up, Shift 3× faster, the wheel (while flying) changes the
// speed. Fly mode (camera toolbar) keeps it on: then the left mouse button looks around and W A S D always fly.
// While flying the orbit controls are off; when flying stops, they orbit around a point just ahead of the camera.
// Once inside the hall, the camera stays inside it (walls, floor and roof); from outside it flies freely until it
// enters. On touch screens, an on-screen joystick (src/ui/FlyOverlay.jsx) drives setAnalog.
import * as THREE from 'three';

const LOOK = 0.003; // radians per pixel
const MIN_SPEED = 1;
const MAX_SPEED = 40;
const KEYS = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', KeyQ: 'down', KeyE: 'up' };

/**
 * camera, dom: the canvas, getControls: the orbit controls, bounds: { minX, maxX, minY, maxY, minZ, maxZ } of the
 * space to stay in, onStart: called when flying starts (to stop camera flights).
 */
export function createFlyControls({ camera, dom, getControls, bounds, onStart }) {
  const state = { switchOn: false, looking: false, button: -1, speed: 5, flying: false, inside: false };
  const analog = { forward: 0, right: 0, up: 0 }; // the on-screen joystick, -1..1 each
  const held = new Set();
  let fast = false;
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const move = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const margin = 1;

  const isInside = (p) => p.x > bounds.minX && p.x < bounds.maxX && p.y > bounds.minY && p.y < bounds.maxY && p.z > bounds.minZ && p.z < bounds.maxZ;

  function start() {
    if (state.flying) return;
    state.flying = true;
    state.inside = isInside(camera.position);
    const controls = getControls();
    if (controls) controls.enabled = false;
    onStart?.();
  }
  function stop() {
    if (!state.flying) return;
    state.flying = false;
    held.clear();
    Object.assign(analog, { forward: 0, right: 0, up: 0 });
    const controls = getControls();
    if (controls) {
      // orbit around a point ahead of the camera, so the view doesn't jump
      camera.getWorldDirection(forward);
      controls.target.copy(camera.position).addScaledVector(forward, 4);
      controls.enabled = true;
      controls.update();
    }
  }
  const shouldFly = () => state.switchOn || state.looking;
  const sync = () => (shouldFly() ? start() : stop());

  const typing = (e) => {
    const t = e.target;
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  };

  // Right button: fly while held. Fly mode on: the left button looks around too.
  const onPointerDown = (e) => {
    if (e.button === 2 || (state.switchOn && e.button === 0)) {
      state.looking = true;
      state.button = e.button;
      dom.setPointerCapture?.(e.pointerId);
      sync();
    }
  };
  const onPointerMove = (e) => {
    if (!state.looking) return;
    euler.setFromQuaternion(camera.quaternion);
    euler.y -= e.movementX * LOOK;
    euler.x = THREE.MathUtils.clamp(euler.x - e.movementY * LOOK, -1.5, 1.5);
    euler.z = 0;
    camera.quaternion.setFromEuler(euler);
  };
  const onPointerUp = (e) => {
    if (!state.looking || e.button !== state.button) return;
    state.looking = false;
    dom.releasePointerCapture?.(e.pointerId);
    sync();
  };
  // While flying, the wheel changes the speed instead of zooming (capture: before the orbit controls see it).
  const onWheel = (e) => {
    if (!state.flying) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    changeSpeed(e.deltaY < 0 ? 1 : -1);
  };
  const changeSpeed = (steps) => { state.speed = THREE.MathUtils.clamp(state.speed * 1.2 ** steps, MIN_SPEED, MAX_SPEED); };
  const onContextMenu = (e) => e.preventDefault();
  const onKeyDown = (e) => {
    if (e.key === 'Shift') fast = true;
    if (!state.flying || typing(e) || !KEYS[e.code] || e.ctrlKey || e.metaKey || e.altKey) return;
    held.add(KEYS[e.code]);
    e.preventDefault();
  };
  const onKeyUp = (e) => {
    if (e.key === 'Shift') fast = false;
    if (KEYS[e.code]) held.delete(KEYS[e.code]);
  };
  const onBlur = () => { held.clear(); fast = false; };

  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointermove', onPointerMove);
  dom.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('wheel', onWheel, { capture: true, passive: false });
  dom.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return {
    state,
    /** Turn Fly mode on or off (camera toolbar). */
    setSwitch(on) {
      state.switchOn = !!on;
      sync();
    },
    /** The on-screen joystick: { forward, right, up }, each -1..1. */
    setAnalog(v) { Object.assign(analog, v); },
    /** Faster (+1) or slower (-1), by 20 % a step. */
    changeSpeed,
    update(dt) {
      if (!state.flying || (!held.size && !analog.forward && !analog.right && !analog.up)) return;
      camera.getWorldDirection(forward);
      right.crossVectors(forward, camera.up).normalize();
      move.set(0, 0, 0);
      if (held.has('forward')) move.add(forward);
      if (held.has('back')) move.sub(forward);
      if (held.has('right')) move.add(right);
      if (held.has('left')) move.sub(right);
      if (held.has('up')) move.y += 1;
      if (held.has('down')) move.y -= 1;
      move.addScaledVector(forward, analog.forward).addScaledVector(right, analog.right);
      move.y += analog.up;
      if (!move.lengthSq()) return;
      if (move.lengthSq() > 1) move.normalize();
      move.multiplyScalar(state.speed * (fast ? 3 : 1) * Math.min(dt, 0.1));
      camera.position.add(move);
      // inside the hall: stay inside
      if (state.inside) {
        camera.position.x = THREE.MathUtils.clamp(camera.position.x, bounds.minX + margin, bounds.maxX - margin);
        camera.position.y = THREE.MathUtils.clamp(camera.position.y, bounds.minY + margin, bounds.maxY - margin);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z, bounds.minZ + margin, bounds.maxZ - margin);
      } else if (isInside(camera.position)) {
        state.inside = true;
      }
    },
    dispose() {
      stop();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel, { capture: true });
      dom.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}
