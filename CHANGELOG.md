# Changelog

All notable changes to Smart Factory 3D, newest first. Versions follow [semantic versioning](https://semver.org)
(0.x while the design is still moving). Each version lists the commits it contains.

Every build is stamped with its version (shown at the bottom of the **Smart Factory** panel) and build date, written to
`version.json` next to `index.html` in the build output (`dist/`).

To release: add your notes under **Unreleased**, then run `npm run release -- patch|minor|major`. This bumps the
version in `package.json` and turns **Unreleased** into the new version's heading, with the date and commit range.

## Unreleased
- **Showcase bike removed:** the display bike, its podium, the mannequin beside it, the **Showcase bike** panel section
  (ride, assist level, charge and range, battery cutaway), its tag board and `bike.*` tags, and the "Showcase bike"
  view. The app opens on the line monitored, and **Orbit camera** circles the line. Migration `2026-12-24-no-showcase`
  brings existing databases over (podium and mannequin deactivated, displays and view taken out); saved preferences
  for the removed settings are ignored. The sample MQTT topics now map the assembly line's next move and bikes in work.
- **Components flow along the line:** on the assembly line each installed component of a bike is picked on its own,
  with its part data, its own serial number, the bike and order it is on, and the operation and station that
  installed it; the whole bike is picked only at station 7 (end-of-line test & packing), where it lights up whole.
- **Less build information shown:** the panel footer shows the version only; `version.json` holds the version and build
  date (no commit, branch or uncommitted-changes flag); `package.json` no longer links to the repository.
- Placing an imported model or a package outside a work centre now says **Site area (in front of the lines)**.
- **E-bike factory (sample data) replaces the LEAP lines.** The site is now **Voltaro E-Bikes (sample)**, a fictional
  brand, with two lines: the **e-bike assembly line** (7-station pulse line, City and Trekking models built mixed,
  takt 6 min on the plan clock, about 80 bikes a shift) and the **battery line** (6 work centres feeding station 6 with
  a tested battery pack per bike, milk-run and kit AGVs). The LEAP engine, nacelle and AFP code, line files and packages
  are removed (git keeps them).
- **New 3D models, built from primitives:** the City and Trekking e-bikes (mid-drive motor, 36 V 540 Wh down-tube
  battery, 28" wheels with spokes, 9-speed drivetrain, hydraulic disc brakes, display, lights, fenders, rack), the
  battery parts (graded cell tray, 10S3P cell module with its weld spots, wired and sealed packs, milk-run tote,
  battery kit), an AGV with a bike assembly stand or a tote deck, an assembly table, a parts rack and a battery
  tester. 19 bike components with sample product data and service manual links.
- **Showcase bike:** rides on rollers on a podium (wheels and crank turn, display and lights on), with an **assist
  level** (Off to Turbo), live speed, cadence, motor power, battery charge and range, and a **battery cutaway**.
- **Robot welding cell** (B2) replaces the AFP cell: the six-axis robot spot-welds the connector strips of each cell
  module from a generated **weld program** (60 spots, 6 strips, about 64 s); **Weld program speed** and **Show weld
  program** in the panel.
- **Mock MES:** orders of 20 bikes of one model, alternating between the models; battery parts (cell set, cell
  module, BMS board, battery pack) per bike, with their own labels; units leave the line for packing and shipping.
- **Data:** migrations `2026-12-23-ebike-factory`, `2026-12-23-ebike-people` and `2026-12-23-ebike-operations` bring
  an existing database over: the LEAP lines, work centres and equipment are deactivated, the e-bike lines added, and
  the people and operations follow the new `people.json` (same fictional employees in assembly and battery crews, new
  qualification types, work-centre requirements, roles and stamps) and `operations.json` (plan clock 1 s = 20 s,
  starting just after the Monday briefing; targets, stops, weld electrode dressing, buffers, quality checks, stock,
  demand, energy, incidents). The shared table engine gains a sync from a document for such migrations.
- **UI wording for e-bikes** throughout (showcase bike, bikes, frame numbers, battery parts, weld program, service
  manual), the tag boards and their tags (`bike.*`, `weld.*`, `asm-*`, `bat-*`), the MQTT topic samples in
  `rtfdt.xml`, and the preference `cellSpeed` (was `afpSpeed`).
- The output-by-hour chart's axis steps to about five ticks, for targets in the tens.
- **TV mode** for the dashboard (`?view=tv`, or **TV mode** in the dashboard): full screen, large type, no
  scrolling; the site overview, then each line, turn every 20 s (`?rotate=`), or one line only (`?tvline=`). Space
  pauses, ← → change page, Esc goes back. The screen is kept awake.
- While the dashboard or TV mode covers the 3D view, the 3D is drawn 4 times a second only; the lines keep running in
  real time.
- **Dashboard:** every operations chart on one page, opened with **▦ Dashboard** in the toolbar or `?view=dashboard`
  (the 3D view keeps running behind it). A site overview (a card per line: shift output, pace, forecast, OEE, power,
  work-centre states; the lines' daily OEE compared) and every panel for the line chosen. New charts: stop time by
  reason over 4 weeks (also in the Performance tab) and the OEE comparison of the lines. The Operations window's tabs
  and the dashboard share the same panels.
- **Operations window, part 2:** **Buffers** (levels against target and capacity, state, last 12 hours),
  **Performance** (OEE, availability, performance and quality by day over 4 weeks; output against target, also this
  week live; energy per good unit; power now) and **Quality, stock, demand** (first-pass yield, rework, rejects and
  check rates; days of stock cover against minimum and maximum; this week's demand against output; safety incidents).
- **24/7 lines:** the early, late and night shifts run every day, with the weekday targets and the shift-start
  briefings every day. The night shift has a crew per line (30 fictional employees with roles, qualifications and
  inspection stamps), and Saturday and Sunday have demand like weekdays. Migrations `2026-12-12-weekend-shifts`,
  `2026-12-12-shifts-24-7` and `2026-12-12-shifts-24-7-operations` bring existing databases up to date (the 12-hour
  weekend shifts they added first are deactivated).
- **The lines run on the plan clock.** A line works only during its shifts; planned stops and the seeded breakdowns
  hold it (the nacelle line and the LEAP-1A line hold together), so the AGVs wait and stops cost output. Nights and
  weekends are skipped.
- **Status colours in 3D:** each work centre's bay markings and its monitor (lamp and screen) show running, waiting,
  planned stop, breakdown or off shift, with an icon and a label; its details show the reason and until when.
- **Shift strip** at the top: plan time, shift, output against target per line, ahead or behind, forecast, work-centre
  states, days without an injury.
- **Operations window** with the **Shift** tab (output by hour against the target pace, work-centre states and stop
  minutes) and the **Stops** tab (the shift's stop timeline and a what-if on the planned stops still to come, not saved).
- **Operations sample data** for line-status screens (data only, no new screens yet): new database tables
  `plan_settings`, `line_targets`, `stop_reasons`, `planned_stops`, `buffers`, `quality_checks`, `inventory_items`,
  `demand`, `energy_profiles` and `incidents`, seeded from and exported to `factory/operations.json`, with the API
  `/api/operations` and a checked API per table. A **plan clock** maps the simulation to real hours (one LEAP-1A
  takt = 2 h, starting Monday 06:00). `src/operations/opsModel.js` derives shifts, targets, planned stops, seeded
  unplanned breakdowns, work-centre states, power, quality outcomes, stock cover, days without incident and four
  weeks of daily history with OEE. The app loads it at start.
- **Takt text** of the work centres changed from "1 shift" to the plan-clock takt (2 h; 2 h 13 min on LEAP-1B), by
  the migration `2026-12-12-plan-clock-takt`.
- **One table engine** (`server/specTables.mjs`) now serves the people and the operations tables; the people export
  is unchanged.
- **Camera toolbar** next to the line picker: Orbit / Fly mode, **Fly to** the selection (also F or a double-click,
  like "focus selection" in the Godot editor; it follows a moving AGV), and Home, Top and Overview views. It
  replaces the Fly switch in the panel.
- **Fly through the factory**, like the Godot editor in Open Industry Project: hold the right mouse button to look
  around, W A S D to fly, Q / E down / up, Shift faster, the wheel for speed. **Fly** mode (camera toolbar) keeps it
  on; on touch screens it shows a joystick with up / down and speed buttons. A hint shows the speed and keys while
  flying. The camera stays inside the hall once it is in. Panning moved from the right button to the middle button or
  Shift + left drag.
- **Fixed: zooming and turning the 3D view failed with the pointer over a tag board or label.** The tag boards now
  let the mouse, wheel and touches through; the serial-number labels stay clickable and pass the scroll wheel to the
  3D view.
- **Milk-run AGV on the nacelle line.** Once per takt it collects the AFP panel at N0 (for N1), the inlet cowl at N1,
  the fan cowls at N2 and the thrust reversers at N3, hands them over at N4 and returns; the parts show on it as they
  are collected. Its details show location, next stop, what it carries and each part's engine. The kit AGV is loaded
  once the parts are handed over. Setup in the line's `milkRun` block (stops, dwell, lane).
- **Database migrations** (`migrations` table, `addMigration` in `server/db.mjs`): run once at start, in a
  transaction, audited; the first adds the milk-run AGV to existing databases.
- **Fixed: the building turned into black triangles when zooming out.** The camera's far plane was fixed at 100 m
  with unlimited zoom-out; the near and far planes now follow the camera's distance, and zoom-out is limited to
  about three times the site.
- **Faster 3D rendering.** Engines on the lines are built lighter: their compressor and turbine stages are low-poly
  blades merged per module (about 22,000 triangles an engine instead of about 200,000; the showcase keeps every blade
  for the cutaway). Compressor and turbine blades no longer cast shadows. Blades have 4 × 8 segments instead of
  6 × 12. A frame of the LEAP-1A engine line goes from about 2.8 million triangles to 0.7 million (all lines: 4.3
  million to 1.0 million), and from about 790 to 600 draw calls.
- **Employees, Apriso-style, in the database** (source of truth): `employees` (separate from sign-in accounts),
  `departments`, `shifts`, `crews`, `job_roles` (the 7 roles), `employee_roles` (several roles per person, per line
  or work centre, with dates), `qualification_types`, `employee_qualifications` (levels, expiry), `inspection_stamps`
  and `work_center_requirements`. Filled on first start from `public/factory/people.json` (88 fictional employees on
  the three lines, two shifts); `npm run export:factory` writes it back (identical when nothing changed). API
  `/api/people` and one route per table, with checks: assignments by role scope and on active lines and work
  centres, no overlapping duplicates, levels within the type, expiry after grant, no self-granted qualification,
  stamps only for inspectors of that line.
- **Employees window** (People section): the people of the line monitored or all lines, filtered by crew, role, text
  or warnings; one employee's roles, qualifications and stamps with expiry states. **Work-centre details** list its
  requirements and the operators assigned, with ✓ or what they lack.
- **One data layer** (`server/db.mjs`) for the factory and the people: shared API router, `audit_log` of every change
  (who, when, before, after), reference checks across tables (a line or work centre that people are assigned to
  cannot be removed), one file format for the seed and export files.
- **Factory database: production lines, work centres and equipment in their own tables** (`production_lines`,
  `work_centers`, `equipment`, `site_settings`) in the app's database `data/factory.db`, which is now the master copy
  of the site and lines. Filled from `public/factory/` on first start; `npm run export:factory` writes the files back
  (identical when nothing changed). The app reads `GET /api/factory` and saves placed or removed items as rows;
  without a database it reads the files as before. API `/api/lines`, `/api/work-centers`, `/api/equipment` with
  checks (catalog package, active line and work centre, unique ids); rows are deactivated, not deleted. The catalog
  and 3D models stay files; a package still in use cannot be deleted. Shared database code in `server/db.mjs`.
- **User preferences in the database table `personalization`** (SQLite via `node:sqlite`, `data/factory.db`): line
  monitored, display settings, scene labels, AFP speed, collapsed panels and orders filter, one row per user and
  preference. Users come from a sign-on header, a user name chosen under **Personalization**, or an anonymous cookie.
  API `/api/personalization` in the dev, preview and production servers. Falls back to the browser store where there
  is no database.
- The browser keeps all its data in one store (IndexedDB `smart-factory`): copies of repository files the server could
  not save, the Factory configuration (moved from localStorage) and the line last monitored. It is cleared when a new
  browser session starts, so each session starts from the server's files; reloads within a session keep it. The
  stores of earlier versions are removed.
- **Several production lines, one to monitor at a time.** The factory is stored on the server in `public/factory/`:
  `site.json` (building, showcase, list of lines, default line), `lines/<id>.json` (one per line: flow, takt, MES
  numbering, work-centre data, asset instances), `packages/` (the package catalog, one manifest per package, with
  `index.json`) and `models/` (3D files of imported packages). Replaces `public/layout/factory.layout.json`,
  `public/imports/` and `src/layout/assetData.json`.
- **Monitoring** picker at the top: each line of the site, or all lines. Only the chosen line's assets and
  simulation are built; orders, labels and tag boards follow. Kept in the browser and the URL (`?line=`).
- Third sample line: **LEAP-1B engine assembly** (pulse line at the back of the hall; the building is two sections
  deeper). New product package `leap.leap-1b`, defined in its manifest on the LEAP-1A builder (scaled, own routing,
  BOM and part number).
- The catalog is read from the server: a manifest overrides a built-in package's data and param specs, or defines a
  new package on a built-in builder. Builders read their package's data (routing, ply book, scale, AGV saddle radius).
- Line simulations split into pulse and feeder lines over a pure pulse schedule, so the nacelle feeder line runs on its
  own too. The mock MES, the simulated tags and the tag boards take their operations, numbering and stations from the
  line files (order numbers, ESNs and operations per line).
- Imports are saved as model + package manifest + instance (in the line of the work centre, or the site). The
  catalog section lists packages with their source and use count, **Place** puts an asset or imported model at a work
  centre, **Delete** removes an unused imported package. Server middleware `server/factoryRepo.mjs` (`.bak` kept,
  `RTFDT_READONLY=1` refuses writes); read-only hosting keeps changed files in the browser.
- Imported 3D XML models are saved (first to a layout file, now to the factory repository above) and load again on
  start-up. **Remove** takes an instance out of the scene and its file.
- This changelog, a build stamp (version, commit, build time) in the app and in `dist/version.json`, and
  `npm run release`.

## 0.10.0 — 2026-12-05 · 3D XML import
Commits `8456560`, `0ef6afb`.
- **Import 3D XML** (CATIA / 3DEXPERIENCE / SOLIDWORKS `.3dxml`) in the browser: product structure with relative
  matrices and shared parts, tessellated geometry (triangles, strips, fans), per-rep and per-face colours, units and
  Z-up. An import becomes a catalog package (product or factory asset) and is placed in the showcase area or on a
  work centre; its first-level parts are pickable.
- CGR (binary) geometry is reported as unsupported, not silently dropped.
- Sample file `samples/DemoFixtureTable.3dxml` for testing.

## 0.9.0 — 2026-12-05 · Asset and product catalogs (OIP model)
Commit `32f0625`.
- Factory assets (`src/catalog`, `sf.*`) and products (`src/products`, `leap.*`) are separate package catalogs with
  param schemas, tags and mount points; the layout (`src/layout/factory.layout.json`) lists 119 asset instances.
- The lines (`src/sim/lines.js`) put product instances on asset mount points; build states come from the product's
  routing, which also drives the mock MES.
- Engines, nacelle parts and the AFP panel are picked as products, separately from the AGVs and fixtures holding them.
- **Catalog** section in the controls; PRODUCT / FACTORY ASSET badges in the details panel.
- Replaces `src/assemblyLine.js`. Moves `components.json` → `src/products/productData.json`, `stations.json` →
  `src/layout/assetData.json`.

## 0.8.0 — 2026-12-05 · Factory configuration (rtfdt.xml)
Commit `e78e24f`.
- MQTT server, topics and data settings in `public/config/rtfdt.xml`, edited in the **Factory configuration** dialog
  and saved back to the file through the app's server (`npm run dev`, `preview` or `serve`); browser fallback where
  the hosting is read-only. MQTT password kept for the session only.

## 0.7.0 — 2026-12-05 · React Three Fiber, production orders and live tags
Commits `9bd9c57`, `955af0a`.
- App moved to React Three Fiber with zustand stores.
- Production-order labels on the engines (data on the product, not the AGV), orders panel, mock MES events.
- Live tag boards on stations (simulated or MQTT), labels and tags on nacelle stations N1–N3.

## 0.6.0 — 2026-12-04 · AFP robot cell
Commits `d51c89a`, `1cd603b`, `912de34`, `b8b8336`, `a2812f5`.
- Robot AFP cell (N0) laying up the inlet fixed-structure panel on a curved tool.
- Generated fibre placement program (courses, per-tow add/cut, drop-offs) played on the OIP six-axis robot with IK.
- Coriolis-style cell layout, white robot, head change to a complete-ply gripper (pick and place of a woven doubler).

## 0.5.0 — 2026-12-03 · Factory building
Commits `2e2cdb9`, `9279840`, `3d3270a`, `70ff7b1`.
- Building and floor from Open Industry Project modules, rescaled to the scene.
- Loading fixes for hosts without `.glb` support (glTF JSON, fetch only), load status shown.

## 0.4.0 — 2026-12-01 · Assembly lines
Commits `45b5441`, `5705eb0`, `43b1243`, `a842585`.
- 7-station LEAP final assembly pulse line with AGVs; nacelle line with a kit AGV to station 6.
- MES/OT interface design document, with operator UI, computer vision and SAP mapping.

## 0.3.0 — 2026-11-30 · Component data
Commit `d668cc2`.
- Hover tooltip and details panel on engine components: name, part and serial numbers, inspection dates, booklet link.

## 0.2.0 — 2026-11-28 · Animated engine
Commits `6ae7c6a`, `f68e2e9`.
- Start-up / shutdown, throttle, airflow particles; 1.75 m mannequin for scale.

## 0.1.0 — 2026-11-27 · First engine
Commits `1fe491b`, `dd6c3e0`, `8c0a6b4`.
- three.js with Vite; procedural LEAP-style turbofan.
