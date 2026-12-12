// Production server: serves the built app (dist/) and reads/writes the factory configuration (rtfdt.xml), the factory
// repository (public/factory: site, lines, package catalog, 3D models) and the users' preferences (database
// table personalization) the factory tables (lines, work centres, equipment) and the people (employees, roles, qualifications), all in data/factory.db, so the app can save them. Usage: npm run build && npm run serve [-- --port 8080 --host 0.0.0.0]
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configFileMiddleware, CONFIG_FILE } from './configFile.mjs';
import { factoryRepoMiddleware, FACTORY_DIR } from './factoryRepo.mjs';
import { factoryDbMiddleware } from './factoryDb.mjs';
import { peopleDbMiddleware } from './peopleDb.mjs';
import { operationsDbMiddleware } from './operationsDb.mjs';
import { personalizationMiddleware, DB_FILE } from './personalization.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const port = Number(arg('port', process.env.PORT || 8080));
const host = arg('host', process.env.HOST || '127.0.0.1'); // local only unless asked otherwise
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.xml': 'application/xml', '.md': 'text/markdown', '.txt': 'text/plain' };
const config = configFileMiddleware('/');
const factoryRepo = factoryRepoMiddleware('/');
const personalization = personalizationMiddleware('/');
const factoryDb = factoryDbMiddleware('/');
const peopleDb = peopleDbMiddleware('/');
const operationsDb = operationsDbMiddleware('/');

http.createServer((req, res) => {
  config(req, res, () => factoryRepo(req, res, () => personalization(req, res, () => factoryDb(req, res, () => peopleDb(req, res, () => operationsDb(req, res, async () => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
    let rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, `.${rel}`);
    if (!file.startsWith(root + path.sep)) { res.statusCode = 403; return res.end(); }
    try {
      const body = await fs.readFile(file);
      res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.statusCode = 404;
      res.end('Not found');
    }
  }))))));
}).listen(port, host, () => {
  console.log(`Smart Factory 3D on http://${host}:${port}  (configuration: ${CONFIG_FILE}, factory: ${FACTORY_DIR}, database: ${DB_FILE})`);
});
