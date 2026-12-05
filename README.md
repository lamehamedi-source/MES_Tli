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

## Versions and changes

See [`CHANGELOG.md`](CHANGELOG.md) for every version and its commits. Each build shows its version, commit and
build time at the bottom of the **Smart Factory** panel and writes them to `version.json` in `dist/`. To release a
version: `npm run release -- patch|minor|major`.

## Factory model: asset catalog, product catalog, layout

The scene follows the Open Industry Project's model (part packages and scene instances), with the factory and what
it makes kept in two separate catalogs:

| | Where | What |
|---|---|---|
| **Asset catalog** | [`src/catalog/`](src/catalog) | Packages for the factory: building, bay floor, signs, crane, workbench, tool cart, monitor, turntable, panel fixtures, actuator rig, AGV, operator, robot AFP cell. Ids `sf.*`. |
| **Product catalog** | [`src/products/`](src/products) | Packages for what the factory makes: LEAP-1A engine (with its BOM and routing), inlet cowl, fan cowl and thrust reverser halves, nacelle kit, AFP inlet panel (with its ply book). Ids `leap.*`. Master data in `productData.json`. |
| **Layout** | [`public/layout/factory.layout.json`](public/layout/factory.layout.json) | The scene: one line per asset instance `{ id, packageId, params, position, rotationY, parent }`, plus the line configuration (work centres, carriers, fixtures, takt) and imported packages. Loaded at start-up. Asset data in `assetData.json`. |
| **Lines** | [`src/sim/lines.js`](src/sim/lines.js) | Creates product instances and puts them on the assets' mount points (AGV `carry`, turntable `top`, fixture `cradle`, AFP cell `tool`); moves the carriers; sets each product's build state from its routing. |

A package (`definePackage` in [`src/catalog/catalog.js`](src/catalog/catalog.js)) has an id, kind (`asset` or
`product`), name, category, a typed **param schema** with defaults (unknown params are dropped and numbers clamped, as
in OIP), the **tags** it exposes (`dir` in/out, `stType` BOOL/INT/DINT/REAL/STRING), its **mount points**, and a
`build(params)` function. Product packages add `partNumber`, `bom` and `routing`; the engine's routing (operation →
work centre → modules installed) also drives the mock MES. Equipment never builds product geometry and products never
build equipment: for example the AFP cell generates its program from the panel product's ply book, and the laminate
it lays belongs to the product. The **Catalog** section of the controls lists both catalogs and the instance counts.

To add equipment: define a package in `src/catalog/assets/`, then add instances to the layout. To add a product:
define it in `src/products/` (geometry, BOM, routing) and reference it from a line in the layout.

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

**Imports are saved to the layout.** The file is stored in `public/imports/` and the layout
([`public/layout/factory.layout.json`](public/layout/factory.layout.json)) gets a `packages` entry pointing to it
(kind, units, Z up) and an asset instance using it (position, parent work centre), so the model is there again after a
reload, like the built-in equipment. **Remove** in the Import section takes it out of the scene and the layout (and
deletes the file when no instance uses it any more). The app's server writes these files (`npm run dev`, `preview`
or `serve`; `RTFDT_READONLY=1` refuses writes). Where the hosting is read-only (the published page), the layout and
the files are kept in the browser (IndexedDB) instead. Commit `public/layout/` and `public/imports/` to share them.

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

## Assembly lines

Behind the showcase engine are two lines (layout in `public/layout/factory.layout.json`, logic in `src/sim/lines.js`): a 7-station engine pulse line, and a 5-station nacelle line behind it that feeds engine station 6. Each bay has operators, a workbench, a tool cart, a station monitor and an overhead sign. An overhead crane runs along the engine line.

### Engine line and AGVs

Each engine rides on its own AGV (automated guided vehicle). The line works in a **pulse**: during the work time at each station the next parts appear on the engine, then **all AGVs move one station forward together**. A new HP core module waits in the incoming buffer before station 1, and the finished engine leaves after station 7 toward the test cell. The AGV beacon is green while the AGV is stopped and flashes amber while it moves. For the demo, one takt is 18 s: 14 s of work and 4 s of transfer.

| # | Station | Installed here |
|---|---------|----------------|
| 1 | Core receiving & kitting | HP core: HP compressor, combustor, HP turbine |
| 2 | LP turbine module | LP turbine, exhaust plug |
| 3 | Fan & booster module | Booster, outlet guide vanes |
| 4 | Fan blades & spinner | Fan blades, spinner |
| 5 | Externals dressing | Accessory gearbox, harnesses, tubes, core cowl |
| 6 | Nacelle fit check | Inlet cowl, fan cowls (opened for access), thrust reversers |
| 7 | Final inspection & dispatch | Complete engine |

### Nacelle line and kit AGV

| # | Station | Shows |
|---|---------|-------|
| N0 | AFP layup: inlet fixed-structure panel | Robot fibre placement cell playing a generated AFP program (see below) |
| N1 | Inlet cowl assembly | Inlet cowl, lip down, on a turning table |
| N2 | Fan cowl assembly | Left- and right-hand fan cowl halves on fixtures |
| N3 | Thrust reverser assembly | Reverser halves with actuators on fixtures |
| N4 | Nacelle kit check & dispatch | The kit AGV loaded with a complete nacelle |

Once per takt, the **kit AGV** drives the nacelle kit from N4 along the marked route to engine station 6, hands it over, and returns empty to N4 for the next kit.

### Controls and data

- **View** flies the camera to the overview of both lines, the nacelle line, the showcase engine, or any station. Clicking a station also flies there.
- **Run assembly lines** pauses or resumes the AGVs. **Pulse** counts down to the next move.
- Click a station, an AGV or the kit AGV, or pick it in **Component**, for details. AGV panels update live with the engine serial number, location and build state. Work-centre data is in [`src/layout/assetData.json`](src/layout/assetData.json). Engines, nacelle parts and the AFP panel are picked on their own (product data); the AGV under an engine is picked separately (asset data).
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

