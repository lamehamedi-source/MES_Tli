// Asset packages: transport. The AGV is equipment only: it exposes a carry point, and the line puts a product on it.
import * as THREE from 'three';
import { definePackage } from '../catalog.js';
import { mat, box, saddle, AXIS_HEIGHT } from './common.js';

definePackage({
  id: 'sf.agv', kind: 'asset', name: 'Automated guided vehicle', category: 'Transport',
  description: 'Low cart with lidar and status beacon. Variant "engine": a saddle under the fan case and a post under the core; "kit": two saddles for a nacelle kit.',
  params: {
    variant: { type: 'enum', options: ['engine', 'kit'], default: 'engine' },
    length: { type: 'number', default: 4.4 },
    width: { type: 'number', default: 2.0 },
    axisHeight: { type: 'number', default: AXIS_HEIGHT, label: 'Carried part axis height' },
    saddleRadius: { type: 'number', default: 1.12, min: 0.3, max: 2, label: 'Saddle radius' },
  },
  tags: {
    moving: { dir: 'out', stType: 'BOOL' },
    position: { dir: 'out', stType: 'REAL', desc: 'Position along its route' },
    go: { dir: 'in', stType: 'BOOL', desc: 'Release to the next station' },
  },
  mounts: { carry: 'Carried part frame: axis along X at axisHeight' },
  build({ variant, length, width, axisHeight, saddleRadius }) {
    const g = new THREE.Group();
    const cart = new THREE.Group();
    const dx = variant === 'engine' ? 0.2 : 0;
    cart.position.x = dx;
    cart.add(box(length, 0.12, width, mat.agv, 0, 0.06, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.add(box(0.25, 0.08, 0.15, mat.dark, sx * (length / 2 - 0.2), 0.04, sz * (width / 2 - 0.15)));
    for (const sx of [-1, 1]) cart.add(box(0.06, 0.1, width, mat.cradle, sx * (length / 2 + 0.03), 0.07, 0));
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x30ff60, emissiveIntensity: 1 });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 12), beaconMat);
    beacon.position.set(length / 2 - 0.25, 0.18, width / 2 - 0.25);
    const lidar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 16), mat.lidar);
    lidar.position.set(length / 2 - 0.25, 0.16, -(width / 2 - 0.25));
    cart.add(beacon, lidar);
    // hitbox: the cart itself (the product on it is picked on its own)
    cart.add(box(length + 0.2, 0.3, width + 0.1, mat.hitbox, 0, 0.15, 0));
    g.add(cart);

    const carry = new THREE.Group();
    carry.position.y = axisHeight;
    g.add(carry);
    if (variant === 'engine') {
      carry.add(saddle(-1.0, saddleRadius));
      const postH = axisHeight - 0.5 - 0.12;
      g.add(box(0.14, postH, 0.14, mat.cradle, 1.0, 0.12 + postH / 2, 0), box(0.4, 0.06, 0.4, mat.cradle, 1.0, axisHeight - 0.53, 0));
    } else {
      carry.add(saddle(-0.6, saddleRadius), saddle(0.6, saddleRadius));
    }
    const api = {
      mounts: { carry },
      moving: false,
      setMoving(moving, t) {
        api.moving = moving;
        const m = beacon.material; // (the inspector may have swapped in its own copy)
        m.emissive.setHex(moving ? 0xffa000 : 0x30ff60);
        m.emissiveIntensity = moving ? (Math.sin(t * 14) > 0 ? 2.2 : 0.15) : 0.9;
      },
    };
    return { object: g, api };
  },
});
