// Write the factory and the people from the app's database (the source of truth) to the repository files:
// public/factory/site.json, lines/<id>.json, people.json and operations.json, in the app's own format (one row per line). For git and
// for the published page, which reads the files. Usage: npm run export:factory [-- <dir>]. Does nothing when there is
// no database yet (then the files are the data).
import fs from 'node:fs';
import { DB_FILE } from '../server/db.mjs';
import { exportFactory, FACTORY_DIR } from '../server/factoryDb.mjs';
import { exportPeople } from '../server/peopleDb.mjs';
import { exportOperations } from '../server/operationsDb.mjs';

const dir = process.argv[2] || FACTORY_DIR;
if (!fs.existsSync(DB_FILE)) {
  console.log(`No database at ${DB_FILE}: the files in ${dir} are already the data.`);
} else {
  const written = [...await exportFactory(dir), ...await exportPeople(dir), ...await exportOperations(dir)];
  console.log(written.length ? `Exported to ${dir}: ${written.join(', ')}` : `${dir} is up to date with the database.`);
}
