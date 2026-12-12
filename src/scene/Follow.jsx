// A group that follows another object's world position (plus an offset) every frame, and reports a level of detail
// from the camera distance: 2 = full (closer than `near`), 1 = compact (closer than `far`), 0 = hidden.
// `always` keeps it at full detail (a selected item).
import { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';

const v = new THREE.Vector3();

export function Follow({ object, point, offset = [0, 0, 0], near = Infinity, far = Infinity, always = false, children, onLevel }) {
  const ref = useRef();
  const level = useRef(-1);
  useFrame(({ camera }) => {
    const g = ref.current;
    if (!g) return;
    if (object) object.getWorldPosition(v);
    else v.set(...point);
    g.position.set(v.x + offset[0], v.y + offset[1], v.z + offset[2]);
    const d = camera.position.distanceTo(g.position);
    const next = always || d < near ? 2 : d < far ? 1 : 0;
    if (next !== level.current) {
      level.current = next;
      g.visible = next > 0;
      onLevel?.(next);
    }
  });
  return <group ref={ref}>{children}</group>;
}
