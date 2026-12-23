// Asset packages: work-station equipment (benches, carts, monitors, turntable, assembly tables, parts racks, battery tester).
import * as THREE from 'three';
import { definePackage } from '../catalog.js';
import { mat, box, textTexture, UNITS_PER_METER, WORK_HEIGHT } from './common.js';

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

const esd = new THREE.MeshStandardMaterial({ color: 0x2c4f7c, roughness: 0.9 });
const binColors = [0x2a5d9f, 0xc0392b, 0xf2c230, 0x3a9d5d].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));

definePackage({
  id: 'sf.assembly-table', kind: 'asset', name: 'Assembly table (ESD)', category: 'Equipment',
  description: 'Steel table with an ESD mat and a fixture plate, at working height; the part in work sits on its top.',
  params: { length: { type: 'number', default: 1.4 }, depth: { type: 'number', default: 0.8 } },
  mounts: { top: 'On the fixture plate, at working height' },
  build({ length, depth }) {
    const g = new THREE.Group();
    const h = WORK_HEIGHT;
    g.add(box(length, 0.05, depth, mat.benchTop, 0, h - 0.045, 0), box(length - 0.1, 0.012, depth - 0.1, esd, 0, h - 0.014, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.06, h - 0.07, 0.06, mat.steel, sx * (length / 2 - 0.08), (h - 0.07) / 2, sz * (depth / 2 - 0.08)));
    g.add(box(length - 0.2, 0.04, 0.04, mat.steel, 0, 0.2, 0));
    const top = new THREE.Group();
    top.position.y = h - 0.008;
    g.add(top);
    return { object: g, api: { mounts: { top } } };
  },
});

definePackage({
  id: 'sf.parts-rack', kind: 'asset', name: 'Parts flow rack', category: 'Equipment',
  description: 'Gravity flow rack with coloured bins on three tilted shelves, loaded from the back, picked from the front.',
  params: { length: { type: 'number', default: 1.6 } },
  build({ length }) {
    const g = new THREE.Group();
    for (const x of [-length / 2, length / 2]) for (const z of [-0.3, 0.3]) g.add(box(0.05, 1.7, 0.05, mat.steel, x, 0.85, z));
    for (let i = 0; i < 3; i++) {
      const y = 0.45 + i * 0.45;
      const shelf = box(length, 0.03, 0.66, mat.steel, 0, y, 0);
      shelf.rotation.x = 0.12;
      g.add(shelf);
      const n = Math.max(2, Math.floor(length / 0.32));
      for (let k = 0; k < n; k++) {
        const bin = box(0.26, 0.14, 0.4, binColors[(i + k) % binColors.length], -length / 2 + 0.2 + k * ((length - 0.4) / Math.max(1, n - 1)), y + 0.09, 0.08);
        bin.rotation.x = 0.12;
        g.add(bin);
      }
    }
    return { object: g };
  },
});

definePackage({
  id: 'sf.battery-tester', kind: 'asset', name: 'Battery end-of-line tester', category: 'Equipment',
  description: 'Test table and cabinet: insulation, capacity and BMS communication tests, then charging to shipping level.',
  params: {},
  tags: { testRunning: { dir: 'out', stType: 'BOOL' }, packVoltage: { dir: 'out', stType: 'REAL' } },
  mounts: { top: 'On the test table, at working height' },
  build() {
    const g = new THREE.Group();
    const h = WORK_HEIGHT;
    g.add(box(1.2, 0.05, 0.7, mat.benchTop, 0, h - 0.045, 0), box(1.1, 0.012, 0.6, esd, 0, h - 0.014, 0));
    for (const sx of [-0.52, 0.52]) for (const sz of [-0.28, 0.28]) g.add(box(0.05, h - 0.07, 0.05, mat.steel, sx, (h - 0.07) / 2, sz));
    g.add(box(0.6, 1.5, 0.5, mat.dark, 0.95, 0.75, -0.1));
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.24), new THREE.MeshBasicMaterial({ color: 0x1d6fd1 }));
    screen.position.set(0.95, 1.2, 0.151);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 16), new THREE.MeshBasicMaterial({ color: 0x30d060 }));
    lamp.position.set(0.95, 1.56, -0.1);
    g.add(screen, lamp);
    const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.7, 1.0, 0.1), new THREE.Vector3(0.45, h + 0.2, 0.15), new THREE.Vector3(0.15, h + 0.05, 0.05)]), 12, 0.012, 6), mat.dark);
    g.add(cable);
    const top = new THREE.Group();
    top.position.y = h - 0.008;
    g.add(top);
    return { object: g, api: { mounts: { top } } };
  },
});
