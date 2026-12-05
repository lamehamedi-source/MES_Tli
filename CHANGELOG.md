# Changelog

All notable changes to Smart Factory 3D, newest first. Versions follow [semantic versioning](https://semver.org)
(0.x while the design is still moving). Each version lists the commits it contains.

Every build is stamped with its version, commit and build time: shown at the bottom of the **Smart Factory** panel,
and written to `version.json` next to `index.html` in the build output (`dist/`).

To release: add your notes under **Unreleased**, then run `npm run release -- patch|minor|major`. This bumps the
version in `package.json` and turns **Unreleased** into the new version's heading, with the date and commit range.

## Unreleased
- Imported 3D XML models are saved to the layout: the file goes to `public/imports/`, the layout gets a package entry
  and an instance, and the model loads again on start-up. **Remove** takes it out of the scene and the layout.
- The layout moved to `public/layout/factory.layout.json` and is loaded at start-up; the app's server can write it
  (keeping the one-instance-per-line format). Read-only hosting keeps the layout and files in the browser instead.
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
