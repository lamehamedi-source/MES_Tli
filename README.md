# MES_Tli

A starter project using [three.js](https://threejs.org/) with [Vite](https://vite.dev/).

```bash
npm install     # install dependencies
npm run dev     # start dev server
npm run build   # production build into dist/
```

The app is React with [React Three Fiber](https://r3f.docs.pmnd.rs/) (`src/App.jsx`): the 3D factory renders in an
R3F canvas, and production-order data and live tags are shown on the products and equipment in the scene and in
panels. The sample factory is **Voltaro E-Bikes (sample)**, a fictional brand: an e-bike assembly line fed by a
battery line. The bikes, battery parts and equipment are built procedurally
from three.js primitives (`src/ebike.js`, `src/batteryGeometry.js`, `src/catalog/assets/`). All designs, part
numbers and figures are sample data, not any manufacturer's.

### Production orders and live tags

- **Structure.** `src/factory/createFactory.js` builds the scene (the original three.js modules, unchanged in
  behaviour) into the R3F scene; `src/scene/FactoryScene.jsx` runs it every frame and samples it into zustand stores
  (`src/state/store.js`) five times a second. React components read the stores.
- **Production orders (mock MES, `src/state/mockMes.js`).** Each bike on the pulse line is one unit (frame serial
  number) of a production order of 20 bikes of one model; its operations 0010–0070 are the 7 stations. The City and
  Trekking models are built mixed on the line (consecutive serials alternate), so their orders alternate too. Order
  status, progress and operation events (arrived, completed, left for packing) follow the simulated line. Sample data.
- **On the products.** Each bike carries its own label wherever it is carried: frame number, order, current
  operation, progress and build state (the AGV is shown only as its current carrier). Far away the label shrinks to a
  chip (serial and operation). Click a label to select its order.
- **Battery parts (B0–B4).** Each battery work centre builds the parts for one bike per takt, a few takts ahead of it
  (B0 for the bike at station 1, B1 at station 2, and so on): B005 cell set, B010 cell module, B020 welding, B030 BMS
  board, B040 battery pack. Each part carries its own label (part serial, order, bike it is for, operation,
  progress), and the battery tag boards show state, parts, order, bike, work and one process value each (cells graded,
  cells inserted, sense leads, leak test). The order panel shows each bike's battery parts.
- **Orders panel (left).** Orders with model, status and progress, filter and search by order or serial; the selected
  order's bikes, an operations grid (done / in work per bike) and its events. Selecting an order rings its bikes,
  highlights the stations holding them and flies the camera there.
- **Tag boards in the scene.** Defined in [`src/data/bindings.json`](src/data/bindings.json): which tags exist (label,
  unit, decimals), which board lists them and where each board is anchored (a station or a world position). Each row
  shows value, unit and quality (green good, amber stale, red no value) and the board shows its source (SIM or LIVE).
  Add a tag and a board there to show new data without code changes.
- **Tags.** Simulated from the scene (`src/state/tags.js`): the pulse countdown and bikes in work, each station's state, order, bike and
  work progress, and the weld cell's phase, strip, spots welded, weld current, electrode force and program time.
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
- **Panels (right).** Views, data display, lines (pulse, weld program speed and listing), operations, people, building
  and component selection. Clicking something in the scene opens its details at the bottom right.

It starts itself when the page loads, on the line monitored (the overview for **All lines**). **Orbit camera** (View
section) slowly circles the line.

## Versions and changes

See [`CHANGELOG.md`](CHANGELOG.md) for every version and its commits. Each build shows its version at the bottom of
the **Smart Factory** panel and writes the version and build date to `version.json` in `dist/` (nothing about the
repository, branch or commit). To release a
version: `npm run release -- patch|minor|major`.

## Factory model: production lines, catalog and files on the server

The scene follows the Open Industry Project's model (part packages and scene instances), with the factory and what
it makes kept apart. Everything that describes the factory is stored on the server, in
[`public/factory/`](public/factory), and read by the app at start-up:

| File | What |
|---|---|
| [`site.json`](public/factory/site.json) | The site: building, products on display (`displays`, none in the sample), camera views, the **list of production lines** and the default line (`defaultLine`). |
| [`lines/<id>.json`](public/factory/lines) | One **production line** each: its type (`pulse` or `feeder`), product, work centres in routing order, carriers, takt, MES numbering (`mes`: serial and order prefixes, units per order, number of models built mixed), the data of its work centres (`workCenterData`) and its **asset instances**, one per line `{ id, packageId, params, position, rotationY, parent }`. |
| [`packages/<id>.json`](public/factory/packages) | The **package catalog**: one manifest per package (assets and products: name, category, param schema, tags, mounts, and for products part number, BOM and routing). [`index.json`](public/factory/packages/index.json) lists them; the server keeps it up to date. |
| [`models/`](public/factory/models) | The 3D files (3D XML) of imported packages. |

The sample site has two lines: the **e-bike assembly line** (a 7-station pulse line building the City and Trekking
models mixed; `products` in its file lists the models) and the **battery line** (a feeder line building the battery
pack for each bike of the assembly line, with a robot welding cell).

**Choosing the line to monitor.** The **Monitoring** picker at the top lists the site's lines and **All lines**. The
app builds only the chosen line's assets and simulation (plus the building), and the production
orders, labels and tag boards are those of that line. The choice is kept for the browser session and in the URL
(`?line=ebike-battery`, `?line=all`). A feeder line shown on its own still works for the bikes of the line it feeds:
both follow the same pulse schedule ([`src/sim/schedule.js`](src/sim/schedule.js)), computed from the fed line's file.

The code holds the geometry **builders** (the catalog in [`src/catalog/`](src/catalog) for assets, `sf.*`, and
[`src/products/`](src/products) for products, `ebike.*`), registered with `definePackage` in
[`src/catalog/catalog.js`](src/catalog/catalog.js). A server manifest names its builder (`"geometry": { "kind":
"builder", "builder": "ebike.trekking" }`): its data replaces the built-in data and its param specs are merged over the
builder's, so routing, part numbers or defaults are changed in the files, without code. A manifest can also
define a new package on an existing builder (a new bike model on the e-bike builder, for example). Imported packages name their 3D file
instead (`"kind": "3dxml"`). As in OIP, a package has a typed **param schema** (unknown params are dropped and numbers
clamped), the **tags** it exposes (`dir` in/out, `stType` BOOL/INT/DINT/REAL/STRING) and its **mount points**.
Equipment never builds product geometry and products never build equipment: the line simulations
([`src/sim/pulseLine.js`](src/sim/pulseLine.js), [`src/sim/feederLine.js`](src/sim/feederLine.js)) create product
instances and put them on the assets' mount points (AGV `carry`, assembly table and battery tester `top`, weld cell
`fixture`); the weld cell generates its weld program from the cell module product's weld spots.

The **Catalog (server)** section lists every package with where it comes from (built-in, server, imported) and how
many instances use it across all lines. **Place** adds an instance of an asset (or an imported model) at a work centre
of the lines shown and saves it to that line's file (or to `site.json` for the site area in front of the lines); **Delete** removes an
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
| `production_lines` | line | `id`, `name`, `type` (`pulse` / `feeder`), `product_package_id`, `feeds_line_id`, `takt_dwell_s`, `takt_move_s`, `tag_prefix`, `sort_order`; as JSON: `mes` (numbering), `flow` (line-specific setup: models built mixed, robot cell, fixtures, kit, milk run, operations), `view`, `board` |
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
night (C, 22:00–06:00). Each line has a crew per shift (assembly crews A–C, battery crews A–C) with supervisors (and
team leaders on the assembly line), inspectors with stamps, and operators assigned to work centres and qualified for
what those work centres require: bike assembly, torque tightening, harness routing, wheel building, brake setup,
electrical safety, battery handling, cell grading, weld cell operation, BMS wiring, leak testing, end-of-line testing,
kit handling and final inspection.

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
| `plan_settings` | The **plan clock** (`clock`: the simulation starts at Monday 06:10 of the current week, just after the early shift's briefing; 1 s of line time = 20 s of plan time, so one assembly takt of 18 s = 6 min, about 80 bikes in an 8-hour shift) and the history (`history`: 28 days, random seed). |
| `line_targets` | Units per shift and line, with dates (`validFrom`, `validTo`, no overlaps). |
| `stop_reasons` | Planned (briefing, preventive maintenance, model changeover, torque tool calibration, weld electrode dressing) and unplanned reasons, with how often (`perWeek`) and how long (`meanMinutes`) unplanned stops happen. |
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
during its shifts, and a stop anywhere holds it (a pulse line moves all its AGVs together; the battery line works in
step with the assembly line, so a stop on either holds both). The AGVs really wait, so stops cost output. The lines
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
    demand, or OEE by day for the battery line, which has no demand of its own).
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
For example, `2026-12-23-ebike-factory`, `2026-12-23-ebike-people` and `2026-12-23-ebike-operations` replace the
earlier sample lines (an aircraft-engine factory) with the e-bike lines in an existing database: the old lines, work
centres and equipment are deactivated (kept, not deleted), the new lines are added from their files, and the people
and operations data follow `people.json` and `operations.json` (same employees, new crews, roles, qualifications,
targets, stops, buffers, stock and demand). `2026-12-24-no-showcase` removes the showcase bike: its podium and the
mannequin beside it are deactivated, and the site's displays and the "Showcase bike" camera view are taken out.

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
| `settings` | The display toggles. |
| `labels` | The data shown in the scene. |
| `cellSpeed` | The weld program speed. |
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
**factory asset**, and places one instance in the site area (in front of the lines) or on a work centre's bay. The importer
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
placed at (or `site.json` for the site area), so the model is there again after a reload, like the built-in
equipment. **Remove** in the Import section takes the instance out of the scene and its file; the package stays in the
catalog (place it again, or delete it there once no instance uses it).

## Component data

On the assembly line, **the components flow along the line and are picked one by one**; **the whole bike is picked
only at the last station** (7, end-of-line test & packing), while it is docked there. Hover over a component to see its
name and serial number; click it (or pick it in the **Component** dropdown) to open a panel with its details and a link
to its service manual. Press Esc or click empty space to close it. Only the components already installed show and can
be picked: frame, fork and kickstand from station 1, then motor and harness, wheels and cassette, crankset, chain and
rear derailleur, brakes, cockpit, display, lights and saddle, and the battery, fenders and rack. Each component's panel
shows its part data and, live, its own serial number (its code and the bike's serial, for example `DEMO-DU85-…` for the
motor), the bike and production order it is on, and the operation and station that installed it. At station 7 a click
anywhere on the bike picks the whole bike (frame number, order, model, build state) and the whole bike lights up. The
AGV under a bike is picked on its own.

The part data lives in [`src/products/productData.json`](src/products/productData.json), keyed by component id. Each entry can have `name`, `section`, `partNumber`, `notes` and `inspectionBooklet` (the service manual URL); the serial number, bike, order and installing operation come from the line. **The current values are sample data** (marked `DEMO-`, and links pointing to `example.com`). Replace them with your real records and manual URLs.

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

The site has two lines (files in `public/factory/lines/`, logic in `src/sim/`): the 7-station
e-bike assembly pulse line, and the 6-station battery line behind it that feeds station 6. Each bay has operators, an
assembly table or workbench, a parts rack, a tool cart, a station monitor and an overhead sign.

### E-bike assembly line and AGVs

Each bike rides on its own AGV with an assembly stand that holds the frame by its bottom bracket at working height.
The line works in a **pulse**: during the work time at each station the next components appear on the bike, then
**all AGVs move one station forward together**. A painted frame waits in the incoming buffer before station 1, and
the finished bike leaves after station 7 for packing and shipping. The City (step-through, green) and Trekking
(diamond frame, blue) models alternate on the line. The AGV beacon is green while the AGV is stopped and flashes amber
while it moves. For the demo, one takt is 18 s: 14 s of work and 4 s of transfer; on the plan clock that is 6 min.

| # | Station | Installed here |
|---|---------|----------------|
| 1 | Frame & fork | Frame, fork and headset, kickstand |
| 2 | Drive unit & harness | Mid-drive motor, wiring harness |
| 3 | Wheels & tyres | Front and rear wheels, tyres, cassette |
| 4 | Drivetrain | Crankset, chain, rear derailleur |
| 5 | Brakes, cockpit & lights | Hydraulic disc brakes, stem and handlebar, display, lights, saddle |
| 6 | Battery fitting & fenders | Battery pack from the battery line (locked in and paired), fenders, rack |
| 7 | End-of-line test & packing | Roller test of motor support, brakes, lights and gears; final inspection |

**Detail and rendering cost.** The bikes on the line use a lighter build ([`src/ebike.js`](src/ebike.js), `detail: 'line'`), and the spokes are drawn as lines that the
mouse passes through.

### Battery line, milk-run AGV and kit AGV

| # | Work centre | Shows |
|---|-------------|-------|
| B0 | Cell grading | A tray of 30 graded 21700 cells |
| B1 | Module stacking | The cells in their holder: 10 groups in series of 3 in parallel (10S3P, 36 V) |
| B2 | Cell connector welding (robot) | The robot welding cell playing a generated weld program (see below) |
| B3 | BMS & wiring | The module with its battery management board, sense leads and main leads |
| B4 | Casing & sealing | The sealed battery pack |
| B5 | End-of-line test & charge | The pack on the battery tester, then the kit AGV with the battery kit |

Once per takt, the **milk-run AGV** drives along the aisle in front of the work centres (the floor arrows) with an ESD
tote: it collects the stacked module at B1 and drops it at the weld cell, collects the welded module at B2, the wired
pack at B3 and the sealed pack at B4, hands it over at B5, and returns to B1. Its parts show in the tote as they are
collected. The work centres build for different bikes, so one loop carries parts for several bikes. Its details show
its location, next stop, what it carries, and the bike each part is built for. The stops, dwell times and lane are in
the line's `milkRun` setup; the timing is compressed to fit the demo takt.

Once per takt, the **kit AGV** drives the battery kit (pack, charger and keys) from B5 along the marked route to
station 6, hands it over, and returns empty to B5.

### Controls and data

- **Monitoring** (top) chooses the line shown. **View** flies the camera to the line, the overview (all lines) or any station. Clicking a station also flies there.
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
- Click a station, an AGV, the milk-run AGV or the kit AGV, or pick it in **Component**, for details. AGV panels update live with the bike's frame number, location and build state. Work-centre data is in each line's file (`workCenterData`). Bike components (and whole bikes at station 7), battery parts and the module in the weld cell are picked on their own (product data); the AGV under a bike is picked separately (asset data).
- The tag boards over the scene let the mouse, wheel and touches through to the 3D view; the serial-number labels stay clickable (they select their production order) and pass the scroll wheel on, so zooming works with the pointer over them.
- Add `?t=<seconds>` to the URL to start the lines at a given time.

**The station sequences and data are illustrative**, loosely based on public descriptions of e-bike and battery pack
assembly. They are not any manufacturer's process. Replace them with your own routing.

## Robot welding cell (battery work centre B2)

A robot spot-welds the nickel connector strips onto each cell module by playing a generated weld program
([`src/weldCell.js`](src/weldCell.js), spots from [`src/batteryGeometry.js`](src/batteryGeometry.js)):

- **Robot:** the Open Industry Project's six-axis industrial robot (`public/models/robot`, MIT; a generic robot, not a
  specific manufacturer's model), rigged from its link and joint data (`src/data/sixAxisRobotRig.json`), repainted
  white and driven by inverse kinematics (`src/robot.js`). It stands on a pedestal behind the fixture table and carries
  a resistance spot-welding head with two copper electrodes.
- **Cell:** a safety fence with a light curtain at the loading side, the fixture table with clamps, a vision camera
  over the table and the weld controller cabinet.
- **Program:** the module's 6 top strips (S01 B− terminal, four series links, S06 B+ terminal) join its 10 cell
  groups; each cell gets two spots, 60 spots in all, strip by strip. The moves are timed: load the module, move to
  the strip, then for each spot move, electrodes down, weld (1.9 kA, 4 ms, 30 N), electrodes up; a vision check of the
  welds and unloading end the cycle (about 64 s). The welds appear on the module as they are made. In a run of the
  whole program the electrodes stay within 0.1 mm of each spot.
- **In the panel:** **Weld program speed ×** sets the playback speed (×3 by default; ×1 is real time) and
  **Show weld program** lists the program, spot by spot. The B2 tag board and work-centre panel show the live phase,
  strip, spots welded, current and program time.

The program is a simulation sample: the format is illustrative, not a specific controller's code.
