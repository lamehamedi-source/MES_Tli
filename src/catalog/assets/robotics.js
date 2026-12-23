// Asset packages: robot cells. The weld cell is equipment; the cell module it welds is a product instance given to it
// as its workpiece (ctx.workpiece), and its weld program is generated from that module's weld spots.
import { definePackage } from '../catalog.js';
import { createWeldCell } from '../../weldCell.js';

definePackage({
  id: 'sf.weld-cell', kind: 'asset', name: 'Robot welding cell (battery cell connectors)', category: 'Robots',
  description: 'Six-axis robot with a resistance spot-welding head, fixture table, vision camera and weld controller, in a safety fence with a light curtain at the loading side.',
  params: { speed: { type: 'number', default: 3, min: 0.5, max: 20, label: 'Program speed ×' } },
  tags: {
    weldCurrent: { dir: 'out', stType: 'REAL', desc: 'Weld current, kA' },
    spot: { dir: 'out', stType: 'INT', desc: 'Spots welded on the module in the cell' },
    strip: { dir: 'out', stType: 'STRING' },
    cycleStart: { dir: 'in', stType: 'BOOL' },
  },
  mounts: { fixture: 'The fixture table (the workpiece is welded here)' },
  build({ speed }, { workpiece }) {
    if (!workpiece) throw new Error('sf.weld-cell needs a workpiece (an ebike.cell-module product instance)');
    const cell = createWeldCell(workpiece);
    cell.setSpeed(speed);
    return { object: cell.group, api: cell };
  },
});
