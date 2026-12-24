// The factory repository on the server (public/factory/), read and written over HTTP so the app can save what it
// changes. Used by the Vite dev/preview servers (vite.config.js) and the production server (server/serve.mjs).
//   site.json                  GET/PUT          the site: building, products on display, the list of lines
//   lines/<id>.json            GET/PUT          a production line: flow, MES numbering, work-centre data, asset instances
//   packages/index.json        GET              the catalog index (kept up to date by the server)
//   packages/<id>.json         GET/PUT/DELETE   a package manifest (DELETE: imported packages only)
//   models/<name>.3dxml        GET/PUT/DELETE   an imported package's 3D file (up to 100 MB)
// JSON files keep a .bak of the previous version. Set RTFDT_READONLY=1 to refuse writes.
// When the app's database is available it is the master copy of the site and lines (server/factoryDb.mjs): then
// site.json and lines/*.json are refused here (409; change the factory through /api/lines, /api/work-centers,
// /api/equipment, and write the files with npm run export:factory), and a package still in use cannot be deleted.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { database } from './db.mjs';
import { packageUses } from './factoryDb.mjs';

export const FACTORY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'factory');
const JSON_MAX = 8 * 1024 * 1024;
const MODEL_MAX = 100 * 1024 * 1024;
const ID = '[A-Za-z0-9][A-Za-z0-9._-]{0,120}';
const ROUTES = [
  { re: /^site\.json$/, kind: 'site' },
  { re: new RegExp(`^lines/(${ID})\\.json$`), kind: 'line' },
  { re: /^packages\/index\.json$/, kind: 'index' },
  { re: new RegExp(`^packages/(${ID})\\.json$`), kind: 'package' },
  { re: new RegExp(`^models/(${ID})\\.3dxml$`), kind: 'model' },
];

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
};

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function writeAtomic(file, data, backup = false) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (backup) await fs.copyFile(file, `${file}.bak`).catch(() => {});
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

/** Check a JSON document for its route; → an error message, or null. */
function invalid(kind, doc, id) {
  if (!doc || typeof doc !== 'object' || doc.format !== 1) return 'not a format 1 document';
  if (kind === 'site') return Array.isArray(doc.assets) && Array.isArray(doc.lines) ? null : 'a site needs assets and lines';
  if (kind === 'line') {
    if (doc.id !== id) return `the line's id must be ${id}`;
    if (!['pulse', 'feeder'].includes(doc.type)) return 'a line\'s type is pulse or feeder';
    return Array.isArray(doc.assets) && Array.isArray(doc.workCenters) ? null : 'a line needs workCenters and assets';
  }
  if (kind === 'package') {
    if (doc.id !== id) return `the package's id must be ${id}`;
    if (!['asset', 'product'].includes(doc.kind) || !doc.name || !doc.category) return 'a package needs kind (asset | product), name and category';
    return ['builder', '3dxml'].includes(doc.geometry?.kind) ? null : 'a package needs geometry (builder or 3dxml)';
  }
  return null;
}

// the catalog index: one entry per package file
const INDEX = path.join(FACTORY_DIR, 'packages', 'index.json');
let indexQueue = Promise.resolve();
function updateIndex(change) {
  indexQueue = indexQueue.then(async () => {
    const index = JSON.parse(await fs.readFile(INDEX, 'utf8').catch(() => '{"format":1,"packages":[]}'));
    index.packages = change(index.packages ?? []);
    await writeAtomic(INDEX, JSON.stringify(index, null, 2) + '\n');
  });
  return indexQueue;
}
const indexEntry = (m) => ({ id: m.id, kind: m.kind, name: m.name, category: m.category, file: `packages/${m.id}.json`, geometry: m.geometry.kind, source: m.source ?? 'built-in' });

/** Connect-style middleware for /factory/...; passes everything else on. */
export function factoryRepoMiddleware(base = '/') {
  const prefix = base.replace(/\/$/, '');
  return async (req, res, next) => {
    let url = (req.url || '').split('?')[0];
    if (prefix && url.startsWith(prefix + '/')) url = url.slice(prefix.length);
    if (!url.startsWith('/factory/')) return next();
    const rel = decodeURIComponent(url.slice('/factory/'.length));
    let route = null;
    let id = null;
    for (const r of ROUTES) { const m = rel.match(r.re); if (m) { route = r; id = m[1] ?? null; break; } }
    if (!route) return req.method === 'GET' || req.method === 'HEAD' ? next() : send(res, 400, 'Not a factory repository file.');
    const file = path.join(FACTORY_DIR, rel);
    const readonly = process.env.RTFDT_READONLY === '1';
    const isModel = route.kind === 'model';
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const body = await fs.readFile(file).catch(() => null);
        if (!body) return send(res, 404, 'Not found');
        res.statusCode = 200;
        res.setHeader('Content-Type', isModel ? 'application/octet-stream' : 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      if (route.kind === 'index') { res.setHeader('Allow', 'GET, HEAD'); return send(res, 405, 'The index is kept by the server.'); }
      if (req.method === 'PUT') {
        if (readonly) return send(res, 403, 'This server does not allow changing the factory.');
        if ((route.kind === 'site' || route.kind === 'line') && await database()) {
          return send(res, 409, 'Not saved: the factory database is the master copy of the site and lines; change them through /api/equipment, /api/work-centers and /api/lines.');
        }
        const body = await readBody(req, isModel ? MODEL_MAX : JSON_MAX);
        if (isModel) {
          if (!(body[0] === 0x50 && body[1] === 0x4b) && !/^\s*</.test(body.subarray(0, 64).toString('utf8'))) return send(res, 400, 'The body is not a 3D XML file.');
          await writeAtomic(file, body);
          return send(res, 200, 'saved');
        }
        let doc;
        try { doc = JSON.parse(body.toString('utf8')); } catch { return send(res, 400, 'The body is not JSON.'); }
        const problem = invalid(route.kind, doc, id);
        if (problem) return send(res, 400, `Not saved: ${problem}.`);
        await writeAtomic(file, body, true);
        if (route.kind === 'package') await updateIndex((list) => [...list.filter((p) => p.id !== id), indexEntry(doc)]);
        return send(res, 200, 'saved');
      }
      if (req.method === 'DELETE') {
        if (readonly) return send(res, 403, 'This server does not allow changing the factory.');
        if (route.kind === 'package') {
          const doc = JSON.parse(await fs.readFile(file, 'utf8').catch(() => 'null'));
          if (doc && doc.source !== 'imported') return send(res, 403, 'Only imported packages can be deleted.');
          const uses = await packageUses(id);
          if (uses) return send(res, 409, `${id} is still used by ${uses} item(s) in the factory: remove them first.`);
          await fs.rm(file, { force: true });
          await updateIndex((list) => list.filter((p) => p.id !== id));
          return send(res, 200, 'deleted');
        }
        if (isModel) { await fs.rm(file, { force: true }); return send(res, 200, 'deleted'); }
        return send(res, 403, 'The site and lines cannot be deleted from the app.');
      }
      res.setHeader('Allow', 'GET, HEAD, PUT, DELETE');
      return send(res, 405, 'Method not allowed');
    } catch (e) {
      return send(res, e.message === 'too large' ? 413 : 500, `Could not access ${url}: ${e.message}`);
    }
  };
}
