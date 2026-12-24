// The factory in the database (the master copy): production lines, work centres, equipment and site settings, in the
// app's database (server/db.mjs). On first start, when the tables are empty, they are filled from the files in
// public/factory (site.json, lines/*.json). The app reads them as the same documents as those files (GET
// /api/factory); `npm run export:factory` writes them back to the files (for git and the published page).
//
//   production_lines  one row per line: type (pulse | feeder), product, fed line, takt, MES numbering, flow setup
//   work_centers      one row per station, buffer and exit: its line, routing order, data, where its bay stands
//   equipment         one row per placed item (machines, AGVs, robots, fixtures, tools, floor markings, signs, figures):
//                     its package, line, work centre or parent, parameters, position (local to its work centre)
//   site_settings     key/value: site name, default line, displays, camera views
//
// Rows are deactivated, not deleted (active = 0, removed_at), so references to them stay valid. The shared data layer
// (server/db.mjs) gives the router, the audit log and the reference checks (the people's assignments, crews,
// stamps and requirements reference lines and work centres: those are not deactivated while they are used).
//
// API (writes refused with RTFDT_READONLY=1, each written to audit_log):
//   GET  /api/factory                      → { site, lines: { id: line document }, source: 'database' }
//   GET  /api/lines | /api/work-centers | /api/equipment[?line=<id>]   the rows (active ones; ?all=1 for every row)
//   POST /api/lines | /api/work-centers | /api/equipment               create (JSON body, see validate* below)
//   PUT  /api/lines/<id> | /api/work-centers/<id> | /api/equipment/<id> change fields
//   DELETE /api/lines/<id> | /api/work-centers/<id> | /api/equipment/<id>  deactivate
// POST /api/equipment takes { packageId, lineId?, workCenterId?, parentId?, params?, position, rotationY?, id? |
// idPrefix? }: with idPrefix the server picks the next free id (<prefix>-<n>).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  database, dbProblem, onOpen, transaction, now, toJson as j, fromJson as p, bad, checkReferences, apiMiddleware, formatDoc, writeIfChanged,
  addMigration, audit,
} from './db.mjs';

export const FACTORY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'factory');
const ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS production_lines (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  type               TEXT NOT NULL CHECK (type IN ('pulse', 'feeder')),
  description        TEXT,
  product_package_id TEXT,
  feeds_line_id      TEXT REFERENCES production_lines (id),
  takt_dwell_s       REAL,
  takt_move_s        REAL,
  tag_prefix         TEXT,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  mes                TEXT,
  flow               TEXT,
  view               TEXT,
  board              TEXT,
  comment            TEXT,
  active             INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  removed_at         TEXT
);
CREATE TABLE IF NOT EXISTS work_centers (
  id             TEXT PRIMARY KEY,
  line_id        TEXT NOT NULL REFERENCES production_lines (id),
  kind           TEXT NOT NULL CHECK (kind IN ('station', 'buffer', 'exit')),
  seq            INTEGER,
  name           TEXT,
  description    TEXT,
  operators      INTEGER,
  takt_time      TEXT,
  tooling        TEXT,
  tasks          TEXT,
  sample         INTEGER,
  pos_x          REAL NOT NULL DEFAULT 0,
  pos_y          REAL NOT NULL DEFAULT 0,
  pos_z          REAL NOT NULL DEFAULT 0,
  rotation_y     REAL,
  bay_package_id TEXT NOT NULL DEFAULT 'sf.bay-floor',
  bay_params     TEXT,
  layout_order   INTEGER NOT NULL,
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  removed_at     TEXT
);
CREATE TABLE IF NOT EXISTS equipment (
  id             TEXT PRIMARY KEY,
  package_id     TEXT NOT NULL,
  line_id        TEXT REFERENCES production_lines (id),
  work_center_id TEXT REFERENCES work_centers (id),
  parent_id      TEXT REFERENCES equipment (id),
  params         TEXT,
  pos_x          REAL NOT NULL DEFAULT 0,
  pos_y          REAL NOT NULL DEFAULT 0,
  pos_z          REAL NOT NULL DEFAULT 0,
  rotation_y     REAL,
  category       TEXT NOT NULL,
  carrier_seq    INTEGER,
  asset_number   TEXT,
  layout_order   INTEGER NOT NULL,
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  removed_at     TEXT
);
CREATE INDEX IF NOT EXISTS equipment_line ON equipment (line_id, active);
CREATE INDEX IF NOT EXISTS work_centers_line ON work_centers (line_id, active);
CREATE TABLE IF NOT EXISTS site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`;

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(FACTORY_DIR, rel), 'utf8'));

// the package's catalog category → the equipment category
function categoryOf(packageId) {
  let m = null;
  try { m = readJson(`packages/${packageId}.json`); } catch { return null; }
  return { Structure: 'structure', Transport: 'transport', People: 'figure' }[m.category] ?? 'equipment';
}

// ---------------------------------------------------------------------------------------------------------------
// Seeding from the files (first start)

// Inserts the site's equipment and lines from their files (first start, and data migrations that add a line)
function inserter(d, t) {
  let order = nextOrder(d);
  const eq = d.prepare(`INSERT INTO equipment (id, package_id, line_id, work_center_id, parent_id, params, pos_x, pos_y, pos_z,
    rotation_y, category, carrier_seq, layout_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const addEq = (a, lineId, wcIds, carriers) => {
    const inWc = a.parent && wcIds.has(a.parent);
    const [x, y, z] = a.position ?? [0, 0, 0];
    eq.run(a.id, a.packageId, lineId, inWc ? a.parent : null, inWc ? null : a.parent ?? null, j(a.params), x, y, z,
      a.rotationY ?? null, categoryOf(a.packageId) ?? 'equipment', carriers.has(a.id) ? carriers.get(a.id) : null, order++, t, t);
  };
  // a line file: the line (its feeder link set apart, once every line exists), its work centres and equipment
  const addLine = (doc, sortOrder) => {
    d.prepare(`INSERT INTO production_lines (id, name, type, description, product_package_id, feeds_line_id, takt_dwell_s,
      takt_move_s, tag_prefix, sort_order, mes, flow, view, board, comment, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      doc.id, doc.name, doc.type, doc.description ?? null, doc.product ?? null, null, doc.pulse?.dwell ?? null, doc.pulse?.move ?? null,
      doc.tagPrefix ?? null, sortOrder, j(doc.mes), j(flowOf(doc)), j(doc.view), j(doc.board), doc._comment ?? null, t, t);
    const kinds = new Map([...doc.workCenters.map((id, k) => [id, ['station', k + 1]])]);
    if (doc.buffer) kinds.set(doc.buffer, ['buffer', null]);
    if (doc.exit) kinds.set(doc.exit, ['exit', null]);
    const wc = d.prepare(`INSERT INTO work_centers (id, line_id, kind, seq, name, description, operators, takt_time, tooling, tasks,
      sample, pos_x, pos_y, pos_z, rotation_y, bay_package_id, bay_params, layout_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const carriers = new Map((doc.carriers ?? []).map((id, k) => [id, k + 1]));
    for (const a of doc.assets) {
      if (kinds.has(a.id)) {
        const [kind, seq] = kinds.get(a.id);
        const data = doc.workCenterData?.[a.id];
        const [x, y, z] = a.position ?? [0, 0, 0];
        wc.run(a.id, doc.id, kind, seq, data?.name ?? null, data?.description ?? null, data?.operators ?? null, data?.taktTime ?? null,
          data?.tooling ?? null, j(data?.tasks), data ? (data.sample ? 1 : 0) : null, x, y, z, a.rotationY ?? null, a.packageId, j(a.params), order++, t, t);
      } else {
        addEq(a, doc.id, new Set(kinds.keys()), carriers);
      }
    }
  };
  const linkFeeders = (docs) => {
    for (const doc of docs) if (doc.feeds) d.prepare('UPDATE production_lines SET feeds_line_id = ? WHERE id = ?').run(doc.feeds, doc.id);
  };
  return { addEq, addLine, linkFeeders };
}

const SITE_SETTINGS = ['name', '_comment', 'floorY', 'defaultLine', 'displays', 'views'];

function seed(d) {
  const has = d.prepare('SELECT COUNT(*) AS n FROM production_lines').get().n > 0;
  if (has || !fs.existsSync(path.join(FACTORY_DIR, 'site.json'))) return;
  const site = readJson('site.json');
  const t = now();
  transaction(d, () => {
    const setting = d.prepare('INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)');
    for (const k of SITE_SETTINGS) if (k in site) setting.run(k, JSON.stringify(site[k]), t);
    const { addEq, addLine, linkFeeders } = inserter(d, t);
    for (const a of site.assets) addEq(a, null, new Set(), new Map());
    const docs = site.lines.map((l) => readJson(l.file));
    docs.forEach((doc, i) => addLine(doc, i));
    linkFeeders(docs);
  });
}

// the line-specific setup kept as JSON: everything of a line file that has no column
function flowOf(doc) {
  const columns = new Set(['format', 'id', 'name', 'type', 'description', 'product', 'feeds', 'pulse', 'workCenters', 'buffer', 'exit',
    'carriers', 'mes', 'tagPrefix', 'board', 'view', '_comment', 'workCenterData', 'assets']);
  return Object.fromEntries(Object.entries(doc).filter(([k]) => !columns.has(k)));
}

onOpen((d) => { d.exec(SCHEMA); seed(d); });

// ---------------------------------------------------------------------------------------------------------------
// The documents the app reads (the same shape as the files)

function entryOf(row, wcIds) {
  const e = { id: row.id, packageId: row.package_id ?? row.bay_package_id };
  const params = p(row.params ?? row.bay_params);
  if (params !== undefined) e.params = params;
  e.position = [row.pos_x, row.pos_y, row.pos_z];
  if (row.rotation_y !== null && row.rotation_y !== undefined) e.rotationY = row.rotation_y;
  const parent = row.parent_id ?? row.work_center_id;
  if (parent && (!wcIds || wcIds.has(parent) || row.parent_id)) e.parent = parent;
  return e;
}

function wcData(w) {
  return { name: w.name, sample: Boolean(w.sample), description: w.description, operators: w.operators, taktTime: w.takt_time, tooling: w.tooling, tasks: p(w.tasks) };
}

/** A line as a line document (lines/<id>.json). */
export function lineDoc(d, l) {
  const wcs = d.prepare('SELECT * FROM work_centers WHERE line_id = ? AND active = 1').all(l.id);
  const eqs = d.prepare('SELECT * FROM equipment WHERE line_id = ? AND active = 1').all(l.id);
  const stations = wcs.filter((w) => w.kind === 'station').sort((a, b) => a.seq - b.seq);
  const wcIds = new Set(wcs.map((w) => w.id));
  const assets = [...wcs.map((w) => ({ o: w.layout_order, e: entryOf({ ...w, package_id: null, params: null, parent_id: null, work_center_id: null }) })),
    ...eqs.map((e) => ({ o: e.layout_order, e: entryOf(e, wcIds) }))].sort((a, b) => a.o - b.o).map((x) => x.e);
  const flow = p(l.flow) ?? {};
  const doc = { format: 1, id: l.id, name: l.name, type: l.type, description: l.description ?? undefined };
  if (l.type === 'pulse') {
    Object.assign(doc, {
      product: l.product_package_id, pulse: { dwell: l.takt_dwell_s, move: l.takt_move_s },
      workCenters: stations.map((w) => w.id),
      buffer: wcs.find((w) => w.kind === 'buffer')?.id, exit: wcs.find((w) => w.kind === 'exit')?.id,
      carriers: eqs.filter((e) => e.carrier_seq !== null).sort((a, b) => a.carrier_seq - b.carrier_seq).map((e) => e.id),
      ...flow, mes: p(l.mes), tagPrefix: l.tag_prefix ?? undefined, board: p(l.board),
    });
  } else {
    Object.assign(doc, { feeds: l.feeds_line_id, workCenters: stations.map((w) => w.id), ...flow });
  }
  Object.assign(doc, {
    view: p(l.view), _comment: l.comment ?? undefined,
    workCenterData: Object.fromEntries(stations.filter((w) => w.name !== null).map((w) => [w.id, wcData(w)])),
    assets,
  });
  return JSON.parse(JSON.stringify(doc)); // drops undefined fields
}

/** The site as site.json, and every active line as its document. */
export function factoryDocs(d) {
  const settings = Object.fromEntries(d.prepare('SELECT key, value FROM site_settings').all().map((r) => [r.key, JSON.parse(r.value)]));
  const lines = d.prepare('SELECT * FROM production_lines WHERE active = 1 ORDER BY sort_order, id').all();
  const siteEq = d.prepare('SELECT * FROM equipment WHERE line_id IS NULL AND active = 1 ORDER BY layout_order').all();
  const site = {
    format: 1, name: settings.name, _comment: settings._comment, floorY: settings.floorY, defaultLine: settings.defaultLine,
    lines: lines.map((l) => ({ id: l.id, name: l.name, type: l.type, file: `lines/${l.id}.json` })),
    displays: settings.displays, views: settings.views,
    assets: siteEq.map((e) => entryOf(e)),
  };
  return { site: JSON.parse(JSON.stringify(site)), lines: Object.fromEntries(lines.map((l) => [l.id, lineDoc(d, l)])) };
}

/** Open the database (seeding it from the files on first use) and return the documents; for scripts. */
export async function loadFactory() {
  const d = await database();
  if (!d) throw new Error(dbProblem());
  return factoryDocs(d);
}

// ---------------------------------------------------------------------------------------------------------------
// Rows for the API

const rowOut = {
  line: (l) => ({ id: l.id, name: l.name, type: l.type, description: l.description, productPackageId: l.product_package_id, feedsLineId: l.feeds_line_id,
    taktDwellS: l.takt_dwell_s, taktMoveS: l.takt_move_s, tagPrefix: l.tag_prefix, sortOrder: l.sort_order, mes: p(l.mes), flow: p(l.flow),
    view: p(l.view), board: p(l.board), comment: l.comment, active: Boolean(l.active), createdAt: l.created_at, updatedAt: l.updated_at, removedAt: l.removed_at }),
  wc: (w) => ({ id: w.id, lineId: w.line_id, kind: w.kind, seq: w.seq, name: w.name, description: w.description, operators: w.operators,
    taktTime: w.takt_time, tooling: w.tooling, tasks: p(w.tasks), sample: w.sample === null ? null : Boolean(w.sample),
    position: [w.pos_x, w.pos_y, w.pos_z], rotationY: w.rotation_y, bayPackageId: w.bay_package_id, bayParams: p(w.bay_params),
    active: Boolean(w.active), createdAt: w.created_at, updatedAt: w.updated_at, removedAt: w.removed_at }),
  eq: (e) => ({ id: e.id, packageId: e.package_id, lineId: e.line_id, workCenterId: e.work_center_id, parentId: e.parent_id, params: p(e.params),
    position: [e.pos_x, e.pos_y, e.pos_z], rotationY: e.rotation_y, category: e.category, carrierSeq: e.carrier_seq, assetNumber: e.asset_number,
    active: Boolean(e.active), createdAt: e.created_at, updatedAt: e.updated_at, removedAt: e.removed_at }),
};


const isPos = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const idTaken = (d, id) => Boolean(d.prepare('SELECT 1 FROM equipment WHERE id = ? UNION SELECT 1 FROM work_centers WHERE id = ?').get(id, id));
const nextOrder = (d) => (d.prepare('SELECT MAX(o) AS m FROM (SELECT MAX(layout_order) AS o FROM equipment UNION SELECT MAX(layout_order) FROM work_centers)').get().m ?? -1) + 1;
const getLine = (d, id) => d.prepare('SELECT * FROM production_lines WHERE id = ?').get(id);
const getWc = (d, id) => d.prepare('SELECT * FROM work_centers WHERE id = ?').get(id);
const getEq = (d, id) => d.prepare('SELECT * FROM equipment WHERE id = ?').get(id);

/** What the line's flow setup and carriers refer to: equipment that cannot be removed while the line uses it. */
function referencedBy(d, eqId) {
  const e = getEq(d, eqId);
  if (e?.carrier_seq !== null && e?.carrier_seq !== undefined) return `it is carrier ${e.carrier_seq} of line ${e.line_id}`;
  if (d.prepare('SELECT 1 FROM equipment WHERE parent_id = ? AND active = 1').get(eqId)) return 'other equipment is placed on it';
  for (const l of d.prepare('SELECT id, flow FROM production_lines WHERE active = 1').all()) {
    if (l.flow && JSON.stringify(JSON.parse(l.flow)).includes(`"${eqId}"`)) return `line ${l.id} uses it (its flow setup)`;
  }
  return null;
}

function createEquipment(d, b) {
  if (!b.packageId || !fs.existsSync(path.join(FACTORY_DIR, 'packages', `${b.packageId}.json`))) bad(`no package ${b.packageId} in the catalog`);
  if (!isPos(b.position)) bad('position must be [x, y, z]');
  if (b.params !== undefined && (typeof b.params !== 'object' || Array.isArray(b.params))) bad('params must be an object');
  let lineId = b.lineId ?? null;
  let wcId = b.workCenterId ?? null;
  const parentId = b.parentId ?? null;
  if (parentId) {
    const par = getEq(d, parentId);
    if (!par?.active) bad(`no equipment ${parentId}`);
    lineId ??= par.line_id;
    wcId ??= par.work_center_id;
  }
  if (wcId) {
    const w = getWc(d, wcId);
    if (!w?.active) bad(`no work centre ${wcId}`);
    if (lineId && lineId !== w.line_id) bad(`work centre ${wcId} is on line ${w.line_id}, not ${lineId}`);
    lineId = w.line_id;
  }
  if (lineId && !getLine(d, lineId)?.active) bad(`no line ${lineId}`);
  let id = b.id;
  if (!id && b.idPrefix) {
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(b.idPrefix)) bad('bad idPrefix');
    let n = 1;
    while (idTaken(d, `${b.idPrefix}-${n}`)) n++;
    id = `${b.idPrefix}-${n}`;
  }
  if (!id || !ID.test(id)) bad('an id (or idPrefix) is needed: letters, digits and . _ / -');
  if (idTaken(d, id)) bad(`${id} is already used`, 409);
  const t = now();
  d.prepare(`INSERT INTO equipment (id, package_id, line_id, work_center_id, parent_id, params, pos_x, pos_y, pos_z, rotation_y, category,
    asset_number, layout_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, b.packageId, lineId, wcId, parentId, j(b.params), ...b.position, b.rotationY ?? null, categoryOf(b.packageId) ?? 'equipment',
    b.assetNumber ?? null, nextOrder(d), t, t);
  return rowOut.eq(getEq(d, id));
}

function updateEquipment(d, id, b) {
  const e = getEq(d, id);
  if (!e?.active) bad(`no equipment ${id}`, 404);
  if (b.position !== undefined && !isPos(b.position)) bad('position must be [x, y, z]');
  if (b.params !== undefined && (typeof b.params !== 'object' || Array.isArray(b.params))) bad('params must be an object');
  const pos = b.position ?? [e.pos_x, e.pos_y, e.pos_z];
  d.prepare('UPDATE equipment SET params = ?, pos_x = ?, pos_y = ?, pos_z = ?, rotation_y = ?, asset_number = ?, updated_at = ? WHERE id = ?').run(
    b.params !== undefined ? j(b.params) : e.params, ...pos, b.rotationY !== undefined ? b.rotationY : e.rotation_y,
    b.assetNumber !== undefined ? b.assetNumber : e.asset_number, now(), id);
  return rowOut.eq(getEq(d, id));
}

function removeEquipment(d, id) {
  const e = getEq(d, id);
  if (!e?.active) bad(`no equipment ${id}`, 404);
  const why = referencedBy(d, id);
  if (why) bad(`${id} cannot be removed: ${why}`, 409);
  const t = now();
  d.prepare('UPDATE equipment SET active = 0, removed_at = ?, updated_at = ? WHERE id = ?').run(t, t, id);
  return rowOut.eq(getEq(d, id));
}

const WC_FIELDS = { name: 'name', description: 'description', operators: 'operators', taktTime: 'takt_time', tooling: 'tooling', rotationY: 'rotation_y' };

function createWorkCenter(d, b) {
  if (!b.id || !ID.test(b.id)) bad('an id is needed: letters, digits and . _ / -');
  if (idTaken(d, b.id)) bad(`${b.id} is already used`, 409);
  const l = getLine(d, b.lineId);
  if (!l?.active) bad(`no line ${b.lineId}`);
  const kind = b.kind ?? 'station';
  if (!['station', 'buffer', 'exit'].includes(kind)) bad('kind is station, buffer or exit');
  if (kind !== 'station' && d.prepare('SELECT 1 FROM work_centers WHERE line_id = ? AND kind = ? AND active = 1').get(l.id, kind)) bad(`line ${l.id} already has a ${kind}`, 409);
  if (!isPos(b.position)) bad('position must be [x, y, z]');
  // a new station goes at the end of the routing unless seq says where; the stations after it move one on
  const count = d.prepare("SELECT COUNT(*) AS n FROM work_centers WHERE line_id = ? AND kind = 'station' AND active = 1").get(l.id).n;
  const seq = kind === 'station' ? Math.min(Math.max(1, Number(b.seq) || count + 1), count + 1) : null;
  const t = now();
  transaction(d, () => {
    if (seq) d.prepare("UPDATE work_centers SET seq = seq + 1 WHERE line_id = ? AND kind = 'station' AND active = 1 AND seq >= ?").run(l.id, seq);
    d.prepare(`INSERT INTO work_centers (id, line_id, kind, seq, name, description, operators, takt_time, tooling, tasks, sample, pos_x, pos_y,
      pos_z, rotation_y, bay_params, layout_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      b.id, l.id, kind, seq, b.name ?? null, b.description ?? null, b.operators ?? null, b.taktTime ?? null, b.tooling ?? null, j(b.tasks),
      b.name ? (b.sample === false ? 0 : 1) : null, ...b.position, b.rotationY ?? null, j(b.bayParams ?? { label: String(seq ?? kind.toUpperCase()) }),
      nextOrder(d), t, t);
  });
  return rowOut.wc(getWc(d, b.id));
}

function updateWorkCenter(d, id, b) {
  const w = getWc(d, id);
  if (!w?.active) bad(`no work centre ${id}`, 404);
  if (b.position !== undefined && !isPos(b.position)) bad('position must be [x, y, z]');
  const sets = [];
  const vals = [];
  for (const [k, col] of Object.entries(WC_FIELDS)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  if (b.tasks !== undefined) { sets.push('tasks = ?'); vals.push(j(b.tasks)); }
  if (b.sample !== undefined) { sets.push('sample = ?'); vals.push(b.sample ? 1 : 0); }
  if (b.bayParams !== undefined) { sets.push('bay_params = ?'); vals.push(j(b.bayParams)); }
  if (b.position) { sets.push('pos_x = ?', 'pos_y = ?', 'pos_z = ?'); vals.push(...b.position); }
  if (!sets.length) bad('nothing to change');
  d.prepare(`UPDATE work_centers SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, now(), id);
  return rowOut.wc(getWc(d, id));
}

function removeWorkCenter(d, id) {
  const w = getWc(d, id);
  if (!w?.active) bad(`no work centre ${id}`, 404);
  const l = getLine(d, w.line_id);
  if (l.active && w.kind !== 'station') bad(`${id} is the ${w.kind} of line ${l.id}`, 409);
  if (l.active && l.type === 'pulse') bad(`${id} is operation ${w.seq} of the routing of line ${l.id}: change the routing first`, 409);
  if (d.prepare('SELECT 1 FROM equipment WHERE work_center_id = ? AND active = 1').get(id)) bad(`${id} still has equipment: remove it first`, 409);
  if (l.flow && l.flow.includes(`"${id}"`)) bad(`line ${l.id} uses ${id} (its flow setup)`, 409);
  const t = now();
  transaction(d, () => {
    d.prepare('UPDATE work_centers SET active = 0, seq = NULL, removed_at = ?, updated_at = ? WHERE id = ?').run(t, t, id);
    if (w.seq) d.prepare("UPDATE work_centers SET seq = seq - 1 WHERE line_id = ? AND kind = 'station' AND active = 1 AND seq > ?").run(l.id, w.seq);
  });
  return rowOut.wc(getWc(d, id));
}

const LINE_FIELDS = { name: 'name', description: 'description', taktDwellS: 'takt_dwell_s', taktMoveS: 'takt_move_s', tagPrefix: 'tag_prefix', sortOrder: 'sort_order', comment: 'comment' };
const LINE_JSON = { mes: 'mes', flow: 'flow', view: 'view', board: 'board' };

function createLine(d, b) {
  if (!b.id || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(b.id)) bad('a line id is needed: lower-case letters, digits and -');
  if (getLine(d, b.id)) bad(`line ${b.id} already exists`, 409);
  if (!b.name) bad('a line needs a name');
  if (!['pulse', 'feeder'].includes(b.type)) bad('type is pulse or feeder');
  if (b.type === 'pulse' && (!b.productPackageId || !fs.existsSync(path.join(FACTORY_DIR, 'packages', `${b.productPackageId}.json`)))) bad('a pulse line needs a product package');
  if (b.type === 'feeder' && getLine(d, b.feedsLineId)?.type !== 'pulse') bad('a feeder line needs the pulse line it feeds (feedsLineId)');
  if (b.type === 'pulse' && !b.mes) bad('a pulse line needs its MES numbering (mes)');
  const t = now();
  const max = d.prepare('SELECT MAX(sort_order) AS m FROM production_lines').get().m ?? -1;
  d.prepare(`INSERT INTO production_lines (id, name, type, description, product_package_id, feeds_line_id, takt_dwell_s, takt_move_s, tag_prefix,
    sort_order, mes, flow, view, board, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    b.id, b.name, b.type, b.description ?? null, b.productPackageId ?? null, b.feedsLineId ?? null, b.taktDwellS ?? (b.type === 'pulse' ? 14 : null),
    b.taktMoveS ?? (b.type === 'pulse' ? 4 : null), b.tagPrefix ?? null, b.sortOrder ?? max + 1, j(b.mes), j(b.flow ?? {}), j(b.view), j(b.board), b.comment ?? null, t, t);
  return rowOut.line(getLine(d, b.id));
}

function updateLine(d, id, b) {
  const l = getLine(d, id);
  if (!l?.active) bad(`no line ${id}`, 404);
  const sets = [];
  const vals = [];
  for (const [k, col] of Object.entries(LINE_FIELDS)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  for (const [k, col] of Object.entries(LINE_JSON)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(j(b[k])); }
  if (!sets.length) bad('nothing to change (the type, product and fed line are fixed)');
  d.prepare(`UPDATE production_lines SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, now(), id);
  return rowOut.line(getLine(d, id));
}

function removeLine(d, id) {
  const l = getLine(d, id);
  if (!l?.active) bad(`no line ${id}`, 404);
  if (d.prepare('SELECT 1 FROM production_lines WHERE feeds_line_id = ? AND active = 1').get(id)) bad(`a feeder line still feeds ${id}`, 409);
  const def = d.prepare("SELECT value FROM site_settings WHERE key = 'defaultLine'").get();
  if (def && JSON.parse(def.value) === id) bad(`${id} is the site's default line`, 409);
  // its work centres go with it: none may still be used (assignments, requirements)
  for (const w of d.prepare('SELECT id FROM work_centers WHERE line_id = ? AND active = 1').all(id)) checkReferences(d, 'work_centers', w.id);
  const t = now();
  // the line goes with its work centres and equipment (deactivated, still there)
  transaction(d, () => {
    d.prepare('UPDATE equipment SET active = 0, removed_at = ?, updated_at = ? WHERE line_id = ? AND active = 1').run(t, t, id);
    d.prepare('UPDATE work_centers SET active = 0, removed_at = ?, updated_at = ? WHERE line_id = ? AND active = 1').run(t, t, id);
    d.prepare('UPDATE production_lines SET active = 0, removed_at = ?, updated_at = ? WHERE id = ?').run(t, t, id);
  });
  return rowOut.line(getLine(d, id));
}

/** Instances of a package that are in use (for the catalog: a package in use cannot be deleted). */
export async function packageUses(packageId) {
  const d = await database();
  if (!d) return 0;
  return d.prepare('SELECT COUNT(*) AS n FROM equipment WHERE package_id = ? AND active = 1').get(packageId).n
    + d.prepare('SELECT COUNT(*) AS n FROM work_centers WHERE bay_package_id = ? AND active = 1').get(packageId).n;
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP

const RESOURCES = {
  lines: { table: 'production_lines', out: rowOut.line, create: createLine, update: updateLine, remove: removeLine, order: 'sort_order, id' },
  'work-centers': { table: 'work_centers', out: rowOut.wc, create: createWorkCenter, update: updateWorkCenter, remove: removeWorkCenter, order: 'line_id, kind, seq, id', filters: { line: 'line_id' } },
  equipment: { table: 'equipment', out: rowOut.eq, create: createEquipment, update: updateEquipment, remove: removeEquipment, order: 'layout_order', filters: { line: 'line_id', 'work-center': 'work_center_id' } },
};

/** Connect-style middleware for /api/factory, /api/lines, /api/work-centers, /api/equipment. */
export const factoryDbMiddleware = (base = '/') => apiMiddleware(base, { docs: { factory: factoryDocs }, resources: RESOURCES });

// ---------------------------------------------------------------------------------------------------------------
// Export to the files (npm run export:factory)

export { formatDoc };

/** Write site.json and lines/<id>.json from the database into dir (default public/factory). → the files written */
export async function exportFactory(dir = FACTORY_DIR) {
  const { site, lines } = await loadFactory();
  const written = [];
  const write = (rel, doc) => { if (writeIfChanged(path.join(dir, rel), formatDoc(doc))) written.push(rel); };
  write('site.json', site);
  for (const l of site.lines) write(l.file, lines[l.id]);
  return written;
}

// ---------------------------------------------------------------------------------------------------------------
// Data migrations (run once in every database, see server/db.mjs)

// The nacelle line's milk-run AGV: once per takt it collects the AFP panel at N0 (for N1) and the finished inlet cowl,
// fan cowls and thrust reversers, and brings them to the kit check at N4. Stops are world x positions on its lane.
const MILK_RUN_AGV = 'nacelle-milkrun-agv';
const MILK_RUN = {
  carrier: MILK_RUN_AGV,
  laneZ: -17.4,
  offset: [-1.3, 0, 0],
  stops: [
    { workCenter: 'nacelle-0', x: -12, dwell: 1.0, loads: ['inlet-fs-panel'] },
    { workCenter: 'nacelle-1', x: -6, dwell: 1.4, unloads: ['inlet-fs-panel'], loads: ['inlet-cowl'] },
    { workCenter: 'nacelle-2', x: 0, dwell: 1.4, loads: ['fan-cowl-lh', 'fan-cowl-rh'] },
    { workCenter: 'nacelle-3', x: 6, dwell: 1.4, loads: ['thrust-reverser-lh', 'thrust-reverser-rh'] },
    { workCenter: 'nacelle-4', x: 8.6, dwell: 1.6, unloads: ['inlet-cowl', 'fan-cowl-lh', 'fan-cowl-rh', 'thrust-reverser-lh', 'thrust-reverser-rh'], kitHandover: true },
  ],
};
addMigration('2026-12-07-nacelle-milk-run', (d) => {
  const line = getLine(d, 'leap1a-nacelle');
  if (!line?.active) return 'skipped: no active line leap1a-nacelle';
  const flow = p(line.flow) ?? {};
  if (flow.milkRun && getEq(d, flow.milkRun.carrier)?.active) return 'already in the data';
  const notes = [];
  if (!getEq(d, MILK_RUN_AGV)) {
    const row = createEquipment(d, { id: MILK_RUN_AGV, packageId: 'sf.agv', lineId: line.id, params: { variant: 'kit', length: 3.2 }, position: [MILK_RUN.stops[0].x, -1.3, MILK_RUN.laneZ] });
    audit(d, { actor: 'migration', table: 'equipment', rowId: row.id, action: 'create', after: row });
    notes.push(`added ${MILK_RUN_AGV}`);
  }
  const before = rowOut.line(line);
  const after = updateLine(d, line.id, { flow: { ...flow, milkRun: MILK_RUN } });
  audit(d, { actor: 'migration', table: 'production_lines', rowId: line.id, action: 'update', before, after });
  notes.push('added milkRun to the flow setup');
  return notes.join('; ');
});

// The plan clock (operations data, server/operationsDb.mjs) makes one LEAP-1A takt 2 h of plan time (LEAP-1B: 20 s of
// line time, 2 h 13 min). The work centres' takt text said "1 shift": bring it in line where it still says so.
const PLAN_TAKT = { 'leap1a-engine': '2 h (sample value, plan clock)', 'leap1a-nacelle': '2 h, the takt of the LEAP-1A line (sample value, plan clock)', 'leap1b-engine': '2 h 13 min (sample value, plan clock)' };
addMigration('2026-12-12-plan-clock-takt', (d) => {
  const rows = d.prepare("SELECT id, line_id, takt_time FROM work_centers WHERE active = 1 AND takt_time = '1 shift (sample value)'").all();
  const at = now();
  for (const r of rows) {
    if (!PLAN_TAKT[r.line_id]) continue;
    d.prepare('UPDATE work_centers SET takt_time = ?, updated_at = ? WHERE id = ?').run(PLAN_TAKT[r.line_id], at, r.id);
    audit(d, { actor: 'migration', table: 'work_centers', rowId: r.id, action: 'update', before: { taktTime: r.takt_time }, after: { taktTime: PLAN_TAKT[r.line_id] } });
  }
  return `takt text updated on ${rows.length} work centres`;
});

// The e-bike factory (sample data) replaces the LEAP lines: the LEAP-1A engine, LEAP-1A nacelle and LEAP-1B engine lines
// are deactivated with their work centres and equipment, the e-bike assembly and battery lines are added from their
// files, and the site settings and site equipment follow site.json. The people and operations that referred to the
// LEAP lines follow in their own migrations (server/peopleDb.mjs, server/operationsDb.mjs), run just after this one.
const LEAP_LINES = ['leap1a-nacelle', 'leap1a-engine', 'leap1b-engine'];
addMigration('2026-12-23-ebike-factory', (d) => {
  if (getLine(d, 'ebike-assembly')) return 'already in the data';
  if (!fs.existsSync(path.join(FACTORY_DIR, 'site.json'))) return 'skipped: no site.json';
  const site = readJson('site.json');
  const t = now();
  const notes = [];
  const off = (table, row) => {
    d.prepare(`UPDATE ${table} SET active = 0, removed_at = ?, updated_at = ? WHERE id = ?`).run(t, t, row.id);
    audit(d, { actor: 'migration', table, rowId: row.id, action: 'remove', before: row, after: null });
  };
  // the old lines, their work centres and equipment (the people and operations referring to them follow next)
  let n = 0;
  for (const id of LEAP_LINES) {
    const line = getLine(d, id);
    if (!line?.active) continue;
    for (const e of d.prepare('SELECT * FROM equipment WHERE line_id = ? AND active = 1').all(id)) { off('equipment', e); n++; }
    for (const w of d.prepare('SELECT * FROM work_centers WHERE line_id = ? AND active = 1').all(id)) { off('work_centers', w); n++; }
    off('production_lines', line);
    notes.push(`${id} off`);
  }
  if (n) notes.push(`${n} LEAP work centres and equipment off`);
  // the new lines from their files
  const { addEq, addLine, linkFeeders } = inserter(d, t);
  const max = d.prepare('SELECT MAX(sort_order) AS m FROM production_lines').get().m ?? -1;
  const docs = site.lines.map((l) => readJson(l.file)).filter((doc) => !getLine(d, doc.id));
  docs.forEach((doc, i) => {
    addLine(doc, max + 1 + i);
    audit(d, { actor: 'migration', table: 'production_lines', rowId: doc.id, action: 'create', after: rowOut.line(getLine(d, doc.id)) });
  });
  linkFeeders(docs);
  if (docs.length) notes.push(`added ${docs.map((x) => x.id).join(', ')}`);
  // site settings
  for (const k of SITE_SETTINGS) {
    if (!(k in site)) continue;
    const before = d.prepare('SELECT value FROM site_settings WHERE key = ?').get(k);
    const value = JSON.stringify(site[k]);
    if (before?.value === value) continue;
    d.prepare('INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, value, t);
    audit(d, { actor: 'migration', table: 'site_settings', rowId: k, action: before ? 'update' : 'create', before: before ? JSON.parse(before.value) : null, after: site[k] });
  }
  // site equipment (no line): as site.json has it
  const keep = new Set(site.assets.map((a) => a.id));
  for (const a of site.assets) {
    const row = getEq(d, a.id);
    if (!row) { addEq(a, null, new Set(), new Map()); audit(d, { actor: 'migration', table: 'equipment', rowId: a.id, action: 'create', after: a }); continue; }
    const [x, y, z] = a.position ?? [0, 0, 0];
    d.prepare(`UPDATE equipment SET package_id = ?, params = ?, pos_x = ?, pos_y = ?, pos_z = ?, rotation_y = ?, parent_id = ?, active = 1,
      removed_at = NULL, updated_at = ? WHERE id = ?`).run(a.packageId, j(a.params), x, y, z, a.rotationY ?? null, a.parent ?? null, t, a.id);
    audit(d, { actor: 'migration', table: 'equipment', rowId: a.id, action: 'update', before: rowOut.eq(row), after: rowOut.eq(getEq(d, a.id)) });
  }
  for (const e of d.prepare('SELECT * FROM equipment WHERE line_id IS NULL AND active = 1').all()) if (!keep.has(e.id)) off('equipment', e);
  notes.push('site settings and site equipment from site.json');
  return notes.join('; ');
});

// The showcase bike is removed: its podium and the mannequin beside it are deactivated (kept, not deleted), the site
// has no product on display, and its "Showcase bike" camera view goes.
const SHOWCASE_EQ = ['showcase-podium', 'showcase-mannequin'];
addMigration('2026-12-24-no-showcase', (d) => {
  const t = now();
  const notes = [];
  for (const id of SHOWCASE_EQ) {
    const row = getEq(d, id);
    if (!row?.active) continue;
    d.prepare('UPDATE equipment SET active = 0, removed_at = ?, updated_at = ? WHERE id = ?').run(t, t, id);
    audit(d, { actor: 'migration', table: 'equipment', rowId: id, action: 'remove', before: rowOut.eq(row), after: null });
    notes.push(`${id} off`);
  }
  const setting = (key, change) => {
    const row = d.prepare('SELECT value FROM site_settings WHERE key = ?').get(key);
    if (!row) return;
    const before = JSON.parse(row.value);
    const after = change(before);
    if (JSON.stringify(after) === row.value) return;
    d.prepare('UPDATE site_settings SET value = ?, updated_at = ? WHERE key = ?').run(JSON.stringify(after), t, key);
    audit(d, { actor: 'migration', table: 'site_settings', rowId: key, action: 'update', before, after });
    notes.push(`${key} updated`);
  };
  setting('displays', (v) => (v ?? []).filter((x) => x.id !== 'showcase-bike'));
  setting('views', (v) => Object.fromEntries(Object.entries(v ?? {}).filter(([k]) => k !== 'showcase')));
  setting('_comment', (v) => (typeof v === 'string' ? v.replace('(this file: building, showcase, the list of lines)', '(this file: building, products on display, camera views, the list of lines)') : v));
  return notes.length ? notes.join('; ') : 'already in the data';
});
