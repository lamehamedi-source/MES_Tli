// The factory asset catalog: everything the factory is made of. Importing this registers the asset packages.
import './assets/structure.js';
import './assets/equipment.js';
import './assets/transport.js';
import './assets/people.js';
import './assets/robotics.js';

export { definePackage, getPackage, hasPackage, removePackage, listPackages, instantiate, resolveParams, applyManifest, registerImported } from './catalog.js';
export { BIKE_BB_HEIGHT, WORK_HEIGHT, UNITS_PER_METER } from './assets/common.js';
