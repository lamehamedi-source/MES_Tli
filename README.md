# MES_Tli

A starter project using [three.js](https://threejs.org/) with [Vite](https://vite.dev/).

```bash
npm install     # install dependencies
npm run dev     # start dev server
npm run build   # production build into dist/
```

The app is React with [React Three Fiber](https://r3f.docs.pmnd.rs/) (`src/App.jsx`): the 3D factory renders in an
R3F canvas, and production-order data and live tags are shown on the products and equipment in the scene and in
panels. The demo scene is a simplified LEAP-style high-bypass turbofan built procedurally from three.js primitives
(`src/engine.js`), in a factory with two assembly lines (below).

### Production orders and live tags

- **Structure.** `src/factory/createFactory.js` builds the scene (the original three.js modules, unchanged in
  behaviour) into the R3F scene; `src/scene/FactoryScene.jsx` runs it every frame and samples it into zustand stores
  (`src/state/store.js`) five times a second. React components read the stores.
- **Production orders (mock MES, `src/state/mockMes.js`).** Each engine on the pulse line is one unit (serial number)
  of a production order of 4 engines; its operations 0010–0070 are the 7 stations. Order status, progress and
  operation events (arrived, completed, left for the test cell) follow the simulated line. Sample data.
- **On the products.** Each engine carries its own label wherever it is carried: serial number, order, current
  operation, progress and build state (the AGV is shown only as its current carrier). Far away the label shrinks to a
  chip (serial and operation). Click a label to select its order.
- **Nacelle parts (N1–N3).** Each nacelle station builds the parts for one engine per takt (N1 for the engine at
  station 2, N2 at station 3, N3 at station 4), as operations N010 inlet cowl, N020 fan cowls and N030 thrust
  reversers of that engine's order. Each part carries its own label (part serial, order, engine it is for, operation,
  progress), and the N1–N3 tag boards show state, parts, order, engine, work and one process value each (turntable,
  latches rigged, actuator test). The order panel shows each engine's nacelle parts.
- **Orders panel (left).** Orders with status and progress, filter and search by order or serial; the selected
  order's engines, an operations grid (done / in work per engine) and its events. Selecting an order rings its engines,
  highlights the stations holding them and flies the camera there.
- **Tag boards in the scene.** Defined in [`src/data/bindings.json`](src/data/bindings.json): which tags exist (label,
  unit, decimals), which board lists them and where each board is anchored (a station or a world position). Each row
  shows value, unit and quality (green good, amber stale, red no value) and the board shows its source (SIM or LIVE).
  Add a tag and a board there to show new data without code changes.
- **Tags.** Simulated from the scene (`src/state/tags.js`): engine N1/N2/EGT, pulse countdown and engines in work,
  each station's state, order, engine and work progress, and the AFP cell's phase, ply, course, tows feeding, lay
  speed, heater temperature, compaction and program time.
- **Factory configuration (`rtfdt.xml`).** The MQTT server, topics and data settings live in
  [`public/config/rtfdt.xml`](public/config/rtfdt.xml), loaded at start and edited in the **Factory configuration**
  dialog (Controls panel → Data in the scene):
  - *MQTT server:* connect on/off, WebSocket URL (`ws://` or `wss://`), client ID, user name, password (typed for the
    session only, never saved), topic prefix, status topic, reconnect and keep-alive times.
  - *Data:* refresh rate (how often data, panels and boards update, 1–20 per second), stale timeout, and whether tags
    without a live value show simulated values.
  - *Topics:* each `<prefix>/<path>` feeds a tag, with type (number, text, boolean), scale and offset.
  The dialog validates the settings, applies them at once (the MQTT connection restarts) and **saves them to
  `rtfdt.xml`** through the app's server: `npm run dev`, `npm run preview` and `npm run serve` (production: serves
  `dist/`, local only unless `--host 0.0.0.0`) accept `PUT /config/rtfdt.xml`, check that it is a factory
  configuration and keep the previous version as `rtfdt.xml.bak` (`RTFDT_READONLY=1` refuses writes). Where the app is
  hosted read-only, such as the published claude.ai page, the dialog keeps the configuration in the browser instead
  and says so. It can also import an XML file, show and copy the XML, and reload the file. `?mqtt=ws://…` in the URL
  still overrides the server URL. The published page cannot open connections to other servers, so it shows simulated
  data.
- **Panels (right).** Engine, views, data display, lines (pulse, AFP speed, program listing), building and component
  selection. Clicking a component in the scene opens its details at the bottom right.

It starts itself when the page loads. The control panel has:

- **Start engine / Shut down**: the starter spins the core, the combustor lights at about 18 % N2, and the fan spools up behind the core; on shutdown the flame goes out and the rotors wind down.
- **Throttle**: sets spool speeds, combustor glow and turbine heat.
- **Cutaway**: slices the nacelle and core cowl open.
- **Airflow**: particles for bypass air (blue) and core air (violet), heated after the combustor into orange exhaust (`src/flow.js`).
- **Mannequin (1.75 m)**: a wooden artist's mannequin standing beside the engine for scale (`src/mannequin.js`). The model uses the LEAP-1A's ~1.98 m fan diameter, so the two are to scale.
- **Orbit camera**: slowly circles the engine.

## Mock-up: Routing & Document Compliance Cockpit

`docs/mockups/compliance-cockpit.html` is a standalone, clickable mock-up of the screens described in the functional
specification "Production Routing & Document Compliance Cockpit" (FDS v1.1): checking routing and document revisions
in the MES against the PLM reference, by Manufacturing Item and production line. Open the file in a browser; it
needs no server and does not touch the app or its database. All data is neutral sample data, with no link to the
factory's lines: four lines (Ligne 1 to 4, in Zone A and Zone B), and numbered items, routings and documents
(`MI-001` Item 1, `RT-001` Gamme 1, `DOC-001` Document 1).

- **01 Production Overview:** filters (site, area, line, item, routing and document status, control dates), the 8
  KPIs and a grid per line with the overall status (priority Missing / Critical → Warning → Unknown → OK, N/A
  excluded, an "incomplete check" flag).
- **02 Item & Routing Details**, **03 Document Compliance** (one routing or the whole line; shared documents are
  checked in each routing and counted once), **04 Change History** (frozen results, compare two controls),
  **Alerts** (open → in progress → resolved only by a new passing check) and **Control Schedule** (frequency,
  lines, a source simulator to make 3DEXPERIENCE unavailable).
- Manual checks per site, line, item or routing run the same rules as the automatic check; each status shows the
  business rule (BR-…) that set it. Export gives a CSV (`;`, opens in Excel).
- The **Démo** buttons simulate changes in the source systems (a new release, an MES update); statuses change only
  at the next check.
- Blue and white look with a blue header bar; no vendor logo or interface copied.
- When 3DEXPERIENCE is unavailable, the check is incomplete: an element already in deviation keeps its last known,
  dated result and the others become *not verifiable*, so a known anomaly is never hidden and nothing is resolved.

**FDS document:** `docs/FDS-compliance-cockpit-fr.docx` (French) and `docs/FDS-compliance-cockpit-en.docx` (English)
hold the full functional specification (v1.2) with the screenshots of the mock-up, an acceptance-criteria
traceability appendix and the mock-up data. Word fills in the table of contents when the file is opened (accept the
field update). PDF versions, with the table of contents filled in, clickable links and bookmarks, sit next to
them: `docs/FDS-compliance-cockpit-fr.pdf` and `docs/FDS-compliance-cockpit-en.pdf`. Their screenshots, in `docs/fds/screens/`, show the mock-up screens in a Portal-style layout (blue
header bar as in the DELMIA Apriso 2021 Portal guide: DELMIA logo and "DELMIA Apriso | screen", "Find a screen..." search,
date and time, user name, info and help; tab strip with Home and the open screen; navigation menu on the left;
demo-only controls hidden); the mock-up itself is
unchanged. The mock-up's own screenshots are in `docs/mockups/screenshots/` (`node scripts/mockup-screenshots.mjs`).

## Versions and changes

See [`CHANGELOG.md`](CHANGELOG.md) for every version and its commits. Each build shows its version, commit and
build time at the bottom of the **Smart Factory** panel and writes them to `version.json` in `dist/`. To release a
version: `npm run release -- patch|minor|major`.

## Factory model: production lines, catalog and files on the server

The scene follows the Open Industry Project's model (part packages and scene instances), with the factory and what
it makes kept apart. Everything that describes the factory is stored on the server, in
[`public/factory/`](public/factory), and read by the app at start-up:

| File | What |
|---|---|
| [`site.json`](public/factory/site.json) | The site: building, showcase engine, camera views, the **list of production lines** and the default line (`defaultLine`). |
| [`lines/<id>.json`](public/factory/lines) | One **production line** each: its type (`pulse` or `feeder`), product, work centres in routing order, carriers, takt, MES numbering (`mes`: serial, ESN and order prefixes, engines per order), the data of its work centres (`workCenterData`) and its **asset instances**, one per line `{ id, packageId, params, position, rotationY, parent }`. |
| [`packages/<id>.json`](public/factory/packages) | The **package catalog**: one manifest per package (assets and products: name, category, param schema, tags, mounts, and for products part number, BOM, routing or ply book). [`index.json`](public/factory/packages/index.json) lists them; the server keeps it up to date. |
| [`models/`](public/factory/models) | The 3D files (3D XML) of imported packages. |

The sample site has three lines: **LEAP-1A engine assembly** (7-station pulse line), the **LEAP-1A nacelle line**
(a feeder line building the nacelle parts for that line's engines) and **LEAP-1B engine assembly** (a second
7-station pulse line behind them; the LEAP-1B package is the LEAP-1A geometry scaled to its smaller fan, with its own
routing, BOM and supplier nacelle).

**Choosing the line to monitor.** The **Monitoring** picker at the top lists the site's lines and **All lines**. The
app builds only the chosen line's assets and simulation (plus the building and the showcase), and the production
orders, labels and tag boards are those of that line. The choice is kept for the browser session and in the URL
(`?line=leap1b-engine`, `?line=all`). A feeder line shown on its own still works for the engines of the line it feeds:
both follow the same pulse schedule ([`src/sim/schedule.js`](src/sim/schedule.js)), computed from the fed line's file.

The code holds the geometry **builders** (the catalog in [`src/catalog/`](src/catalog) for assets, `sf.*`, and
[`src/products/`](src/products) for products, `leap.*`), registered with `definePackage` in
[`src/catalog/catalog.js`](src/catalog/catalog.js). A server manifest names its builder (`"geometry": { "kind":
"builder", "builder": "leap.leap-1a" }`): its data replaces the built-in data and its param specs are merged over the
builder's, so routing, ply book, part numbers or defaults are changed in the files, without code. A manifest can also
define a new package on an existing builder (that is how `leap.leap-1b` is made). Imported packages name their 3D file
instead (`"kind": "3dxml"`). As in OIP, a package has a typed **param schema** (unknown params are dropped and numbers
clamped), the **tags** it exposes (`dir` in/out, `stType` BOOL/INT/DINT/REAL/STRING) and its **mount points**.
Equipment never builds product geometry and products never build equipment: the line simulations
([`src/sim/pulseLine.js`](src/sim/pulseLine.js), [`src/sim/feederLine.js`](src/sim/feederLine.js)) create product
instances and put them on the assets' mount points (AGV `carry`, turntable `top`, fixture `cradle`, AFP cell `tool`);
the AFP cell generates its program from the panel product's ply book.

The **Catalog (server)** section lists every package with where it comes from (built-in, server, imported) and how
many instances use it across all lines. **Place** adds an instance of an asset (or an imported model) at a work centre
of the lines shown and saves it to that line's file (or to `site.json` for the showcase area); **Delete** removes an
imported package no instance uses (manifest and model file).

**Saving.** Where the app's server has its database (`npm run dev`, `preview` or `serve`), the site and lines are
kept there (see [Factory database](#factory-database-lines-work-centres-equipment) below) and a placed or removed item
is saved as a row. The catalog and 3D models stay files, written through
[`server/factoryRepo.mjs`](server/factoryRepo.mjs) (a `.bak` of each JSON file is kept; `RTFDT_READONLY=1` refuses
writes). Without a database (the published page, static hosting) the app reads the files, and changed files are kept
in the browser instead and read from there first.

**The browser keeps one store, for one session.** Everything the app keeps in the browser (copies of files the server
could not save, the Factory configuration when `rtfdt.xml` cannot be written, the user's preferences when there is no personalization database) is in a single
IndexedDB database, `smart-factory` ([`src/state/browserStore.js`](src/state/browserStore.js)). The server is the
source of truth: when a new browser session starts (a new tab or window), that store is cleared and the factory,
catalog and configuration are read from the server again. Reloading within a session keeps the copies. Stores of
earlier versions are removed.

To add a line: add a `lines/<id>.json` file (copy one of the sample lines; ids must be unique across the site) and
list it in `site.json`, then start with a new database (or add it through `POST /api/lines` and
`/api/work-centers`). To add equipment or a product type: add a builder in `src/catalog/assets/` or `src/products/`
and its manifest in `packages/`.

## Factory database: lines, work centres, equipment

The production lines, their work centres and the equipment are kept in the app's database (the same SQLite file as
the preferences, `data/factory.db`; [`server/factoryDb.mjs`](server/factoryDb.mjs)). The database is the master copy;
the files `site.json` and `lines/*.json` are for the first start and for export.

| Table | One row per | Main columns |
|---|---|---|
| `production_lines` | line | `id`, `name`, `type` (`pulse` / `feeder`), `product_package_id`, `feeds_line_id`, `takt_dwell_s`, `takt_move_s`, `tag_prefix`, `sort_order`; as JSON: `mes` (numbering), `flow` (line-specific setup: nacelle fit operation, AFP cell, fixtures, kit, operations), `view`, `board` |
| `work_centers` | station, buffer or exit | `id`, `line_id`, `kind` (`station` / `buffer` / `exit`), `seq` (routing order), `name`, `description`, `operators`, `takt_time`, `tooling`, `tasks` (JSON), where its bay stands (`pos_x/y/z`, `rotation_y`, `bay_package_id`, `bay_params`) |
| `equipment` | placed item: machines, AGVs, robots, fixtures, tools, floor markings, signs, figures, the building | `id`, `package_id`, `line_id` (none for site items), `work_center_id`, `parent_id`, `params` (JSON), `pos_x/y/z` (local to its work centre), `rotation_y`, `category` (`equipment` / `transport` / `structure` / `figure`, from the package), `carrier_seq` (AGVs), `asset_number` |
| `site_settings` | setting | `key`, `value` (JSON): site name, default line, displays, camera views |

Every table has `active`, `created_at`, `updated_at` and `removed_at`: rows are **deactivated, not deleted**, so ids
stay unique and references stay valid. The catalog (`packages/`) and the 3D models stay files.

- **First start:** when the tables are empty, they are filled from `public/factory/site.json` and `lines/*.json`
  (and the people from `people.json`). To start again from the files, stop the server and delete `data/factory.db`
  (this also deletes the preferences and the audit log).
- **The app** reads the site and lines from `GET /api/factory`, as the same documents as the files; it falls back to
  the files where there is no database.
- **Export:** `npm run export:factory` writes `site.json`, `lines/*.json` and `people.json` from the database, in the app's format
  (one asset instance per line), for git and for the published page, which reads the files. Seeding from the files
  and exporting back gives identical files.
- While the database is the master, the server refuses to write `site.json` and `lines/*.json` (409), and refuses
  to delete a package that is still in use.

| API | What |
|---|---|
| `GET /api/factory` | `{ site, lines, source: "database" }`: the site and every active line as documents. |
| `GET /api/lines`, `/api/work-centers`, `/api/equipment` | The active rows (`?line=<id>` for one line, `?all=1` to include deactivated rows); `/<id>` for one row. |
| `POST /api/equipment` | Places an item: `{ packageId, lineId?, workCenterId?, parentId?, position: [x, y, z], rotationY?, params?, id? or idPrefix? }`. The package must be in the catalog, the line and work centre active, the id unused (with `idPrefix` the server picks the next free one). |
| `POST /api/work-centers`, `POST /api/lines` | Adds a work centre (`{ id, lineId, kind?, seq?, position, name?, … }`; later stations move one on) or a line (`{ id, name, type, productPackageId \| feedsLineId, mes, … }`). |
| `PUT /api/<table>/<id>` | Changes fields (position, params, names, data, takt, views…). |
| `DELETE /api/<table>/<id>` | Deactivates. Refused (409) for an AGV that is a line's carrier, equipment a line's flow uses or that holds other equipment, a buffer or exit, a station of an active pulse line's routing, a work centre with equipment, the default line, and a line that is fed by another. |

`RTFDT_READONLY=1` refuses the writes.

## People: employees, roles and qualifications (Apriso-style)

The people are in the app's database too, the source of truth ([`server/peopleDb.mjs`](server/peopleDb.mjs)), modelled
on Apriso's personnel side: an **employee** is a person on the shop floor, separate from a sign-in account (the
optional `account_id` links them); job roles are **assignments** with dates, on a line or a work centre; skills and
certifications have **levels and expiry dates**; work centres say what their operators need. All of it is sample data:
fictional people, filled on first start from [`public/factory/people.json`](public/factory/people.json) and written
back by `npm run export:factory`. The published page reads that file.

**Shifts:** the lines run **24/7** on three shifts every day: early (A, 06:00–14:00), late (B, 14:00–22:00) and
night (C, 22:00–06:00). Each line has a crew per shift; the night crews (a supervisor and deputy, two inspectors with
stamps, and six operators who each cover a few work centres, qualified for what they require) were added by the
migrations `2026-12-12-weekend-shifts` and `2026-12-12-shifts-24-7`, which bring existing databases up to date.

| Table | One row per | Main columns |
|---|---|---|
| `employees` | person | `id` (employee number), names, `badge_id` (unique), `job_title`, `department_id`, `crew_id`, `supervisor_id`, `status` (active / on-leave / left), `hire_date`, `account_id` |
| `departments`, `shifts`, `crews` | unit, shift pattern, team | a crew is on a line and a shift, with a leader |
| `job_roles` | role | operator, inspector, supervisor, line manager, manufacturing engineer, quality engineer, administrator; `scope`: work-center, line or site |
| `employee_roles` | assignment | `employee_id`, `role_id`, `line_id` (none: all lines), `work_center_id` (operators), `valid_from`, `valid_to`. Several per person. |
| `qualification_types` | skill or certification | `kind`, `validity_months`, `max_level` |
| `employee_qualifications` | qualification held | `level`, `granted_on`, `expires_on` (from the validity if not given), `granted_by`, `status` (valid / suspended / revoked) |
| `inspection_stamps` | stamp | `stamp_no`, `employee_id`, `line_id`, `issued_on`, `expires_on`, `status` |
| `work_center_requirements` | requirement | `work_center_id`, `qualification_id`, `min_level` |

**Rules the server checks:** an operator is assigned to a line (and optionally one of its work centres), the other
roles to a line or all lines, the administrator to the site; no overlapping duplicate assignment; nothing new for
someone who has left; a level within the type's levels; expiry after the grant; nobody grants their own
qualification or supervises themselves; a stamp only for an inspector of that line on the day it is issued; unique
badges, accounts and stamp numbers. A row still used elsewhere (an employee with assignments, a work centre or line
people are assigned to) is not removed.

**In the app:** the **People** section shows how many people work on the line monitored and how many have warnings;
**Employees…** opens the list (filter by line, crew, role, text, or only with warnings) and one employee's roles,
qualifications and stamps, with their state (valid, expiring within 60 days, expired, suspended). A work centre's
details list what it requires and the operators assigned to it, with ✓ or what they lack. The logic is shared by the
server and the app ([`src/people/peopleModel.js`](src/people/peopleModel.js)).

| API | What |
|---|---|
| `GET /api/people` | The whole document, the same shape as `people.json`. |
| `/api/employees`, `/api/departments`, `/api/shifts`, `/api/crews`, `/api/qualification-types`, `/api/employee-roles`, `/api/employee-qualifications`, `/api/inspection-stamps`, `/api/work-center-requirements` | `GET` (filters such as `?employee=`, `?line=`, `?work-center=`, `?crew=`; `?all=1`), `POST`, `PUT /<id>`, `DELETE /<id>` (deactivates). `/api/job-roles` is read-only. |

### Operations data (sample)

The planning and shop-floor data that line-status screens need (shift progress, stops, buffers, quality, stock,
demand, energy, safety) are tables in the same database, seeded from
[`public/factory/operations.json`](public/factory/operations.json) and exported to it
([`server/operationsDb.mjs`](server/operationsDb.mjs)). All values are illustrative.

| Table | What |
|---|---|
| `plan_settings` | The **plan clock** (`clock`: the simulation starts at Monday 06:00 of the current week, 1 s of line time = 400 s of plan time, so one LEAP-1A takt of 18 s = 2 h) and the history (`history`: 28 days, random seed). |
| `line_targets` | Units per shift and line, with dates (`validFrom`, `validTo`, no overlaps). |
| `stop_reasons` | Planned (briefing, preventive maintenance, changeover, calibration, AFP head change) and unplanned reasons, with how often (`perWeek`) and how long (`meanMinutes`) unplanned stops happen. |
| `planned_stops` | Recurring planned stops per line or work centre: days, start time, minutes. |
| `buffers` | Buffers between work centres: capacity, unit, target level. |
| `quality_checks` | Reject and rework rates and rework time per work centre. |
| `inventory_items` | Raw material, WIP and finished stock per line: per unit, on hand, minimum and maximum days of cover. |
| `demand` | Units wanted per line and day (the plan week and the next, weekends included). |
| `energy_profiles` | kW per work centre when running, waiting and stopped. |
| `incidents` | Past safety events (near-miss, first aid, lost time), as days before the plan start. |

The figures come from this data and the simulation, the same on every load
([`src/operations/opsModel.js`](src/operations/opsModel.js)): the shift at any moment, the target, the planned
stops, **unplanned breakdowns drawn from the seed** (per line and week, from the stop reasons' rates), each work
centre's state (running, planned stop, unplanned stop, off shift), its power, the quality outcome of a unit, days of
stock cover, days without an incident, and four weeks of daily history (target, output, good, rework, rejects, stop
minutes, availability, performance, quality, OEE, energy per unit). The app reads them at start
([`src/state/operations.js`](src/state/operations.js)).

**The lines run on the plan clock** ([`src/operations/planRun.js`](src/operations/planRun.js)): a line works only
during its shifts, and a stop anywhere holds it (a pulse line moves all its AGVs together; the nacelle line works in
step with the LEAP-1A line, so a stop on either holds both). The AGVs really wait, so stops cost output. The lines
work around the clock; any time without a shift would be skipped (the clock jumps to the next shift start). Everything is a pure function of the
line time, so every load shows the same week (`?t=<seconds>` in the URL starts at a given line time).

**Screens** (all sample data):

- **Status colours in 3D.** Each work centre's bay markings and the lamp and screen of its monitor show its state:
  ▶ running (green), ⏸ waiting for a stop elsewhere on the line (amber), ◆ planned stop (blue), ✕ breakdown (red),
  – off shift (grey). Its details show the state, the reason and until when.
- **Shift strip** (top of the screen): plan time, shift and time left; per line, units completed against the shift's
  target, ahead or behind the target's pace, the forecast to the shift end, and each work centre's state; days
  without an injury. Clicking a line opens the Operations window.
- **Operations window** (Smart Factory panel → Operations, or the strip):
  - **Shift:** output, pace, forecast and takt; output by hour against the target pace; each work centre's state and
    minutes of planned stop and breakdown this shift.
  - **Stops:** the shift's timeline of planned stops and breakdowns per work centre (breakdowns show once they
    happen), and a **what-if**: remove or move (±30 min) the planned stops still to come and see the forecast change.
    Tried on screen only, not saved: the line keeps its plan.
  - **Buffers:** each buffer's level against its target and capacity, its state (✓ OK, ▼ under target, ■ full: blocks
    the step before, ✕ empty: starves the next step) and its level over the last 12 hours. An incoming buffer is
    topped up every 4 hours from stores; a buffer between steps fills with what the line makes, so a stop upstream
    empties it ([`src/operations/figures.js`](src/operations/figures.js)).
  - **Performance:** OEE, availability, performance and quality by day over the last 4 weeks; output against target
    by day, the 4 weeks and this week so far (live); stop minutes by reason over 4 weeks (largest first, planned stop
    or breakdown, with the cumulative share); energy per good unit by day; the power the line draws now.
  - **Quality, stock, demand:** first-pass yield, rework and rejects over 4 weeks and the quality checks' rates; days
    of stock cover against the minimum and maximum (bullet bars); this week's cumulative demand against units made;
    the safety incidents.

- **Dashboard** (▦ Dashboard in the toolbar, or `?view=dashboard` in the URL; **3D view** goes back): every chart on
  one page, over the 3D view, which keeps running behind it.
  - **Site overview:** a card per line (units this shift against the target, ahead or behind, the forecast, OEE over
    4 weeks, the power drawn now, each work centre's state) and the daily OEE of the lines compared over 4 weeks.
    Clicking a card shows that line below.
  - **The line chosen:** OEE, output, energy and power tiles; output by hour; the shift's stops; output by day; OEE by
    day; stop time by reason; energy per unit; buffers; demand; stock cover; quality; safety.
  - The window's tabs and the dashboard share the same panels ([`src/ui/opsPanels.jsx`](src/ui/opsPanels.jsx)).
  - While the dashboard or TV mode covers the 3D view, the 3D is drawn 4 times a second only; the lines keep
    running in real time.
- **TV mode** (**TV mode** in the dashboard, or `?view=tv`): the dashboard for a screen on the shop floor. Full
  screen, large type, no scrolling (a 1920 × 1080 page scaled to the screen), and the screen is kept awake.
  - The pages turn by themselves: the site overview (line cards, OEE of the lines compared), then each line (shift
    tiles, work-centre states and buffers; output by hour; the shift's stops; stop time by reason; this week's
    demand, or OEE by day for the nacelle line, which has no demand of its own).
  - `?rotate=<seconds>`: time per page (default 20). `?tvline=<line id>`: stay on one line.
  - Keys: Space pauses, ← → change page, Esc goes back to the dashboard. The pointer hides after 3 seconds.

Charts follow the project's chart rules: one axis, a legend and end labels, a hover tooltip, and status colours always
with an icon and a label.

| API | What |
|---|---|
| `GET /api/operations` | The whole document, the same shape as `operations.json`. |
| `/api/plan-settings`, `/api/line-targets`, `/api/stop-reasons`, `/api/planned-stops`, `/api/buffers`, `/api/quality-checks`, `/api/inventory-items`, `/api/demand`, `/api/energy-profiles`, `/api/incidents` | `GET` (`?all=1`), `POST`, `PUT /<id>`, `DELETE /<id>` (deactivates). The server checks each write (for example, a planned stop's work centre must be on its line, rates add up to at most 1, a stop reason in use can't be removed). |

### One data layer

The factory, the people and the preferences share one database and one data layer
([`server/db.mjs`](server/db.mjs)): rows are deactivated, not deleted; references between tables (also between the
factory and the people) keep a row in use from being removed; every change through the API is written to
**`audit_log`** (who: the sign-on user or the user chosen under Personalization, when, the table and row, before and
after); and the seed and export files share one format. The people and operations tables are described once each
(columns, enums, dates, references, rules) and served by one shared table engine
([`server/specTables.mjs`](server/specTables.mjs)). `RTFDT_READONLY=1` refuses every write.

**Migrations** bring an existing database up to date with new data the app needs: each runs once, in a transaction,
when the server starts, and is recorded in the `migrations` table (id, when, what it did); its changes are audited
as `migration`. They skip what is already there, so a database first filled from the current files is not changed.
For example, `2026-12-07-nacelle-milk-run` adds the milk-run AGV and its stops to the nacelle line.

## User preferences (database table `personalization`)

Each user's preferences and settings are saved in the database table **personalization** on the app's server
(SQLite, built into Node 22.5+, no extra package; file `data/factory.db`, or the path in `RTFDT_DB`; see
[`server/personalization.mjs`](server/personalization.mjs)):

| Column | |
|---|---|
| `user_id` | `user:<name>` or `anon:<uuid>` |
| `pref_key` | the preference |
| `pref_value` | its value, as JSON |
| `updated_at` | when it was last saved (ISO time, UTC) |

The primary key is (`user_id`, `pref_key`): one row per user and preference. Saved preferences:

| Key | What |
|---|---|
| `line` | The line monitored. |
| `settings` | The display toggles and the throttle. |
| `labels` | The data shown in the scene. |
| `afpSpeed` | The AFP program speed. |
| `panels` | Which panels are collapsed. |
| `ordersFilter` | The production orders filter. |

They are loaded at start-up and each change is saved within a second. A `?line=` in the URL still wins over the saved
line.

**Who the user is:**
- the name a sign-on proxy sends in `X-Forwarded-User` or `X-Remote-User`, when there is one;
- otherwise the user name entered under **Personalization** in the controls (kept in a cookie);
- otherwise an anonymous id the server gives on the first visit (a cookie, kept a year).

A user with nothing saved gets the defaults. **Reset to defaults** deletes the user's rows.

**API:**

| Request | Does |
|---|---|
| `GET /api/personalization` | Returns the user and their preferences. |
| `PUT /api/personalization/<key>` | Saves a preference (JSON body). |
| `DELETE /api/personalization[/<key>]` | Deletes one preference, or all of them. |
| `PUT /api/personalization/user` | Switches user (body `{"name": …}`). |

`RTFDT_READONLY=1` refuses writes. Without the app's server (the published page) there is no database: preferences
are kept in the browser for the session.

## Importing 3D XML (CATIA / 3DEXPERIENCE / SOLIDWORKS)

**Import 3D XML** in the controls loads a `.3dxml` file into the catalog as a new package, either a **product** or a
**factory asset**, and places one instance in the showcase area or on a work centre's bay. The importer
([`src/importers/threeDxml.js`](src/importers/threeDxml.js)) reads:

- the ZIP archive and its `Manifest.xml`, the product structure (`Reference3D`, `Instance3D` with `RelativeMatrix`,
  `ReferenceRep`, `InstanceRep`), assemblies of any depth, parts used several times;
- tessellated geometry in `.3DRep` files (or inline): nested `Rep`s, faces as triangles, strips and fans, normals,
  per-rep and per-face colours (the full-detail faces; coarser `PolygonalLOD`s are skipped);
- units (mm, cm, m, inch) and Z-up → Y-up, chosen in the panel.

Each first-level part of the product structure is picked on its own, with its instance name and reference; the whole
import shows its product structure and any warnings. **Not supported:** CGR (binary) geometry, exact B-rep/NURBS, PMI
and textures. Export with tessellated ("3D XML for visualization") geometry; parts with CGR geometry are listed in the
warnings and imported without geometry.

**Imports are saved on the server.** The file goes to `public/factory/models/`, the new package's manifest to
`public/factory/packages/` (kind, units, Z up, file) and the instance to the file of the line whose work centre it was
placed at (or `site.json` for the showcase area), so the model is there again after a reload, like the built-in
equipment. **Remove** in the Import section takes the instance out of the scene and its file; the package stays in the
catalog (place it again, or delete it there once no instance uses it).

## Component data

Hover over a part to see its name and serial number; click it (or pick it in the **Component** dropdown) to open a panel with its details and a link to its inspection booklet. Press Esc or click empty space to close it.

The nacelle is split into its main panels: inlet cowl, left- and right-hand fan cowls, left- and right-hand thrust reverser halves, core cowl and exhaust plug. The spinner, fan blades, outlet guide vanes, booster, HP compressor, combustor and HP and LP turbines can be selected too.

The data lives in [`src/products/productData.json`](src/products/productData.json), keyed by component id. Each entry can have `name`, `section`, `partNumber`, `serialNumber`, `status`, `lastInspection`, `nextInspectionDue`, `notes` and `inspectionBooklet` (a URL). **The current values are sample data** (marked `DEMO-`, and links pointing to `example.com`). Replace them with your real records and booklet URLs.

## Factory building

The scene stands in a 70 m × 50 m factory hall (7 × 5 sections of 10 m) built from the
[Open Industry Project](https://github.com/Open-Industry-Project/open-industry-project)'s building modules:
steel-framed walls with windows, a roof, gable bands, loading docks where the lines meet the side walls,
personnel doors, and a concrete floor with saw-cut joints (`src/building.js`). The models and textures are in
`public/models/building/` under their MIT license (see `NOTICE.md` there), rescaled to this scene's units.

The wall nearest the camera and the roof hide themselves when the camera is outside or above the hall, so the
inside always shows. **Building walls** and **Building roof** in the panel turn them off entirely.

The camera's near and far clipping planes follow its distance, so the whole hall is drawn from any zoom (from close
up on a station to the whole site), and zooming out stops at about three times the size of the site.

## Assembly lines

Behind the showcase engine are three lines (files in `public/factory/lines/`, logic in `src/sim/`): the LEAP-1A 7-station engine pulse line, a 5-station nacelle line behind it that feeds engine station 6, and the LEAP-1B pulse line at the back. Each bay has operators, a workbench, a tool cart, a station monitor and an overhead sign. An overhead crane runs along the engine line.

### Engine line and AGVs

Each engine rides on its own AGV (automated guided vehicle). The line works in a **pulse**: during the work time at each station the next parts appear on the engine, then **all AGVs move one station forward together**. A new HP core module waits in the incoming buffer before station 1, and the finished engine leaves after station 7 toward the test cell. The AGV beacon is green while the AGV is stopped and flashes amber while it moves. For the demo, one takt is 18 s: 14 s of work and 4 s of transfer; on the plan clock that is 2 h (see Operations data).

| # | Station | Installed here |
|---|---------|----------------|
| 1 | Core receiving & kitting | HP core: HP compressor, combustor, HP turbine |
| 2 | LP turbine module | LP turbine, exhaust plug |
| 3 | Fan & booster module | Booster, outlet guide vanes |
| 4 | Fan blades & spinner | Fan blades, spinner |
| 5 | Externals dressing | Accessory gearbox, harnesses, tubes, core cowl |
| 6 | Nacelle fit check | Inlet cowl, fan cowls (opened for access), thrust reversers |
| 7 | Final inspection & dispatch | Complete engine |

**Detail and rendering cost.** The showcase engine has every compressor and turbine blade, for the cutaway. The
engines on the lines use a lighter build ([`src/engine.js`](src/engine.js), `detail: 'line'`): their compressor and
turbine stages are low-poly blades merged into one mesh per module, which still read as blade rows at the open early
stations. Compressor and turbine blades never cast shadows (they are inside the casing), and blades have 4 × 8
segments. On the LEAP-1A engine line this brings a frame from about 2.8 million triangles and 790 draw calls to
about 0.7 million and 600 (all lines: 4.3 million to 1.0 million).

### Nacelle line, milk-run AGV and kit AGV

| # | Station | Shows |
|---|---------|-------|
| N0 | AFP layup: inlet fixed-structure panel | Robot fibre placement cell playing a generated AFP program (see below) |
| N1 | Inlet cowl assembly | Inlet cowl, lip down, on a turning table |
| N2 | Fan cowl assembly | Left- and right-hand fan cowl halves on fixtures |
| N3 | Thrust reverser assembly | Reverser halves with actuators on fixtures |
| N4 | Nacelle kit check & dispatch | The kit AGV loaded with a complete nacelle |

Once per takt, the **milk-run AGV** drives along the aisle in front of the work centres (the floor arrows): it
collects the AFP panel at N0 and drops it at N1, collects the inlet cowl at N1, the fan cowls at N2 and the thrust
reversers at N3, hands them over at N4, and returns to N0. Its parts show on it as they are collected. The work
centres build for different engines (N1 for the engine at station 2, N2 for station 3, N3 for station 4), so one loop
carries parts for up to three engines; N4 holds them until each kit is complete. Its details show its location, next
stop, what it carries, and the engine each part is built for. The stops, dwell times and lane are in the line's
`milkRun` setup; the timing is compressed to fit the demo takt.

Once per takt, the **kit AGV** drives the nacelle kit from N4 along the marked route to engine station 6, hands it
over, and returns empty to N4, where it is loaded once the milk-run AGV has handed over its parts.

### Controls and data

- **Monitoring** (top) chooses the line shown. **View** flies the camera to the line, the overview (all lines), the showcase engine, or any station. Clicking a station also flies there.
- **Camera:** left drag turns, the wheel zooms, the middle button or Shift + left drag pans.
- **Camera toolbar** (next to **Monitoring**; icons only on a phone): **Orbit / Fly** mode, **Fly to** what is
  selected (also **F**, or double-click a machine; it follows a moving AGV), **Home** (the line monitored), **Top**
  (straight down onto it) and **Overview** (all lines).
- **Fly through** (like the Godot editor in Open Industry Project): hold the **right mouse button** and move the mouse
  to look around; **W A S D** fly, **Q / E** go down / up, **Shift** is 3× faster, the **wheel** changes the speed
  (1–40 m/s, from 5). **Fly** in the camera toolbar keeps it on: the left button then looks around. On touch
  screens, Fly shows a joystick, ▲ ▼ for up / down and + − for speed; dragging the view looks around. A
  hint at the bottom (top on touch screens) shows the speed and the keys while flying. Once inside the hall, the
  camera stays inside it (1 m from the walls, floor and roof); it flies through machines. When flying stops, the
  camera orbits around a point just ahead.
- **Run assembly lines** pauses or resumes the AGVs; each pulse line shown counts down to its next move.
- Click a station, an AGV, the milk-run AGV or the kit AGV, or pick it in **Component**, for details. AGV panels update live with the engine serial number, location and build state. Work-centre data is in each line's file (`workCenterData`). Engines, nacelle parts and the AFP panel are picked on their own (product data); the AGV under an engine is picked separately (asset data).
- The tag boards over the scene let the mouse, wheel and touches through to the 3D view; the serial-number labels stay clickable (they select their production order) and pass the scroll wheel on, so zooming works with the pointer over them.
- Add `?t=<seconds>` to the URL to start the lines at a given time.

**The station sequences and data are illustrative**, loosely based on public descriptions of the LEAP final assembly lines (pulse lines; the HP core comes from GE Aerospace and the fan and LP modules from Safran). They are not CFM's actual process. Replace them with your own routing.

## AFP cell (nacelle station N0)

A robot-based automated fibre placement cell lays up the inlet fixed-structure panel by playing a generated
program (`src/afpProgram.js`, `src/afpCell.js`):

- **Robot:** the Open Industry Project's six-axis industrial robot (`public/models/robot`, MIT; a generic robot, not a
  specific manufacturer's model), rigged from its link and joint data (`src/data/sixAxisRobotRig.json`) and driven by
  inverse kinematics (`src/robot.js`). It stands on a riser on a linear rail beside a positioner that turns the curved
  layup tool.
- **Cell layout, Coriolis-style:** a long linear track running the width of the bay with a cable-chain trough; a rail
  car carrying the robot on its riser and a creel cabinet (spools behind a window, reachable from the floor) that
  travel together; a flexible tow feed bundle from the creel along the arm into a compact head on a quick-change
  plate; a head docking station with a spare head; and the robot repainted white (its orange paint recoloured in
  the material, the texture's black motors and markings kept). It follows published descriptions of Coriolis robot cells,
  without any branding.
- **Program:** an 8-ply quasi-isotropic stack (+45/−45/0/90)s on the tool, 0° along its axis. Each ply is filled with
  fixed-angle courses of 8 tows × 6.35 mm (helices on the tool), each tow added and cut where it crosses the ply's
  boundary, inner plies dropping off toward the edges, courses alternating direction and plies staggered. The moves
  are timed: laying at 0.6 m/s, cut and retract, rapid move, approach, and an inspection after each ply. About
  330 courses, 2,560 tows and 4 km of tow in a 23-minute cycle.
- **Complete-ply pick and place:** after the 8 AFP plies the robot changes heads at the two-slot docking station,
  parking the AFP head and taking a ply gripper whose curved vacuum face matches the tool. It picks a complete pre-cut
  woven prepreg ply (doubler D01, about 700 × 600 mm) from the kit table, places it on the panel (the positioner turns
  its spot to the top, the gripper conforms it to the curvature and releases the vacuum), then changes back to the
  AFP head. These steps are in the program listing.
- **Coordinated motion:** the positioner turns the contact point to the top of the tool, the rail follows it along the
  tool, and the robot holds the head normal to the surface and along the fibre direction (hoop plies wind as the tool
  turns). In a run of the whole program the head stays within 0.1 mm of the path while laying.
- **In the panel:** **AFP program speed ×** sets the playback speed (×25 by default; ×1 is real time) and
  **Show AFP program** lists the program, course by course with its tow add and cut positions. The N0 station panel
  shows the live ply, course, tows feeding and program time.

The program is a simulation sample: the format is illustrative, not a specific machine's NC code, and ply thickness
is exaggerated so the plies show.

