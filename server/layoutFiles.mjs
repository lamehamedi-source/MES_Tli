// Read and write the factory layout (public/layout/factory.layout.json) and the imported model files
// (public/imports/*.3dxml) over HTTP, for the app's "save imports to the layout". Used by the Vite dev/preview
// servers (vite.config.js) and the production server (server/serve.mjs), like the rtfdt.xml middleware.
//   GET/PUT     /layout/factory.layout.json   the body must be a layout (format 1, an assets array); a .bak is kept
//   GET/PUT/DELETE /imports/<name>.3dxml      a plain file name only (letters, digits, - _ .), up to 100 MB
// Set RTFDT_READONLY=1 to refuse writes.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
export const LAYOUT_FILE = path.join(PUBLIC, 'layout', 'factory.layout.json');
const IMPORTS_DIR = path.join(PUBLIC, 'imports');
const LAYOUT_MAX = 4 * 1024 * 1024;
const IMPORT_MAX = 100 * 1024 * 1024;
const IMPORT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.3dxml$/;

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

async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

/** Connect-style middleware for the layout and imported files; passes everything else on. */
export function layoutFilesMiddleware(base = '/') {
  const prefix = base.replace(/\/$/, '');
  return async (req, res, next) => {
    let url = (req.url || '').split('?')[0];
    if (prefix && url.startsWith(prefix + '/')) url = url.slice(prefix.length);
    const isLayout = url === '/layout/factory.layout.json';
    const importName = url.startsWith('/imports/') ? decodeURIComponent(url.slice('/imports/'.length)) : null;
    if (!isLayout && importName === null) return next();
    if (importName !== null && !IMPORT_NAME.test(importName)) return importName === '' || req.method === 'GET' ? next() : send(res, 400, 'Bad file name.');
    const readonly = process.env.RTFDT_READONLY === '1';
    try {
      if (isLayout) {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const json = await fs.readFile(LAYOUT_FILE, 'utf8');
          return send(res, 200, req.method === 'HEAD' ? '' : json, 'application/json; charset=utf-8');
        }
        if (req.method === 'PUT') {
          if (readonly) return send(res, 403, 'This server does not allow changing the layout.');
          const text = (await readBody(req, LAYOUT_MAX)).toString('utf8');
          let layout;
          try { layout = JSON.parse(text); } catch { return send(res, 400, 'The body is not JSON.'); }
          if (layout?.format !== 1 || !Array.isArray(layout.assets) || !layout.lines) return send(res, 400, 'The body is not a factory layout (format 1 with assets and lines).');
          await fs.copyFile(LAYOUT_FILE, `${LAYOUT_FILE}.bak`).catch(() => {});
          await writeAtomic(LAYOUT_FILE, text);
          return send(res, 200, 'saved');
        }
        res.setHeader('Allow', 'GET, HEAD, PUT');
        return send(res, 405, 'Method not allowed');
      }
      const file = path.join(IMPORTS_DIR, importName);
      if (req.method === 'GET' || req.method === 'HEAD') {
        const body = await fs.readFile(file).catch(() => null);
        if (!body) return send(res, 404, 'Not found');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      if (req.method === 'PUT') {
        if (readonly) return send(res, 403, 'This server does not allow saving imported files.');
        const body = await readBody(req, IMPORT_MAX);
        if (!(body[0] === 0x50 && body[1] === 0x4b) && !/^\s*</.test(body.subarray(0, 64).toString('utf8'))) return send(res, 400, 'The body is not a 3D XML file.');
        await writeAtomic(file, body);
        return send(res, 200, 'saved');
      }
      if (req.method === 'DELETE') {
        if (readonly) return send(res, 403, 'This server does not allow deleting imported files.');
        await fs.rm(file, { force: true });
        return send(res, 200, 'deleted');
      }
      res.setHeader('Allow', 'GET, HEAD, PUT, DELETE');
      return send(res, 405, 'Method not allowed');
    } catch (e) {
      return send(res, e.message === 'too large' ? 413 : 500, `Could not access ${url}: ${e.message}`);
    }
  };
}
