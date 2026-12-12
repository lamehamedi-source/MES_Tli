// Products: the LEAP-1A nacelle parts built on the nacelle line, and the nacelle kit that carries them to the engine.
// Geometry comes from the engine's lathe profiles (src/engine.js), so the parts fit the engine they are built for.
import * as THREE from 'three';
import { definePackage } from '../catalog/catalog.js';
import { nacellePanelGeometry, NACELLE_PANEL_IDS } from '../engine.js';

const skin = new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.35, metalness: 0.1, side: THREE.DoubleSide });

// Panels placed as on the engine (axis along X, lip at local x = 0), or lip down with the axis vertical.
function panels(ids, orientation) {
  const g = new THREE.Group();
  if (orientation === 'horizontal') g.rotation.z = -Math.PI / 2;
  for (const id of ids) g.add(new THREE.Mesh(nacellePanelGeometry(id), skin));
  const object = new THREE.Group();
  object.add(g);
  return object;
}

const orientation = { type: 'enum', options: ['horizontal', 'vertical'], default: 'horizontal' };
const side = { type: 'enum', options: ['lh', 'rh'], default: 'lh' };

export const INLET_COWL = definePackage({
  id: 'leap.inlet-cowl', kind: 'product', name: 'Inlet cowl', category: 'Nacelle parts', partNumber: 'DEMO-NAC-IN-001',
  serialPrefix: 'IC', bom: [{ item: 'leap.inlet-fs-panel', qty: 1 }],
  params: { orientation },
  build: ({ orientation: o }) => ({ object: panels(['inlet-cowl'], o) }),
});

export const FAN_COWL = definePackage({
  id: 'leap.fan-cowl', kind: 'product', name: 'Fan cowl half', category: 'Nacelle parts', partNumber: 'DEMO-NAC-FC-001',
  serialPrefix: { lh: 'FCL', rh: 'FCR' },
  params: { side, orientation },
  build: ({ side: s, orientation: o }) => ({ object: panels([`fan-cowl-${s}`], o) }),
});

export const THRUST_REVERSER = definePackage({
  id: 'leap.thrust-reverser', kind: 'product', name: 'Thrust reverser half', category: 'Nacelle parts', partNumber: 'DEMO-NAC-TR-001',
  serialPrefix: { lh: 'TRL', rh: 'TRR' },
  params: { side, orientation },
  build: ({ side: s, orientation: o }) => ({ object: panels([`thrust-reverser-${s}`], o) }),
});

export const NACELLE_KIT = definePackage({
  id: 'leap.nacelle-kit', kind: 'product', name: 'Nacelle kit', category: 'Nacelle parts', partNumber: 'DEMO-NAC-KIT-001',
  bom: [
    { item: 'leap.inlet-cowl', qty: 1 },
    { item: 'leap.fan-cowl', qty: 2, note: 'LH + RH' },
    { item: 'leap.thrust-reverser', qty: 2, note: 'LH + RH' },
  ],
  params: {},
  build: () => ({ object: panels(NACELLE_PANEL_IDS, 'horizontal') }),
});
