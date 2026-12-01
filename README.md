# MES_Tli

A starter project using [three.js](https://threejs.org/) with [Vite](https://vite.dev/).

```bash
npm install     # install dependencies
npm run dev     # start dev server
npm run build   # production build into dist/
```

The demo is a simplified LEAP-style high-bypass turbofan built procedurally from three.js primitives (`src/engine.js`).

It starts itself when the page loads. The control panel has:

- **Start engine / Shut down**: the starter spins the core, the combustor lights at about 18 % N2, and the fan spools up behind the core; on shutdown the flame goes out and the rotors wind down.
- **Throttle**: sets spool speeds, combustor glow and turbine heat.
- **Cutaway**: slices the nacelle and core cowl open.
- **Airflow**: particles for bypass air (blue) and core air (violet), heated after the combustor into orange exhaust (`src/flow.js`).
- **Mannequin (1.75 m)**: a wooden artist's mannequin standing beside the engine for scale (`src/mannequin.js`). The model uses the LEAP-1A's ~1.98 m fan diameter, so the two are to scale.
- **Orbit camera**: slowly circles the engine.

## Component data

Hover over a part to see its name and serial number; click it (or pick it in the **Component** dropdown) to open a panel with its details and a link to its inspection booklet. Press Esc or click empty space to close it.

The nacelle is split into its main panels: inlet cowl, left- and right-hand fan cowls, left- and right-hand thrust reverser halves, core cowl and exhaust plug. The spinner, fan blades, outlet guide vanes, booster, HP compressor, combustor and HP and LP turbines can be selected too.

The data lives in [`src/data/components.json`](src/data/components.json), keyed by component id. Each entry can have `name`, `section`, `partNumber`, `serialNumber`, `status`, `lastInspection`, `nextInspectionDue`, `notes` and `inspectionBooklet` (a URL). **The current values are sample data** (marked `DEMO-`, and links pointing to `example.com`). Replace them with your real records and booklet URLs.

## Assembly line

Behind the showcase engine is a 7-station pulse line for final assembly (`src/assemblyLine.js`). Each bay shows the engine at that stage of the build on an AGV cart, with operators, a workbench, a tool cart, a station monitor and an overhead sign. An overhead crane runs along the line.

| # | Station | Engine at the end of the station |
|---|---------|----------------------------------|
| 1 | Core receiving & kitting | HP core: HP compressor, combustor, HP turbine |
| 2 | LP turbine module | + LP turbine, exhaust plug |
| 3 | Fan & booster module | + booster, outlet guide vanes |
| 4 | Fan blades & spinner | + fan blades, spinner |
| 5 | Externals dressing | + accessory gearbox, harnesses, tubes, core cowl |
| 6 | Nacelle fit check | + inlet cowl, fan cowls (shown open), thrust reversers |
| 7 | Final inspection & dispatch | Complete engine |

Use the **View** dropdown to fly to the overview or to a station. Clicking a station (or picking it in **Component**) also flies there and opens a panel with its description, operators, takt time, tooling and tasks. That data is in [`src/data/stations.json`](src/data/stations.json).

**The station sequence and data are illustrative**, loosely based on public descriptions of the LEAP final assembly lines (pulse lines; the HP core comes from GE Aerospace and the fan and LP modules from Safran). They are not CFM's actual process. Replace them with your own routing.

