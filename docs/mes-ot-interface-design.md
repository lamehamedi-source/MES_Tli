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
                                         │  3D views: OIP editor, our three.js scene (inspector panels)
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

## 7. Adapters for market solutions

The ports are designed so each product needs only an adapter. The integration styles below are typical for these
categories; **each product's actual API and licensing must be checked before building its adapter.**

| Category | Examples | Typical integration | Port |
|---|---|---|---|
| MES | DELMIA Apriso, Siemens Opcenter, SAP Digital Manufacturing, AVEVA MES | REST / SOAP web services, ISA-95 B2MML messages | `MesPort` |
| ERP | SAP S/4HANA, Oracle | OData / REST, IDoc, production orders and confirmations | `MesPort` (orders) |
| SCADA / IIoT | Ignition, AVEVA, WinCC, FactoryTalk | OPC UA, MQTT (Sparkplug B) | `OtPort` |
| Historian | AVEVA PI, InfluxDB, TimescaleDB | MQTT, OPC UA, REST | `OtPort` (subscribe) |
| Digital twin / assets | Eclipse BaSyx, AAS servers | AAS REST API, AASX | `AssetPort` |
| PLCs | Siemens, Rockwell, Beckhoff, Mitsubishi | already in OIP (S7, EtherNet/IP, ADS, SLMP, Modbus, OPC UA) | via OIP |

Suggested first adapters: **OIP over MQTT** (works in the browser), a **mock MES** (JSON files, our current sample
data), then **one real MES** of your choice (the repository has DELMIA Apriso notes on another branch).

---

## 8. Risks and limits

- **OIP is in early development**: its scene, part SDK and PLC formats can change. Keeping our model outside OIP and
  binding by id limits the impact.
- **Part ids**: `pt_*` ids are stable in a saved file, but copying parts creates new ids. Bindings should also store
  the part name as a fallback, and a validation step should report broken bindings.
- **MQTT publisher**: QoS 0, default controller only, no `mqtts://`, plain-text values. Fine for a demo and a local
  network; production needs a secured broker in front.
- **OPC UA server and live link are desktop-only**, so a browser deployment depends on MQTT over WebSocket.
- **Product codes reach the PLC as numbers only**: alphanumeric serial numbers need either a numeric mapping table
  in our layer or a small OIP part change.
- **Simulation time vs wall time**: events carry both, so an MES sees realistic durations while a test can run faster.

---

## 9. Decisions needed before building

1. **Which market solutions first?** (MES product, ERP, SCADA / historian, AAS server)
2. **Deployment**: browser only (MQTT over WebSocket) or desktop app (adds OPC UA server and live link)?
3. **Standards**: confirm ISA-95 / B2MML naming for MES and AAS for asset data.
4. **Where the canonical data lives**: JSON files in the project (simple, versioned in git) or a database / service.
5. **Which 3D front end**: OIP's editor, our three.js scene, or both (both can read the same canonical model).

Proposed build order once decided: canonical schema and validator → OIP MQTT adapter and UNS bridge → mock MES
adapter with signal-to-event rules on the LEAP line → first real adapter.
