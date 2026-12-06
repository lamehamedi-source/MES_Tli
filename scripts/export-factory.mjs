// Write the factory from the app's database (the master copy) to the repository files: public/factory/site.json and
// lines/<id>.json, in the app's own format (one asset instance per line). For git and for the published page, which
// reads the files. Usage: npm run export:factory [-- <dir>]. Does nothing when there is no database yet.
import fs from 'node:fs';
import { DB_FILE } from '../server/db.mjs';
import { exportFactory, FACTORY_DIR } from '../server/factoryDb.mjs';

const dir = process.argv[2] || FACTORY_DIR;
if (!fs.existsSync(DB_FILE)) {
  console.log(`No database at ${DB_FILE}: the files in ${dir} are already the factory.`);
} else {
  const written = await exportFactory(dir);
  console.log(written.length ? `Exported to ${dir}: ${written.join(', ')}` : `${dir} is up to date with the database.`);
}
