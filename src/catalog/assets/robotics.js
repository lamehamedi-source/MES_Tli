// Asset packages: robot cells. The AFP cell is equipment; the panel it lays is a product instance given to it as its
// workpiece (ctx.workpiece), and its program is generated from that product's ply book.
import { definePackage } from '../catalog.js';
import { createAfpCell } from '../../afpCell.js';

definePackage({
  id: 'sf.afp-cell', kind: 'asset', name: 'Robot AFP cell (Coriolis-style)', category: 'Robots',
  description: 'Six-axis robot on a rail car with creel, 8-tow AFP head and ply gripper on quick-change plates, docking station, kit table, positioner with a curved layup tool.',
  params: { speed: { type: 'number', default: 25, min: 1, max: 100, label: 'Program speed ×' } },
  tags: {
    heaterTemp: { dir: 'out', stType: 'REAL' },
    compaction: { dir: 'out', stType: 'REAL' },
    ply: { dir: 'out', stType: 'INT' },
    course: { dir: 'out', stType: 'INT' },
    cycleStart: { dir: 'in', stType: 'BOOL' },
  },
  mounts: { tool: 'Layup tool on the positioner (the workpiece is laid here)' },
  build({ speed }, { workpiece }) {
    if (!workpiece) throw new Error('sf.afp-cell needs a workpiece (a leap.inlet-fs-panel product instance)');
    const cell = createAfpCell(0, workpiece);
    cell.setSpeed(speed);
    return { object: cell.group, api: cell };
  },
});
