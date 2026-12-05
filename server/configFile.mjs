// Read and write the factory configuration file (rtfdt.xml) over HTTP: GET returns it, PUT replaces it.
// Used by the Vite dev/preview servers (vite.config.js) and the production server (server/serve.mjs).
// Only this one file can be written; the body must be a factory configuration; the previous version is kept as
// rtfdt.xml.bak. Set RTFDT_READONLY=1 to refuse writes.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONFIG_ROUTE = '/config/rtfdt.xml';
export const CONFIG_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'config', 'rtfdt.xml');
const MAX_BYTES = 256 * 1024;

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Connect-style middleware: handles GET/PUT on CONFIG_ROUTE, passes everything else on. */
export function configFileMiddleware(base = '/') {
  const route = `${base.replace(/\/$/, '')}${CONFIG_ROUTE}`;
  return async (req, res, next) => {
    const url = (req.url || '').split('?')[0];
    if (url !== route && url !== CONFIG_ROUTE) return next();
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const xml = await fs.readFile(CONFIG_FILE, 'utf8');
        return send(res, 200, req.method === 'HEAD' ? '' : xml, 'application/xml; charset=utf-8');
      }
      if (req.method === 'PUT') {
        if (process.env.RTFDT_READONLY === '1') return send(res, 403, 'This server does not allow changing rtfdt.xml.');
        const xml = await readBody(req);
        // a factory configuration, and nothing that could be anything else
        if (!/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<factoryConfiguration[\s>]/.test(xml) || !/<\/factoryConfiguration>\s*$/.test(xml)) {
          return send(res, 400, 'The body is not a factory configuration (<factoryConfiguration> … </factoryConfiguration>).');
        }
        await fs.mkdir(path.dirname(CONFIG_FILE), { recursive: true });
        await fs.copyFile(CONFIG_FILE, `${CONFIG_FILE}.bak`).catch(() => {});
        const tmp = `${CONFIG_FILE}.tmp`;
        await fs.writeFile(tmp, xml, 'utf8');
        await fs.rename(tmp, CONFIG_FILE);
        return send(res, 200, 'saved');
      }
      res.setHeader('Allow', 'GET, HEAD, PUT');
      return send(res, 405, 'Method not allowed');
    } catch (e) {
      return send(res, e.message === 'too large' ? 413 : 500, `Could not access rtfdt.xml: ${e.message}`);
    }
  };
}
