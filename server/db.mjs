// The app's database (SQLite, built into Node 22.5+: node:sqlite), shared by the server modules: the factory tables
// (server/factoryDb.mjs) and the users' preferences (server/personalization.mjs). One file, data/factory.db
// (RTFDT_DB sets another path). Each module creates its own tables with CREATE TABLE IF NOT EXISTS.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DB_FILE = process.env.RTFDT_DB || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'factory.db');

let db = null;
let dbError = null;
const setups = []; // table creation and seeding, run each time the database is (re)opened

/** Register a setup function (db) => void, run when the database opens. */
export function onOpen(fn) {
  setups.push(fn);
  if (db) fn(db);
}

/** The open database, or null (then dbProblem() says why). */
export async function database() {
  // the file was removed or replaced while open: open it again (new, empty tables if it is gone)
  if (db && !fs.existsSync(DB_FILE)) { try { db.close(); } catch { /* ignore */ } db = null; }
  if (db || dbError) return db;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    db = new DatabaseSync(DB_FILE);
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    for (const fn of setups) fn(db);
  } catch (e) {
    db = null;
    dbError = `the database is not available (${e.message}; it needs Node 22.5 or later)`;
  }
  return db;
}

export const dbProblem = () => dbError;

/** Run fn inside a transaction (rolled back if it throws). */
export function transaction(d, fn) {
  d.exec('BEGIN');
  try {
    const r = fn();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}
