// User preferences and settings, stored in the database table "personalization" (SQLite, built into Node: node:sqlite).
// Used by the Vite dev/preview servers (vite.config.js) and the production server (server/serve.mjs).
//
//   personalization(user_id TEXT, pref_key TEXT, pref_value TEXT (JSON), updated_at TEXT (ISO), PRIMARY KEY (user_id, pref_key))
//
// Who the user is: the name a sign-on proxy puts in X-Forwarded-User / X-Remote-User when there is one; otherwise
// the user name chosen in the app (cookie sf_user, set by PUT /api/personalization/user), or an anonymous id the
// server gives on the first visit (same cookie, kept a year).
//   GET    /api/personalization              → { user, named, source, prefs: { key: value }, updatedAt }
//   PUT    /api/personalization/<key>        body: the value as JSON → saved for this user
//   DELETE /api/personalization/<key>        → that preference back to the default
//   DELETE /api/personalization              → all of this user's preferences back to the defaults
//   PUT    /api/personalization/user         body: { "name": "…" } → use that user (cookie); returns its preferences
// The database file is data/factory.db (RTFDT_DB sets another path). RTFDT_READONLY=1 refuses writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const DB_FILE = process.env.RTFDT_DB || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'factory.db');
const ROUTE = '/api/personalization';
const KEY = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
const USER = /^[A-Za-z0-9][A-Za-z0-9 ._@-]{0,63}$/;
const MAX_VALUE = 64 * 1024;
const COOKIE = 'sf_user';

let db = null;
let dbError = null;
async function database() {
  // the file was removed or replaced while open: open it again (a new, empty table if it is gone)
  if (db && !fs.existsSync(DB_FILE)) { try { db.close(); } catch { /* ignore */ } db = null; }
  if (db || dbError) return db;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    db = new DatabaseSync(DB_FILE);
    db.exec(`CREATE TABLE IF NOT EXISTS personalization (
      user_id    TEXT NOT NULL,
      pref_key   TEXT NOT NULL,
      pref_value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, pref_key)
    )`);
  } catch (e) {
    dbError = `the personalization database is not available (${e.message}; it needs Node 22.5 or later)`;
  }
  return db;
}

const send = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_VALUE) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const cookieOf = (req) => {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
};
const setCookie = (res, value) => res.setHeader('Set-Cookie',
  `${COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${365 * 24 * 3600}; SameSite=Lax; HttpOnly`);

/** The user of a request: { id, named, source }. Gives an anonymous id (cookie) on the first visit. */
function userOf(req, res) {
  const proxied = req.headers['x-forwarded-user'] || req.headers['x-remote-user'];
  if (proxied && USER.test(String(proxied))) return { id: `user:${proxied}`, named: true, source: 'sign-on' };
  const c = cookieOf(req);
  if (c && /^user:/.test(c) && USER.test(c.slice(5))) return { id: c, named: true, source: 'app' };
  if (c && /^anon:[0-9a-f-]{36}$/.test(c)) return { id: c, named: false, source: 'app' };
  const id = `anon:${crypto.randomUUID()}`;
  setCookie(res, id);
  return { id, named: false, source: 'app' };
}

function prefsOf(userId) {
  const rows = db.prepare('SELECT pref_key, pref_value, updated_at FROM personalization WHERE user_id = ? ORDER BY pref_key').all(userId);
  const prefs = {};
  let updatedAt = null;
  for (const r of rows) {
    try { prefs[r.pref_key] = JSON.parse(r.pref_value); } catch { continue; }
    if (!updatedAt || r.updated_at > updatedAt) updatedAt = r.updated_at;
  }
  return { prefs, updatedAt };
}
const shown = (u) => ({ user: u.id.replace(/^user:/, ''), named: u.named, source: u.source });

/** Connect-style middleware for /api/personalization; passes everything else on. */
export function personalizationMiddleware(base = '/') {
  const prefix = base.replace(/\/$/, '');
  return async (req, res, next) => {
    let url = (req.url || '').split('?')[0];
    if (prefix && url.startsWith(prefix + '/')) url = url.slice(prefix.length);
    if (url !== ROUTE && !url.startsWith(ROUTE + '/')) return next();
    const key = url === ROUTE ? null : decodeURIComponent(url.slice(ROUTE.length + 1));
    if (!(await database())) return send(res, 503, dbError);
    const readonly = process.env.RTFDT_READONLY === '1';
    try {
      let user = userOf(req, res);
      if (req.method === 'GET' && key === null) return send(res, 200, { ...shown(user), ...prefsOf(user.id) });
      if (readonly && req.method !== 'GET') return send(res, 403, 'This server does not allow saving preferences.');

      if (key === 'user' && req.method === 'PUT') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, 'The body is not JSON.'); }
        if (user.source === 'sign-on') return send(res, 409, 'The user is set by the sign-on; it cannot be changed here.');
        const name = String(body?.name ?? '').trim();
        if (name && !USER.test(name)) return send(res, 400, 'A user name has letters, digits, spaces and . _ @ - (up to 64).');
        const anon = name ? null : (/^anon:/.test(user.id) ? user.id : `anon:${crypto.randomUUID()}`);
        const id = name ? `user:${name}` : anon;
        setCookie(res, id);
        user = { id, named: Boolean(name), source: 'app' };
        return send(res, 200, { ...shown(user), ...prefsOf(id) });
      }
      if (key !== null && !KEY.test(key)) return send(res, 400, 'Bad preference key.');

      if (req.method === 'PUT' && key !== null) {
        const text = await readBody(req);
        try { JSON.parse(text); } catch { return send(res, 400, 'The body is not JSON.'); }
        const now = new Date().toISOString();
        db.prepare(`INSERT INTO personalization (user_id, pref_key, pref_value, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (user_id, pref_key) DO UPDATE SET pref_value = excluded.pref_value, updated_at = excluded.updated_at`)
          .run(user.id, key, text, now);
        return send(res, 200, { ...shown(user), key, updatedAt: now });
      }
      if (req.method === 'DELETE') {
        if (key === null) db.prepare('DELETE FROM personalization WHERE user_id = ?').run(user.id);
        else db.prepare('DELETE FROM personalization WHERE user_id = ? AND pref_key = ?').run(user.id, key);
        return send(res, 200, { ...shown(user), ...prefsOf(user.id) });
      }
      res.setHeader('Allow', key === null ? 'GET, DELETE' : 'PUT, DELETE');
      return send(res, 405, 'Method not allowed');
    } catch (e) {
      return send(res, e.message === 'too large' ? 413 : 500, `Personalization: ${e.message}`);
    }
  };
}
