// The app's database (SQLite, built into Node 22.5+: node:sqlite): the source of truth for the factory
// (server/factoryDb.mjs), the people (server/peopleDb.mjs) and the users' preferences (server/personalization.mjs).
// One file, data/factory.db (RTFDT_DB sets another path). Each module creates its own tables with CREATE TABLE IF NOT
// EXISTS and fills them from its seed file on first start.
//
// Shared by the modules, so the data layer works the same everywhere:
//   - rows are deactivated, not deleted (active, created_at, updated_at, removed_at on every table);
//   - references between tables (also across modules) block deactivating a row that active rows still use;
//   - every change made through the API is written to audit_log (who, when, table, row, before, after);
//   - one REST router (apiMiddleware) for the documents (GET /api/<doc>) and the tables (/api/<resource>[/<id>]);
//   - one file format for the seed and export files (formatDoc);
//   - data migrations (addMigration): a change to the data made once in every database, also one filled earlier
//     from older seed files, recorded in the migrations table and the audit log.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DB_FILE = process.env.RTFDT_DB || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'factory.db');
const MAX_BODY = 1024 * 1024;

let db = null;
let dbError = null;
const setups = []; // table creation and seeding, run each time the database is (re)opened, in registration order

/** Register a setup function (db) => void, run when the database opens. */
export function onOpen(fn) {
  setups.push(fn);
  if (db) fn(db);
}

onOpen((d) => d.exec(`CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  actor      TEXT NOT NULL,
  table_name TEXT NOT NULL,
  row_id     TEXT NOT NULL,
  action     TEXT NOT NULL CHECK (action IN ('create', 'update', 'remove')),
  before     TEXT,
  after      TEXT
);
CREATE INDEX IF NOT EXISTS audit_row ON audit_log (table_name, row_id);
CREATE TABLE IF NOT EXISTS migrations (
  id         TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL,
  note       TEXT
);`));

// ---- migrations ----
const migrations = [];
/**
 * Register a data migration: fn(db) → a note (what it did). Run once per database, after every module has created
 * and seeded its tables, in registration order, each in a transaction. It must check the data first: a database
 * seeded from files that already hold the change only records the migration.
 */
export const addMigration = (id, fn) => migrations.push({ id, fn });

function runMigrations(d) {
  for (const m of migrations) {
    if (d.prepare('SELECT 1 FROM migrations WHERE id = ?').get(m.id)) continue;
    transaction(d, () => {
      const note = m.fn(d) ?? '';
      d.prepare('INSERT INTO migrations (id, applied_at, note) VALUES (?, ?, ?)').run(m.id, now(), String(note));
    });
  }
}

/** The open database, or null (then dbProblem() says why). */
export async function database() {
  // the file was removed or replaced while open: open it again (new tables, filled from the seed files, if it is gone)
  if (db && !fs.existsSync(DB_FILE)) { try { db.close(); } catch { /* ignore */ } db = null; }
  if (db || dbError) return db;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    db = new DatabaseSync(DB_FILE);
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    for (const fn of setups) fn(db);
    runMigrations(db);
  } catch (e) {
    db = null;
    dbError = `the database is not available (${e.message}; it needs Node 22.5 or later)`;
  }
  return db;
}

export const dbProblem = () => dbError;

let depth = 0;
/** Run fn inside a transaction (rolled back if it throws). Nested calls join the outer transaction. */
export function transaction(d, fn) {
  if (depth > 0) { depth++; try { return fn(); } finally { depth--; } }
  d.exec('BEGIN');
  depth = 1;
  try {
    const r = fn();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  } finally {
    depth = 0;
  }
}

// ---- values ----
export const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);
/** A value to a JSON column (null stays NULL). */
export const toJson = (v) => (v === undefined || v === null ? null : JSON.stringify(v));
/** A JSON column to a value (NULL → undefined). */
export const fromJson = (s) => (s === null || s === undefined ? undefined : JSON.parse(s));
export const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** An error the API answers with its status and message. */
export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
export const bad = (msg, status = 400) => { throw new ApiError(status, msg); };

// ---- references ----
// { table, column, target, label }: active rows of table whose column holds a target row's id keep it from being
// deactivated. Registered by the modules (also across them: the people's assignments reference work centres).
const references = [];
export const addReference = (ref) => references.push(ref);

/** Refuse (409) if active rows still reference this row of target. */
export function checkReferences(d, target, id) {
  for (const r of references.filter((x) => x.target === target)) {
    const n = d.prepare(`SELECT COUNT(*) AS n FROM ${r.table} WHERE ${r.column} = ? AND active = 1`).get(id).n;
    if (n) bad(`${id} is still used by ${n} ${r.label}: change or remove ${n === 1 ? 'it' : 'them'} first`, 409);
  }
}

// ---- audit ----
/** Who makes a request, for the audit log: the sign-on user, the user chosen in the app (cookie), or anonymous. */
export function actorOf(req) {
  const proxied = req.headers['x-forwarded-user'] || req.headers['x-remote-user'];
  if (proxied) return `user:${String(proxied).slice(0, 64)}`;
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sf_user=([^;]*)/);
  return m ? decodeURIComponent(m[1]).slice(0, 80) : 'anonymous';
}

export function audit(d, { actor, table, rowId, action, before, after }) {
  d.prepare('INSERT INTO audit_log (at, actor, table_name, row_id, action, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(now(), actor, table, String(rowId), action, toJson(before), toJson(after));
}

// ---- files ----
/**
 * A document as the seed and export files keep it: JSON with two-space indents, and each list named in `lists` one
 * row per line (so the file reads like a table).
 */
export function formatDoc(doc, lists = ['assets']) {
  const marks = {};
  const shallow = { ...doc };
  for (const k of lists) if (Array.isArray(doc[k])) { shallow[k] = `__LIST_${k}__`; marks[k] = doc[k]; }
  let text = JSON.stringify(shallow, null, 2);
  for (const [k, rows] of Object.entries(marks)) {
    const body = rows.length ? `[\n${rows.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]` : '[]';
    text = text.replace(`"__LIST_${k}__"`, () => body);
  }
  return text + '\n';
}

/** Write text to file if it differs. → true if written */
export function writeIfChanged(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.writeFileSync(file, text);
  return true;
}

// ---- HTTP ----
export const send = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

export function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new ApiError(413, 'too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new ApiError(400, 'The body is not JSON.')); }
    });
    req.on('error', reject);
  });
}

/**
 * Connect-style middleware for a module's API.
 *   docs:      { name: (db) => document }                       GET /api/<name>
 *   resources: { name: { table, key = 'id', out(row), create(db, body), update(db, id, body), remove(db, id),
 *                        order, filters: { queryParam: column } } }
 *     GET    /api/<name>[?<filter>=…][&all=1]   active rows (all=1: deactivated ones too)
 *     GET    /api/<name>/<id>                   one row
 *     POST   /api/<name>                        create (without create: 405)
 *     PUT    /api/<name>/<id>                   change
 *     DELETE /api/<name>/<id>                   deactivate (refused while active rows reference it)
 * Writes run in a transaction with their audit_log entry. RTFDT_READONLY=1 refuses them.
 */
export function apiMiddleware(base, { docs = {}, resources = {} }) {
  const prefix = base.replace(/\/$/, '');
  const names = [...Object.keys(docs), ...Object.keys(resources)].map((n) => n.replace(/[-]/g, '\\-')).join('|');
  const ROUTE = new RegExp(`^/api/(${names})(?:/(.+))?$`);
  return async (req, res, next) => {
    const [rawPath, query = ''] = (req.url || '').split('?');
    let url = rawPath;
    if (prefix && url.startsWith(prefix + '/')) url = url.slice(prefix.length);
    const m = url.match(ROUTE);
    if (!m) return next();
    const d = await database();
    if (!d) return send(res, 503, dbProblem());
    const [, name, rawId] = m;
    const id = rawId ? decodeURIComponent(rawId) : null;
    const q = new URLSearchParams(query);
    try {
      if (docs[name]) {
        if (req.method !== 'GET' || id) return send(res, 405, `GET /api/${name} only`);
        return send(res, 200, { ...docs[name](d), source: 'database' });
      }
      const r = resources[name];
      const key = r.key ?? 'id';
      const rowOf = (rowId) => d.prepare(`SELECT * FROM ${r.table} WHERE ${key} = ?`).get(rowId);
      if (req.method === 'GET') {
        if (id) { const row = rowOf(id); return row ? send(res, 200, r.out(row)) : send(res, 404, 'Not found'); }
        const where = [q.get('all') === '1' ? '1 = 1' : 'active = 1'];
        const vals = [];
        for (const [param, column] of Object.entries(r.filters ?? {})) if (q.get(param)) { where.push(`${column} = ?`); vals.push(q.get(param)); }
        return send(res, 200, d.prepare(`SELECT * FROM ${r.table} WHERE ${where.join(' AND ')} ORDER BY ${r.order ?? key}`).all(...vals).map(r.out));
      }
      if (process.env.RTFDT_READONLY === '1') return send(res, 403, 'This server does not allow changes.');
      const actor = actorOf(req);
      if (req.method === 'POST' && !id && r.create) {
        const body = await readBody(req);
        const out = transaction(d, () => {
          const created = r.create(d, body);
          audit(d, { actor, table: r.table, rowId: created[snakeToCamel(key)] ?? created.id, action: 'create', after: created });
          return created;
        });
        return send(res, 201, out);
      }
      if (req.method === 'PUT' && id && r.update) {
        const body = await readBody(req);
        const out = transaction(d, () => {
          const before = rowOf(id);
          const after = r.update(d, id, body);
          audit(d, { actor, table: r.table, rowId: id, action: 'update', before: before && r.out(before), after });
          return after;
        });
        return send(res, 200, out);
      }
      if (req.method === 'DELETE' && id && r.remove) {
        const out = transaction(d, () => {
          const before = rowOf(id);
          if (before?.active) checkReferences(d, r.table, id);
          const after = r.remove(d, id);
          audit(d, { actor, table: r.table, rowId: id, action: 'remove', before: before && r.out(before), after });
          return after;
        });
        return send(res, 200, out);
      }
      res.setHeader('Allow', id ? ['GET', r.update && 'PUT', r.remove && 'DELETE'].filter(Boolean).join(', ') : ['GET', r.create && 'POST'].filter(Boolean).join(', '));
      return send(res, 405, 'Method not allowed');
    } catch (e) {
      return send(res, e.status ?? 500, e.status ? e.message : `Database: ${e.message}`);
    }
  };
}

const snakeToCamel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
