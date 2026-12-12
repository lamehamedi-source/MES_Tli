// Asset packages: work-station equipment (benches, carts, monitors, turntable, part fixtures, actuator rig).
import * as THREE from 'three';
import { definePackage } from '../catalog.js';
import { mat, box, textTexture, saddle, UNITS_PER_METER, AXIS_HEIGHT } from './common.js';

definePackage({
  id: 'sf.workbench', kind: 'asset', name: 'Workbench with tool board', category: 'Equipment',
  params: { length: { type: 'number', default: 2.4 } },
  build({ length }) {
    const g = new THREE.Group();
    const h = 0.85 * UNITS_PER_METER;
    g.add(box(length, 0.06, 0.8, mat.benchTop, 0, h, 0));
    for (const x of [-length / 2 + 0.1, length / 2 - 0.1]) for (const z of [-0.33, 0.33]) g.add(box(0.06, h, 0.06, mat.steel, x, h / 2, z));
    g.add(box(length, 0.9, 0.04, mat.dark, 0, h + 0.45, -0.38));
    g.add(box(0.3, 0.12, 0.25, mat.steel, -0.6, h + 0.09, 0.05), box(0.5, 0.08, 0.3, mat.toolCart, 0.4, h + 0.07, 0.1));
    return { object: g };
  },
});

definePackage({
  id: 'sf.tool-cart', kind: 'asset', name: 'Tool cart', category: 'Tools',
  params: {},
  build() {
    const g = new THREE.Group();
    g.add(box(0.7, 0.8, 0.45, mat.toolCart, 0, 0.5, 0));
    for (let i = 0; i < 4; i++) g.add(box(0.66, 0.012, 0.01, mat.dark, 0, 0.3 + i * 0.18, 0.228));
    g.add(box(0.06, 0.06, 0.06, mat.dark, 0, 0.07, 0));
    return { object: g };
  },
});

definePackage({
  id: 'sf.station-monitor', kind: 'asset', name: 'Station monitor (operator screen)', category: 'Devices',
  params: { heading: { type: 'string', default: 'STATION' }, title: { type: 'string', default: '' } },
  build({ heading, title }) {
    const g = new THREE.Group();
    g.add(box(0.06, 1.5, 0.06, mat.steel, 0, 0.75, 0), box(0.5, 0.04, 0.5, mat.steel, 0, 0.02, 0));
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.55),
      new THREE.MeshBasicMaterial({ map: textTexture([heading, title, 'Status: in work'], { width: 512, height: 320 }) }),
    );
    screen.position.set(0, 1.6, 0.04);
    // andon lamp on top of the screen, lit in the status colour (setStatus)
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 20), new THREE.MeshBasicMaterial({ color: 0x3a3f47 }));
    lamp.position.set(0, 2.0, 0);
    g.add(box(0.96, 0.6, 0.06, mat.dark, 0, 1.6, 0), screen, box(0.04, 0.1, 0.04, mat.steel, 0, 1.92, 0), lamp);
    let key = '';
    return {
      object: g,
      api: {
        /** Show a status on the screen and the lamp: { color, text } (CSS colour, one line); null: back to idle. */
        setStatus(status) {
          const next = status ? `${status.color}|${status.text}` : '';
          if (next === key) return;
          key = next;
          lamp.material.color.set(status?.color ?? 0x3a3f47);
          screen.material.map?.dispose();
          screen.material.map = textTexture([heading, title, status ? status.text : 'Status: in work'], { width: 512, height: 320, accent: status?.color ?? '#f2c230' });
          screen.material.needsUpdate = true;
        },
      },
    };
  },
});

definePackage({
  id: 'sf.turntable', kind: 'asset', name: 'Assembly turntable', category: 'Equipment',
  description: 'Powered round table; a part on it turns slowly so operators reach every side.',
  params: { radius: { type: 'number', default: 1.25 }, height: { type: 'number', default: 0.35 }, speed: { type: 'number', default: 0.15, unit: 'rad/s' } },
  tags: { run: { dir: 'in', stType: 'BOOL' }, angle: { dir: 'out', stType: 'REAL' } },
  mounts: { top: 'On the table top; turns with it' },
  build({ radius, height, speed }) {
    const g = new THREE.Group();
    const table = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 48), mat.steel);
    disc.position.y = height / 2;
    table.add(disc);
    const top = new THREE.Group();
    top.position.y = height + 0.01;
    table.add(top);
    g.add(table);
    return { object: g, api: { mounts: { top }, update(t) { table.rotation.y = t * speed; } } };
  },
});

definePackage({
  id: 'sf.panel-fixture', kind: 'asset', name: 'Nacelle panel fixture', category: 'Equipment',
  description: 'Base plate with two saddles holding a nacelle half (axis along X) at the engine axis height.',
  params: { axisHeight: { type: 'number', default: AXIS_HEIGHT }, saddleSpacing: { type: 'number', default: 0.7 } },
  mounts: { cradle: 'On the saddles, axis along X' },
  build({ axisHeight, saddleSpacing }) {
    const g = new THREE.Group();
    g.add(box(1.2, 0.06, 1.6, mat.steel, 0, 0.03, 0));
    const cradle = new THREE.Group();
    cradle.position.y = axisHeight;
    for (const x of [-saddleSpacing / 2, saddleSpacing / 2]) cradle.add(saddle(x));
    g.add(cradle);
    return { object: g, api: { mounts: { cradle } } };
  },
});

definePackage({
  id: 'sf.actuator-test-rig', kind: 'asset', name: 'Thrust reverser actuator rig', category: 'Equipment',
  params: { axisHeight: { type: 'number', default: AXIS_HEIGHT }, spread: { type: 'number', default: 1.9 } },
  tags: { extend: { dir: 'in', stType: 'BOOL' }, extended: { dir: 'out', stType: 'BOOL' } },
  build({ axisHeight, spread }) {
    const g = new THREE.Group();
    for (const z of [-spread, spread]) for (const y of [-0.5, 0, 0.5]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8), mat.steel);
      rod.rotation.z = Math.PI / 2;
      rod.position.set(0, axisHeight + y, z);
      g.add(rod);
    }
    return { object: g };
  },
});
