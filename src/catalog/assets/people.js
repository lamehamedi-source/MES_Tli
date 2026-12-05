// Asset packages: people. Operators are part of the factory's resources (a work centre's crew), not of the product.
import { definePackage } from '../catalog.js';
import { createMannequin } from '../../mannequin.js';
import { UNITS_PER_METER } from './common.js';

definePackage({
  id: 'sf.operator', kind: 'asset', name: 'Operator (1.75 m mannequin)', category: 'People',
  params: { phase: { type: 'number', default: 0, unit: 's', label: 'Animation offset' } },
  build({ phase }) {
    const m = createMannequin();
    m.group.scale.setScalar(UNITS_PER_METER);
    return { object: m.group, api: { update: (t) => m.update(t + phase) } };
  },
});
