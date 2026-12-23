// Tables described by a spec, on the shared data layer (server/db.mjs): one spec per table gives the schema's keys,
// the seed, the export, the API rows and the checks. Used by the people (peopleDb.mjs) and the operations
// (operationsDb.mjs). Rows are deactivated, not deleted; references are registered (a row in use can't be removed)
// and checked active on every write; the API router audits every change.
//
// A spec: { table, cols (document keys in order; the column is the key in snake_case), required, json (JSON columns),
//   int (integer ids numbered by the database), key (default 'id'), unique, refs (column → [target table, what a
//   reference is called]), filters (query name → column), order, readOnly }.
// Checks: enums (key → allowed values), dates (YYYY-MM-DD keys), ints (whole-number keys), numbers (number keys),
//   rules (name → function (d, entry, selfKey) that calls bad() on a problem; it may complete the entry).
import { now, toJson, fromJson, snake, bad, addReference, audit } from './db.mjs';
import { isDate } from '../src/people/peopleModel.js';
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Build the helpers for a set of table specs. */
export function specTables({ tables, enums = {}, dates = [], ints = [], numbers = [], rules = {} }) {
  const keyOf = (t) => t.key ?? 'id';
  for (const t of Object.values(tables)) {
    for (const [column, [target, label]] of Object.entries(t.refs ?? {})) addReference({ table: t.table, column, target, label });
  }

  /** A row as a document entry: the spec's keys in order, every key present (null when empty). */
  function entryOf(t, row) {
    return Object.fromEntries(t.cols.map((k) => {
      const v = row[snake(k)];
      return [k, t.json?.includes(k) ? (fromJson(v) ?? null) : (v ?? null)];
    }));
  }
  /** A row for the API: the entry, plus active and the dates. */
  const outOf = (t) => (row) => ({ ...entryOf(t, row), active: Boolean(row.active), createdAt: row.created_at, updatedAt: row.updated_at, removedAt: row.removed_at });

  function insert(d, t, entry, at = now()) {
    const cols = t.cols.filter((k) => !(t.int && k === 'id' && entry.id == null));
    d.prepare(`INSERT INTO ${t.table} (${cols.map(snake).join(', ')}, created_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, ?, ?)`)
      .run(...cols.map((k) => (t.json?.includes(k) ? toJson(entry[k]) : entry[k] ?? null)), at, at);
  }

  const rowOf = (d, table, id, key = 'id') => d.prepare(`SELECT * FROM ${table} WHERE ${key} = ?`).get(id);

  function validate(d, name, e, selfKey = null) {
    const t = tables[name];
    for (const k of t.required) if (e[k] === undefined || e[k] === null || e[k] === '') bad(`${k} is needed`);
    for (const [k, values] of Object.entries(enums[name] ?? {})) if (e[k] != null && !values.includes(e[k])) bad(`${k} is one of ${values.join(', ')}`);
    for (const k of dates) if (t.cols.includes(k) && e[k] != null && !isDate(e[k])) bad(`${k} must be a date (YYYY-MM-DD)`);
    for (const k of ints) if (t.cols.includes(k) && e[k] != null && !Number.isInteger(e[k])) bad(`${k} must be a whole number`);
    for (const k of numbers) if (t.cols.includes(k) && e[k] != null && !Number.isFinite(e[k])) bad(`${k} must be a number`);
    if (!t.int && typeof e[keyOf(t)] === 'string' && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(e[keyOf(t)])) bad(`${keyOf(t)}: letters, digits and . _ -`);
    // references: the row referred to exists and is active
    for (const [column, [target]] of Object.entries(t.refs ?? {})) {
      const k = t.cols.find((c) => snake(c) === column);
      if (e[k] == null) continue;
      const r = rowOf(d, target, e[k]);
      if (!r?.active) bad(`${k}: no ${target.replace(/_/g, ' ').replace(/s$/, '')} ${e[k]}`);
    }
    for (const k of t.unique ?? []) {
      if (e[k] == null) continue;
      const other = d.prepare(`SELECT ${snake(keyOf(t))} AS k FROM ${t.table} WHERE ${snake(k)} = ?`).get(e[k]);
      if (other && other.k !== selfKey) bad(`${k} ${e[k]} is already used (${other.k})`, 409);
    }
    rules[name]?.(d, e, selfKey);
  }

  /** The active rows of each table, in the order they were added (new rows at the end), in the file's shape. */
  function docOf(d, order, head = {}) {
    const doc = { ...head };
    for (const name of order) {
      const t = tables[name];
      doc[name] = d.prepare(`SELECT * FROM ${t.table} WHERE active = 1 ORDER BY rowid`).all().map((r) => entryOf(t, r));
    }
    return doc;
  }

  /** The API resource of one table, for apiMiddleware (server/db.mjs). */
  function resource(name) {
    const t = tables[name];
    const key = keyOf(t);
    const col = snake(key);
    const out = outOf(t);
    const pick = (body) => Object.fromEntries(t.cols.filter((k) => k in body).map((k) => [k, body[k]]));
    const r = { table: t.table, key: col, out, filters: t.filters, order: t.order ?? (t.int ? 'id' : col) };
    if (t.readOnly) return r;
    r.create = (d, body) => {
      const e = Object.fromEntries(t.cols.map((k) => [k, null]));
      Object.assign(e, pick(body));
      if (t.int) e.id = null; // the database numbers the row
      else if (rowOf(d, t.table, e[key], col)) bad(`${e[key]} already exists`, 409);
      validate(d, name, e);
      insert(d, t, e);
      const id = t.int ? d.prepare('SELECT last_insert_rowid() AS id').get().id : e[key];
      return out(rowOf(d, t.table, id, col));
    };
    r.update = (d, id, body) => {
      const row = rowOf(d, t.table, id, col);
      if (!row?.active) bad(`no ${name} ${id}`, 404);
      const before = entryOf(t, row);
      const e = { ...before, ...pick(body), [key]: before[key] }; // the key does not change
      validate(d, name, e, row[col]);
      const cols = t.cols.filter((k) => k !== key);
      d.prepare(`UPDATE ${t.table} SET ${cols.map((k) => `${snake(k)} = ?`).join(', ')}, updated_at = ? WHERE ${col} = ?`)
        .run(...cols.map((k) => (t.json?.includes(k) ? toJson(e[k]) : e[k] ?? null)), now(), row[col]);
      return out(rowOf(d, t.table, row[col], col));
    };
    r.remove = (d, id) => {
      const row = rowOf(d, t.table, id, col);
      if (!row?.active) bad(`no ${name} ${id}`, 404);
      const at = now();
      d.prepare(`UPDATE ${t.table} SET active = 0, removed_at = ?, updated_at = ? WHERE ${col} = ?`).run(at, at, row[col]);
      return out(rowOf(d, t.table, row[col], col));
    };
    return r;
  }

  /**
   * Bring the tables in line with a document (a data migration that replaces sample data): rows with a text key are
   * updated or added (and active again), those missing from the document deactivated; rows numbered by the database
   * (int) are all deactivated and the document's rows added anew. Every change is audited. deferred: keys set only
   * once every table is filled (rows that refer to each other, e.g. a crew's leader). → counts per table
   */
  function syncFromDoc(d, order, doc, { actor = 'migration', deferred = {} } = {}) {
    const at = now();
    const counts = {};
    const later = [];
    const count = (name, what) => { counts[name] ??= { added: 0, updated: 0, removed: 0 }; counts[name][what]++; };
    const off = (t, row, name) => {
      const col = snake(keyOf(t));
      d.prepare(`UPDATE ${t.table} SET active = 0, removed_at = ?, updated_at = ? WHERE ${col} = ?`).run(at, at, row[col]);
      audit(d, { actor, table: t.table, rowId: row[col], action: 'remove', before: entryOf(t, row), after: null });
      count(name, 'removed');
    };
    for (const name of order) {
      const t = tables[name];
      const key = keyOf(t);
      const col = snake(key);
      const defer = deferred[name] ?? [];
      if (t.int) for (const row of d.prepare(`SELECT * FROM ${t.table} WHERE active = 1`).all()) off(t, row, name);
      for (const e of doc[name] ?? []) {
        const entry = Object.fromEntries(t.cols.map((k) => [k, e[k] ?? null]));
        for (const k of defer) if (entry[k] != null) { later.push([name, entry[key], k, entry[k]]); entry[k] = null; }
        if (t.int) {
          entry.id = null;
          validate(d, name, entry);
          insert(d, t, entry, at);
          audit(d, { actor, table: t.table, rowId: d.prepare('SELECT last_insert_rowid() AS id').get().id, action: 'create', after: entry });
          count(name, 'added');
          continue;
        }
        const row = rowOf(d, t.table, entry[key], col);
        if (!row) {
          validate(d, name, entry);
          insert(d, t, entry, at);
          audit(d, { actor, table: t.table, rowId: entry[key], action: 'create', after: entry });
          count(name, 'added');
          continue;
        }
        const before = entryOf(t, row);
        validate(d, name, entry, row[col]);
        const same = row.active && t.cols.every((k) => JSON.stringify(before[k]) === JSON.stringify(entry[k]));
        if (same) continue;
        const cols = t.cols.filter((k) => k !== key);
        d.prepare(`UPDATE ${t.table} SET ${cols.map((k) => `${snake(k)} = ?`).join(', ')}, active = 1, removed_at = NULL, updated_at = ? WHERE ${col} = ?`)
          .run(...cols.map((k) => (t.json?.includes(k) ? toJson(entry[k]) : entry[k] ?? null)), at, row[col]);
        audit(d, { actor, table: t.table, rowId: row[col], action: 'update', before, after: entry });
        count(name, 'updated');
      }
    }
    for (const [name, id, k, v] of later) {
      const t = tables[name];
      d.prepare(`UPDATE ${t.table} SET ${snake(k)} = ? WHERE ${snake(keyOf(t))} = ?`).run(v, id);
    }
    // rows with a text key that the document no longer has (in reverse order: what refers to them goes first)
    for (const name of [...order].reverse()) {
      const t = tables[name];
      if (t.int || t.readOnly) continue;
      const keep = new Set((doc[name] ?? []).map((e) => e[keyOf(t)]));
      for (const row of d.prepare(`SELECT * FROM ${t.table} WHERE active = 1`).all()) if (!keep.has(row[snake(keyOf(t))])) off(t, row, name);
    }
    return counts;
  }

  /** The API resources of the tables in order: /api/<kebab-name>. */
  const resources = (order) => Object.fromEntries(order.map((name) => [kebab(name), resource(name)]));

  return { keyOf, entryOf, outOf, insert, rowOf, validate, docOf, resource, resources, syncFromDoc };
}
