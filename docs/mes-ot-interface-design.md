# Smart Factory: Open Industry Project data model and MES / OT interfaces

**Status: draft for review.** Nothing in this document is implemented yet. It describes the Open Industry
Project (OIP) as forked on the `open-industry-project` branch (upstream commit `6b0dbd2`), and proposes how
to connect it to MES and OT data in a way that can be extended to market solutions.

Source references (`src/...`, `docs/...`) point into the `open-industry-project` branch.

---

## 1. Summary

- **OIP is an OT simulator, not an MES.** Its data model describes equipment layout, physics, PLC programs and
  signals. It has no work orders, routings, materials, serial numbers of equipment, quality results or documents.
- **OIP cannot store extra data on its parts.** When a scene loads, unknown part fields and unknown parameters are
  dropped (`src/core/scene/scene.ts`, `validateScene`). MES data therefore has to live **beside** the OIP project,
  linked to it by stable ids, not inside it.
- **OIP already exposes its OT data** over MQTT (browser and desktop), an OPC UA server (desktop), a local HTTP
  "live link" (desktop) and seven PLC protocols. These are the natural OT interface points.
- **Products carry an identity** (attributes and marks on each item, such as a label code) that sensors and scanners
  read. That is the hook for MES product tracking (serial numbers, genealogy).
- **Three front ends**: OIP's editor and our three.js scene stay as 3D views, and a new **operator UI** (a
  station screen, like SAP's Production Operator Dashboard) is added for shop-floor work (section 7).
- **Computer vision assists the operator** at goods receipt and data collection: it proposes values (codes,
  labels, counts, defects) and the operator confirms them before anything is posted (section 8).
- **SAP mapping**: the canonical model maps onto SAP Digital Manufacturing / SAP ME (orders, SFCs, routings,
  data collection, nonconformances), SAP MII / PCo (tags) and S/4HANA goods receipts (section 9).
- **Proposal:** a separate, versioned **Smart Factory data model** (ISA-95 for MES, Asset Administration Shell
  style for asset data, a normalised signal model for OT), with an `ext` mechanism for extension, and **adapters**
  between this model and OIP on one side and market MES/ERP/SCADA systems on the other.

---

## 2. OIP data model as it is

### 2.1 Project

One machine or line. Saved as one `.oip` document or as a folder (`src/core/project/project.ts`, `docs/projects.md`).

```
ProjectJSON {
  version: 7
  name
  scene: SceneJSON         // layout, units, controllers
  stProgram?               // IEC 61131-3 Structured Text (or Ladder) program
  stScanMs?, controller?   // scan time; task table (which PROGRAM runs on which controller)
  simHz?                   // physics rate, 60-1000 Hz
  packages?: PartPackage[] // the project's own copy of every part definition it uses
  tests?: TestSpec[]       // pass/fail checks on PLC signals
}
```

### 2.2 Scene and placed parts

Flat JSON. Connectivity is derived from geometry and never stored. Metres, radians, m/s, +Y up (same as three.js).

```json
{ "id": "pt_1", "type": "part", "packageId": "oip.roller-conveyor",
  "name": "Infeed", "parent": "pt_0",
  "position": [0, 0.75, 0], "rotationY": 0,
  "params": { "length": 3, "width": 0.6, "speed": 0.5, "speedTag": "Conv1_Speed" } }
```

| Field | Meaning |
|---|---|
| `id` | unique, stable in the file; the only safe key for linking external data |
| `type` | `part` (an SDK part), `group`, `annotation` or `building` |
| `packageId` | which part definition (`oip.agv`, `oip.diffuse-sensor`, ...) |
| `name`, `parent` | display name; soft parent for the scene tree (positions stay world-space) |
| `position`, `rotationY` (+ optional `rotationX/Z`) | placement |
| `params` | only keys the package's parameter schema declares; **anything else is dropped on load** |
| `visible`, `locked`, `grouped` | editor flags |

`SceneJSON` also holds `units`, `lengthUnit`, `display` and `plcs` (the controllers, below).

### 2.3 Part package (part type definition)

A portable JS package written against the part SDK (`packages/part-sdk/`, `docs/part-authoring-guide.md`):

- **manifest**: `id`, `name`, `category`, assets (GLB models), materials, snapping rules.
- **params**: a typed schema (`number` with min/max/unit, `boolean`, `enum`, `string`, and **`tag`**).
- **rig / geometry**: the 3D model, built in code or from a GLB (STEP files convert to GLB on import).
- **behavior**: a deterministic script run every physics step.

A `tag` parameter is how a part declares a PLC signal, with a direction and an IEC type:

```js
tag: { type: 'tag', dir: 'out', stType: 'BOOL', default: '', label: 'Presence tag', group: 'Comms' }
```

The AGV, for example, is driven by `commandTag` (INT, which waypoint), `executeTag` (BOOL), `forkTag` and
reports `doneTag`; its route is a `waypoints` parameter.

### 2.4 Controllers and tags (OT signals)

- `scene.plcs[]` (`src/core/scene/scenePlcs.ts`): up to 32 controllers, each `{ name, runsOn: 'app' | 'plc',
  protocol, connect, watch? }`. The first is the default controller. Network addresses are kept per computer, not
  in the project.
- A tag is addressed by name or IEC address, optionally prefixed with its controller: `Eye`, `%IX0.0`,
  `Cell2::%IX0.0`, `Cell2::MAIN.Eye` (`src/plc/DEVICE-IO.md`, section "Several controllers").
- Every physics step, part outputs are latched into the PLC input image, the program scans, and PLC outputs are
  written back for the parts' next step. Signals are therefore deterministic and time-stamped by simulation time.

### 2.5 Products (cargo) and identity

- Spawners create items from a **product** (a cargo part: box, pallet, tote, unit load) with its own size, mass and
  **product attributes**.
- Each item carries **marks** (`ctx.spawn` `marks`), like a printed label. The box spawner can assign values in
  sequence or at random.
- The barcode scanner reads the attribute named by its `codeMark` parameter into a PLC tag (as a whole number, DINT)
  with a good-read pulse, and marks the item as `scanned`. Downstream parts can query marks.
- Limitation: the code reaches the PLC as a number only; text serial numbers become 0 unless they are digits.

### 2.6 Project tests

Headless regression tests on signals (`docs/project-tests.md`): set tags at times, then assert values at a time,
`always`, or `eventually within`. Useful later for testing MES-triggered sequences.

### 2.7 What OIP does not model

| MES / enterprise concept | In OIP? |
|---|---|
| Work orders, schedules, routing / operations | No |
| Product definition, bill of materials | No (only cargo shape and attributes) |
| Serial numbers, lots, genealogy | Partly: item marks / attributes, no history |
| Equipment hierarchy (site, area, line, cell) | Partly: scene tree groups (`parent`), no levels |
| Asset data (part number, serial, maintenance, documents) | No |
| Personnel, skills, shifts | No |
| Quality results, inspections, non-conformances | No |
| KPIs (OEE, takt, cycle time) | No (derivable from signals) |

---

## 3. Existing OIP interfaces (OT side)

| Interface | Direction | Where it runs | Format | Notes |
|---|---|---|---|---|
| **MQTT publisher** | out, plus writes | browser (`ws://`, `wss://`) and desktop (`mqtt://`) | `<prefix>/status`, `<prefix>/tags/Main/Start`, write on `<prefix>/set/Main/Start`; plain-text values, retained | MQTT 3.1.1, QoS 0; up to 2000 variables; default controller only; no `mqtts://` |
| **OPC UA server** | out, plus writes | desktop only | NodeId `ns=1;s=Main.Start` (dots are folders) | same variables and write rules as MQTT |
| **Live link** | out (and writes where allowed) | desktop only, `http://127.0.0.1:5190`, bearer token | JSON: `GET /v1/hello`, `GET /v1/variables`, `POST /v1/stream` | experimental, version 1 |
| **External PLC links** | in/out | desktop | Modbus TCP (server or client), OPC UA client, EtherNet/IP, ADS, S7 PUT/GET, SLMP | the simulator runs against real PLCs |
| **Project file / CLIs** | in/out | Node | `npm run catalog --json`, `edit-part`, `validate-project`, `test-project` | offline integration and generation of scenes |
| **MCP agent tools** | in/out | desktop | MCP | for AI agents |

For a browser-only deployment, **MQTT over WebSocket is the only live interface**.

---

## 4. Proposed architecture

Principle: **do not change OIP's core schema.** OIP drops unknown data, is in early development with breaking
changes, and our fork should stay easy to update from upstream. Instead, keep a separate Smart Factory model that
refers to OIP by id, and connect everything through adapters.

```
   Market solutions                Smart Factory layer                          OIP (simulator / OT)
 ┌───────────────────┐     ┌──────────────────────────────────────┐     ┌─────────────────────────┐
 │ MES  (Apriso,     │◄───►│  MES port    ┌──────────────────┐    │     │ Scene: parts, groups    │
 │  Opcenter, SAP DM)│     │  adapters    │ Canonical model  │    │     │ PLC program, tags       │
 │ ERP  (SAP, ...)   │◄───►│              │  MES  (ISA-95)   │    │     │ Products: marks, codes  │
 │ SCADA / historian │◄───►│  OT port     │  Asset (AAS)     │◄──►│ ◄──►│ MQTT / OPC UA / live    │
 │ AAS server (BaSyx)│◄───►│  adapters    │  Signals (OT)    │    │     │ link / PLC protocols    │
 └───────────────────┘     │              │  + ext, bindings │    │     └─────────────────────────┘
                           │              └──────────────────┘    │
                           │  Event bus / Unified Namespace (MQTT)│
                           └──────────────────────────────────────┘
                                         ▲
                                         │  Front ends: OIP editor and three.js scene (3D views),
                                         │  operator UI (station screen, camera assist)
```

- **Canonical model**: one versioned schema (`smartfactory/v1`) for MES, asset and OT data, stored as JSON beside
  the OIP project (for example `smartfactory/` in the project folder).
- **Bindings** link canonical entities to OIP objects: part `id`, tag name (with controller), product mark.
- **Ports** are small, stable interfaces (section 6). **Adapters** implement them for one system each.
- **Event bus**: an MQTT broker used as a Unified Namespace, so every system publishes and subscribes to the same
  ISA-95-shaped topic tree.

---

## 5. Canonical data model (proposal)

### 5.1 Common envelope: identity, external ids, extensions

Every entity has the same base, which is what makes the model extensible:

```json
{
  "id": "eq.line1.st6",
  "kind": "WorkUnit",
  "name": "Station 6 · Nacelle fit check",
  "externalIds": { "apriso": "WC-0006", "sap": "10006", "aas": "urn:example:aas:st6" },
  "bindings": [ { "oip": { "partId": "pt_42" } } ],
  "ext": {
    "com.example.quality": { "schema": "https://example.com/schemas/quality-v1.json", "inspectionPlan": "IP-17" }
  }
}
```

- `externalIds`: one id per connected system, so an adapter never has to guess.
- `bindings`: links into OIP (`partId`, `tag` with controller, `productMark`) or into our three.js scene.
- `ext`: namespaced extension data. Each namespace registers a JSON Schema, so new fields from a market solution
  are added without changing the core model, and are validated.
- Core schema changes go through a version (`smartfactory/v1` → `v2`) with a migration, as OIP does for its own files.

### 5.2 MES entities (ISA-95 / B2MML names)

| Entity | Key fields | Example from our scene |
|---|---|---|
| `Site` › `Area` › `ProductionLine` › `WorkCenter` › `WorkUnit` | equipment hierarchy | Engine line › Station 1..7; Nacelle line › N1..N4 |
| `ProductDefinition` | product id, revision, BOM, routing | LEAP-1A engine |
| `Operation` (process segment) | sequence, work unit, standard time, required materials and tooling, tasks | `stations.json` entries (tasks, operators, takt, tooling) |
| `WorkOrder` / `JobOrder` | quantity, due date, status | "Build 8 engines" |
| `SerializedUnit` / `MaterialLot` | serial / lot, product, current operation, status | the AGV's engine `DEMO-ESN-…`, build state |
| `GenealogyLink` | parent serial ← component serial / lot | engine ESN ← fan cowl S/N |
| `OperationEvent` | unit, operation, work unit, start/complete, time, operator | AGV arrives / parts installed / AGV leaves |
| `QualityResult` | characteristic, value, limits, result | inspection at station 7 |
| `Personnel` | person / role, skills | the mannequin operators |
| `Document` | type, URL, revision | inspection booklet links |
| `DataCollectionPlan` / `Parameter` | parameters to record at an operation (type, unit, limits, required), how (manual, signal, camera) | torque values, gap and step checks at station 6 |
| `DataCollectionRecord` | unit, parameter, value, source (operator / signal / vision), confirmed by, time | recorded torque, scanned serial |
| `Nonconformance` | unit, operation, NC code, description, images, disposition | dent found on a fan cowl |
| `GoodsReceipt` | supplier document (PO, inbound delivery), material, quantity, batch / serials, handling unit, status, posted document id | incoming nacelle panels at N1, HP core modules at the incoming buffer |

### 5.3 Asset entities (Asset Administration Shell style)

| Entity | Key fields | Example |
|---|---|---|
| `Asset` | `assetId`, `partNumber`, `serialNumber`, manufacturer, status | `components.json` entries (fan cowl, combustor, ...) |
| `Submodel` (by name) | `Nameplate`, `Maintenance` (last / next inspection), `Documentation` | inspection dates, booklet link |

These map one-to-one onto AAS submodels, so an adapter can publish them to an AAS server (for example Eclipse
BaSyx) without reshaping.

### 5.4 OT entities

| Entity | Key fields |
|---|---|
| `Signal` | `id`, controller, tag / NodeId / address, data type (IEC), direction, unit, binding to equipment |
| `SignalValue` | signal id, value, quality (`good` / `stale` / `offline`), source time, sim time |
| `EquipmentState` | work unit, state (`idle`, `running`, `blocked`, `starved`, `fault`), reason, since |
| `Counter` | work unit, good / reject counts (from sensors, scanners) |
| `Command` | target signal, value, requested by, correlation id (for MES → OT writes) |

### 5.5 Mapping signals to MES events

MES transactions are produced by **rules** over OT signals, stored in the model, so they can be changed per line:

```json
{
  "id": "rule.st6.complete",
  "when": { "signal": "Line1::ST6_Done", "edge": "rising" },
  "emit": { "type": "OperationEvent", "operation": "op.nacelle-fit", "phase": "complete",
            "unitFrom": { "productMark": "esn" } }
}
```

---

## 6. Interfaces (ports)

Each port is a small TypeScript interface with an in-memory and a mock implementation first, then real adapters.

```ts
// OT port: implemented by the OIP adapter (MQTT, OPC UA or live link) and later by real PLC / SCADA adapters
interface OtPort {
  listSignals(): Promise<Signal[]>
  subscribe(signalIds: string[], onValue: (v: SignalValue) => void): Unsubscribe
  write(cmd: Command): Promise<CommandResult>
  status(): Promise<'online' | 'offline' | 'stopped'>
}

// MES port: implemented once per MES product
interface MesPort {
  getWorkOrders(filter: WorkOrderFilter): Promise<WorkOrder[]>
  getOperations(productId: string): Promise<Operation[]>
  reportEvent(e: OperationEvent): Promise<Ack>
  reportQuality(r: QualityResult): Promise<Ack>
  linkGenealogy(link: GenealogyLink): Promise<Ack>
  onDispatch(handler: (job: JobOrder) => void): Unsubscribe     // MES → shop floor
  getDataCollectionPlan(unit: string, operation: string): Promise<DataCollectionPlan>
  recordData(records: DataCollectionRecord[]): Promise<Ack>
  logNonconformance(nc: Nonconformance): Promise<Ack>
  getExpectedReceipts(filter: ReceiptFilter): Promise<GoodsReceipt[]>         // open POs / inbound deliveries
  postGoodsReceipt(gr: GoodsReceipt): Promise<Ack & { documentId?: string }>
}

// Vision port: implemented by a camera / computer-vision service at the edge
interface VisionPort {
  capture(station: string, purpose: VisionPurpose): Promise<VisionObservation>  // codes, text, counts, defects
  onObservation(station: string, handler: (o: VisionObservation) => void): Unsubscribe
}

// Asset port: AAS server, CMMS, or our JSON files
interface AssetPort {
  getAsset(id: string): Promise<Asset>
  getSubmodel(assetId: string, name: string): Promise<Submodel>
  updateSubmodel(assetId: string, name: string, patch: object): Promise<Ack>
}
```

### 6.1 Event envelope

All events on the bus use one envelope (CloudEvents-style), so any system can route them without knowing the payload:

```json
{ "specversion": "1.0", "type": "smartfactory.operation.complete", "source": "oip/line1",
  "id": "8f1c…", "time": "2026-12-01T10:15:00Z", "simtime": 1234.5,
  "subject": "eq.line1.st6", "data": { "unit": "DEMO-ESN-560102", "operation": "op.nacelle-fit" } }
```

### 6.2 Unified Namespace topics (MQTT)

ISA-95 hierarchy first, then the kind of data:

```
<site>/<area>/<line>/<workunit>/ot/<signal>          live values (from the OIP MQTT publisher, renamed)
<site>/<area>/<line>/<workunit>/state                EquipmentState
<site>/<area>/<line>/<workunit>/events/<type>        OperationEvent, QualityResult
<site>/<area>/<line>/mes/workorders/<id>             WorkOrder snapshots
<site>/<area>/<line>/cmd/<signal>                    Command requests (bridged to OIP's set/ topic)
```

A small bridge maps OIP's own topics (`oip/tags/Main/Start`, `oip/set/...`) onto this tree using the bindings, so
OIP itself is not changed.

---

## 7. Operator UI (station screen)

Three front ends share the canonical model and the event bus:

| Front end | Who | Purpose |
|---|---|---|
| OIP editor | engineers | build and simulate lines, PLC programs |
| three.js scene (this repository) | managers, planners, engineers | 3D overview of lines and AGVs, part and station data |
| **Operator UI** (new) | operators at a station or goods-receipt desk | the work itself: identify, follow instructions, record, confirm |

The operator UI is a web app for a tablet or a station PC, signed in per operator and bound to one work unit.
It talks only to the ports (`MesPort`, `VisionPort`, `OtPort`), never to a market system directly, so it works
the same whatever MES is behind it.

**Screens (first version):**

1. **Station queue**: the units waiting, in work and done at this station, from `MesPort` and `OperationEvent`s.
2. **Identify**: scan or photograph the unit's label; the camera proposes the serial number, the operator
   confirms.
3. **Work instructions**: the operation's tasks and documents (our `stations.json` tasks, inspection booklets), with
   an optional 3D view of the part from the three.js scene.
4. **Data collection**: the operation's `DataCollectionPlan`, each parameter filled by the operator, from a PLC
   signal, or proposed by the camera, then confirmed.
5. **Nonconformance**: photo, NC code, description; logged against the unit.
6. **Start / complete**: report the operation; machine signals can do it automatically (section 5.5 rules).
7. **Goods receipt** (receiving desk): expected deliveries, camera-assisted check, post (section 8).

The operator always has the last word: anything proposed by a signal or the camera is shown as a suggestion with its
source and confidence, and is recorded as confirmed by that operator.

---

## 8. Computer vision assistance

### 8.1 Use cases

| Where | What the camera does | What the operator does |
|---|---|---|
| Goods receipt | reads labels: barcodes, DataMatrix / QR, and printed text (OCR) for PO number, material, batch, serial, quantity | checks the proposal against the expected delivery, corrects, confirms |
| Goods receipt | counts packages or parts; flags visible damage | confirms count; records damage as a nonconformance |
| Identification at a station | reads the unit's serial number or label | confirms |
| Data collection | reads values on displays or gauges; checks that a component is present and fitted | confirms or enters the value |
| Visual inspection | detects surface defects (dents, scratches), missing fasteners | accepts, or logs a nonconformance with the image |

### 8.2 Flow (human in the loop)

```
camera ─► edge CV service ─► VisionObservation ─► operator UI ─► operator confirms ─► record / post
            (models,            (values,            (shows proposal,      (confirmed value,       (MesPort:
             no cloud            confidence,         source, image,        who, when)              recordData,
             needed)             bounding boxes)     mismatches)                                   postGoodsReceipt)
```

- Images are processed at the edge (on the station PC or a small edge device), so pictures do not need to leave the
  plant.
- A proposal below a confidence threshold, or one that does not match the expected data (wrong PO, unknown serial,
  count differs), is highlighted and needs an explicit correction.
- Every observation keeps the model name and version, so results can be traced and models improved from the
  operator's corrections.

### 8.3 Data model additions

```json
{
  "id": "obs-2026-12-01-0042",
  "kind": "VisionObservation",
  "station": "eq.receiving.desk1",
  "purpose": "goodsReceipt.label",
  "image": { "uri": "edge://desk1/2026-12-01/0042.jpg", "retention": "P30D" },
  "model": { "name": "label-reader", "version": "1.3.0" },
  "detections": [
    { "field": "purchaseOrder", "value": "4500012345", "confidence": 0.97, "box": [120, 40, 380, 90], "method": "ocr" },
    { "field": "batch", "value": "B2611-07", "confidence": 0.88, "method": "datamatrix" },
    { "field": "quantity", "value": 12, "confidence": 0.74, "method": "count" }
  ],
  "confirmation": { "by": "operator:042", "at": "2026-12-01T10:15:30Z",
                    "corrected": { "quantity": 11 } }
}
```

`DataCollectionRecord` and `GoodsReceipt` reference the observation they came from, so every recorded value can be
traced back to its image and to the operator who confirmed it.

### 8.4 Points to settle

- **People in images**: cameras should point at goods and parts, not at employees; images should be cropped or
  blurred where people appear, with a defined retention period. Employee-facing cameras usually need agreement from
  employee representatives and a data-protection review (for example under the GDPR in the EU).
- **Label formats**: which suppliers' labels to read first (GS1 barcodes, aerospace part markings, supplier-specific
  labels), since this decides which models are needed.
- **Hardware**: fixed cameras at receiving desks and stations, or tablet cameras.

---

## 9. SAP data model mapping

"SAP manufacturing intelligence" covers several SAP products. The mapping below is based on public SAP help pages,
learning material and support notes; it must be checked against your SAP release before building an adapter.

| SAP product | Role |
|---|---|
| **SAP Digital Manufacturing (DM)** | current cloud MES (successor of SAP ME), with its Insights analytics (OEE) and AI visual inspection |
| **SAP ME** (Manufacturing Execution) | on-premise MES, same core concepts (SFC, routing, data collection), OData services |
| **SAP MII** (Manufacturing Integration and Intelligence) with **PCo** (Plant Connectivity) | plant integration and dashboards: a tag catalog over plant data servers, PCo connects OPC UA / historians |
| **SAP S/4HANA** | ERP: production orders, purchase orders, goods movements (goods receipt) |

### 9.1 MES (SAP DM / SAP ME)

| SAP concept | Canonical entity | Notes |
|---|---|---|
| Plant | `Site` | |
| Work center (categories such as cell, line, cell group) | `WorkCenter` / `ProductionLine` | |
| Resource, resource type | `WorkUnit` | a resource belongs to one work center |
| Material | `ProductDefinition` | |
| Production order (from S/4HANA) | `WorkOrder` | releasing an order creates its SFCs |
| **SFC** (shop floor control number, one per unit or lot) | `SerializedUnit` | our engine ESN on its AGV |
| Routing, routing step, operation, operation activity | `Operation` (with sequence) | any-order groups and rework loops exist in SAP routings |
| SFC start / complete | `OperationEvent` | |
| Data collection group, data collection parameter | `DataCollectionPlan`, `Parameter` | values logged against SFCs |
| Assembly of components into an SFC | `GenealogyLink` | |
| Nonconformance (NC code) | `Nonconformance` | DM can log NC codes directly from visual inspection |
| Visual inspection results | `VisionObservation` + `QualityResult` | |
| Production Operator Dashboard (POD) | the operator UI (section 7) | our operator UI plays the same role for non-SAP sites |
| Insights entities (material, order, plant, SFC, resource, OEE, data collection) | analytics over the same entities | OEE from availability, performance, quality |

SAP DM exposes REST APIs per object (for example orders, resources and work centers, and SFC completion), so a
`MesPort` adapter for SAP DM maps the port operations onto those.

### 9.2 Plant data (SAP MII / PCo)

| SAP concept | Canonical entity |
|---|---|
| Plant information catalog: groups and tags | `Signal` (grouped by work unit) |
| Tag query (current, history, statistics), PCo notifications | `OtPort.subscribe`, history from a historian |
| PCo agents (OPC UA, OPC DA / HDA, historians) | alternative `OtPort` transport: PCo could read OIP's OPC UA server |

### 9.3 Goods receipt (S/4HANA)

| SAP concept | Canonical field |
|---|---|
| Material document (API `API_MATERIAL_DOCUMENT_SRV`) | posted `GoodsReceipt.documentId` |
| Goods movement code `01` (goods receipt for purchase order), movement type `101` | `GoodsReceipt` against a PO |
| Reference document type `B` (purchase order) or `F` (production order) | `GoodsReceipt.source` |
| Material document item with purchase order, material, quantity, batch, plant / storage location | `GoodsReceipt` lines |

Support notes report that the reference type must match the movement (a receipt without a PO fails with type `B`),
and that serial numbers depend on the movement type's configuration; the adapter should validate before posting.

---

## 10. Adapters for market solutions

The ports are designed so each product needs only an adapter. The integration styles below are typical for these
categories; **each product's actual API and licensing must be checked before building its adapter.**

| Category | Examples | Typical integration | Port |
|---|---|---|---|
| MES | SAP Digital Manufacturing / SAP ME (section 9), DELMIA Apriso, Siemens Opcenter, AVEVA MES | REST / OData / SOAP web services, ISA-95 B2MML messages | `MesPort` |
| Plant integration | SAP MII / PCo | tag catalog, OPC UA via PCo | `OtPort` |
| Computer vision | edge CV service (own models), SAP DM visual inspection | camera at the edge, REST | `VisionPort` |
| ERP | SAP S/4HANA, Oracle | OData / REST, IDoc, production orders, confirmations, goods receipts | `MesPort` (orders, receipts) |
| SCADA / IIoT | Ignition, AVEVA, WinCC, FactoryTalk | OPC UA, MQTT (Sparkplug B) | `OtPort` |
| Historian | AVEVA PI, InfluxDB, TimescaleDB | MQTT, OPC UA, REST | `OtPort` (subscribe) |
| Digital twin / assets | Eclipse BaSyx, AAS servers | AAS REST API, AASX | `AssetPort` |
| PLCs | Siemens, Rockwell, Beckhoff, Mitsubishi | already in OIP (S7, EtherNet/IP, ADS, SLMP, Modbus, OPC UA) | via OIP |

Suggested first adapters: **OIP over MQTT** (works in the browser), a **mock MES** (JSON files, our current sample
data), then **one real MES** of your choice (the repository has DELMIA Apriso notes on another branch).

---

## 11. Risks and limits

- **OIP is in early development**: its scene, part SDK and PLC formats can change. Keeping our model outside OIP and
  binding by id limits the impact.
- **Part ids**: `pt_*` ids are stable in a saved file, but copying parts creates new ids. Bindings should also store
  the part name as a fallback, and a validation step should report broken bindings.
- **MQTT publisher**: QoS 0, default controller only, no `mqtts://`, plain-text values. Fine for a demo and a local
  network; production needs a secured broker in front.
- **OPC UA server and live link are desktop-only**, so a browser deployment depends on MQTT over WebSocket.
- **Product codes reach the PLC as numbers only**: alphanumeric serial numbers need either a numeric mapping table
  in our layer or a small OIP part change.
- **Computer vision accuracy**: proposals can be wrong; the design keeps the operator's confirmation mandatory and
  records the model version, so errors are visible and correctable.
- **Simulation time vs wall time**: events carry both, so an MES sees realistic durations while a test can run faster.

---

## 12. Decisions needed before building

1. **Which market solutions first?** (MES product, ERP, SCADA / historian, AAS server)
2. **Deployment**: browser only (MQTT over WebSocket) or desktop app (adds OPC UA server and live link)?
3. **Standards**: confirm ISA-95 / B2MML naming for MES and AAS for asset data.
4. **Where the canonical data lives**: JSON files in the project (simple, versioned in git) or a database / service.
5. ~~Which 3D front end~~: **decided**: keep OIP's editor and our three.js scene, and add an operator UI.
6. **SAP scope**: SAP Digital Manufacturing (cloud) or SAP ME (on-premise)? Is SAP MII / PCo in use? Which S/4HANA
   release for goods receipts?
7. **Computer vision**: first use case (goods-receipt labels is the most contained), label formats, camera hardware,
   and the data-protection rules for images.

Proposed build order once decided: canonical schema and validator → OIP MQTT adapter and UNS bridge → mock MES
adapter with signal-to-event rules on the LEAP line → operator UI on the mock MES → camera-assisted goods receipt
(proposal and confirmation) → first real adapter (for example SAP DM / S/4HANA).

---

## Sources (SAP)

- SAP Learning: [Explaining the life cycle of production orders in SAP Digital Manufacturing](https://learning.sap.com/learning-journeys/executing-processes-for-discrete-industries-in-sap-digital-manufacturing/explaining-the-life-cycle-of-production-orders_cbc18198-d2f0-47ca-8e48-e5d60b20ac61)
- SAP Learning: [Creating routings](https://learning.sap.com/courses/configuring-sap-digital-manufacturing-for-execution-basic-data-and-configuration/creating-routings)
- SAP Learning: [Scheduling operation activities](https://learning.sap.com/courses/discovering-resource-orchestration-in-sap-digital-manufacturing/scheduling-operation-activities)
- SAP Learning: [Creating data collection concepts](https://learning.sap.com/courses/analyzing-manufacturing-data-in-sap-digital-manufacturing-ko/creating-a-data-collection-concept), [Describing SAP Digital Manufacturing for insights](https://learning.sap.com/courses/analyzing-manufacturing-data-in-sap-digital-manufacturing-jp/describing-sap-digital-manufacturing-for-insights), [Calculating the OEE](https://learning.sap.com/courses/analyzing-manufacturing-data-in-sap-digital-manufacturing/oee-calculation-in-dm)
- SAP Help: [SAP ME work centers and resources](https://help.sap.com/saphelp_me60/helpdata/en/51/18ad9781da493898de247514d68297/content.htm), [SAP ME OData Services Guide 15.1](https://help.sap.com/doc/3f4d90ee66f443a3a59361cffec6d855/15.2/en-US/OData_Services_Guide_SAP_ME_151E.PDF)
- SAP support notes on SAP DM APIs: [KBA 3766474](https://userapps.support.sap.com/sap/support/knowledge/en/3766474), [KBA 3594902](https://userapps.support.sap.com/sap/support/knowledge/en/3594902), [KBA 3549092](https://userapps.support.sap.com/sap/support/knowledge/en/3549092)
- SAP Help: [SAP MII plant information catalog](https://help.sap.com/saphelp_mii140sp04/helpdata/en/09/18e9327e6d4e80bc246217b5072d54/content.htm), [SAP MII 15.0 tag catalog](https://help.sap.com/saphelp_mii150sp04/helpdata/EN/36/149d3f9f874b579c8ac935299f089e/content.htm); SAPinsider: [Real-time integration with SAP MII](https://sapinsider.org/enable-real-time-integration-with-manufacturing-automation-using-sap-mii/)
- SAP support notes on the material document API: [KBA 3267640](https://userapps.support.sap.com/sap/support/knowledge/en/3267640), [KBA 3333223](https://userapps.support.sap.com/sap/support/knowledge/en/3333223), [KBA 3352378](https://userapps.support.sap.com/sap/support/knowledge/en/3352378)
- SAP: [Identify nonconformance early in the manufacturing process](https://www.sap.com/use-cases/identify-nonconformance-early-in-the-manufacturing-process); SAP Community: [End-to-end visual inspection process in SAP Digital Manufacturing](https://answers.sap.com/t5/product-lifecycle-management-blogs-by-sap/end-to-end-visual-inspection-process-in-sap-digital-manufacturing/ba-p/13692763)
