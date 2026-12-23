// Asset packages: transport. The AGV is equipment only: it exposes a carry point, and the line puts a product on it.
import * as THREE from 'three';
import { definePackage } from '../catalog.js';
import { mat, box, BIKE_BB_HEIGHT } from './common.js';

definePackage({
  id: 'sf.agv', kind: 'asset', name: 'Automated guided vehicle', category: 'Transport',
  description: 'Low cart with lidar and status beacon. Variant "bike": an assembly stand that holds a bike by its bottom bracket at working height; "tote": a flat deck with a rail for totes and kits.',
  params: {
    variant: { type: 'enum', options: ['bike', 'tote'], default: 'bike' },
    length: { type: 'number', default: 2.4 },
    width: { type: 'number', default: 1.1 },
    carryHeight: { type: 'number', default: BIKE_BB_HEIGHT, min: 0.1, max: 2, label: 'Carried part height (bike: bottom bracket)' },
  },
  tags: {
    moving: { dir: 'out', stType: 'BOOL' },
    position: { dir: 'out', stType: 'REAL', desc: 'Position along its route' },
    go: { dir: 'in', stType: 'BOOL', desc: 'Release to the next station' },
  },
  mounts: { carry: 'Carried part frame: a bike\'s bottom bracket (bike), or the deck top (tote)' },
  build({ variant, length, width, carryHeight }) {
    const g = new THREE.Group();
    const cart = new THREE.Group();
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
    g.add(carry);
    if (variant === 'bike') {
      // assembly stand: a post up to a cradle under the bottom bracket, and a clamp arm to the seat tube
      carry.position.y = carryHeight;
      const top = carryHeight - 0.1;
      g.add(box(0.12, top - 0.12, 0.12, mat.cradle, 0, 0.12 + (top - 0.12) / 2, 0), box(0.5, 0.05, 0.5, mat.steel, 0, 0.145, 0));
      g.add(box(0.2, 0.03, 0.14, mat.cradle, 0, top + 0.015, 0));
      for (const z of [-0.06, 0.06]) g.add(box(0.03, 0.06, 0.02, mat.dark, 0, top + 0.05, z));
    } else {
      carry.position.y = 0.16;
      for (const z of [-width / 2 + 0.05, width / 2 - 0.05]) g.add(box(length - 0.1, 0.06, 0.03, mat.cradle, 0, 0.17, z));
      g.add(box(length - 0.2, 0.02, width - 0.2, mat.steel, 0, 0.13, 0));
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
