# Instructions for working on this project

Read this before any action, plan or answer about the project. It is the owner's standing guidance.

## The project

- **This is a personal project**, built and owned by one person. It is not a company project.
  - Don't mention "your company", "your organisation", company IT, business stakeholders, a company Keycloak,
    corporate gateways or similar.
  - The owner decides everything. There is no one else to "check with".
- **What it is:** a three.js "Smart Factory" for LEAP engine assembly with MES/OT integration. Built with React
  Three Fiber, Vite and a small Node server.
  - Production lines: LEAP-1A engine, LEAP-1A nacelle (feeder line), LEAP-1B engine.
  - Mock MES orders, live tags (simulated or MQTT), 3D XML import.
- **All data is sample data.** The lines, routings and part numbers are illustrative, not CFM's or anyone's real
  process.

## How to work

- **Every session is a separate project.** Its data, plans and goals are separate from those of other sessions.
  - Work only with what the owner says in the current session.
  - Don't bring in lines, work centres, routings, data, plans or goals from other sessions or from other parts of the
    repository unless the owner asks for them.
  - Keep one subject per session; don't mix subjects in a plan, a list of decisions or a change.
- **Suggest an execution plan and ask for the owner's decisions before doing the work.**
  - For each request, first propose the plan: the steps, the files affected, and the choices to make.
  - Give a recommendation for each choice, with the options, and ask the owner to decide.
  - Start the work only once the owner has approved the plan and made the decisions.
- **When the owner asks for a plan, answers or "no changes", change nothing:** no edits, no commits, no publishing.
- **Pending decisions stay on hold** until the owner settles them (see "Open decisions" below). Don't implement a
  choice that is still open.
- **Git:**
  - Work on the session's development branch.
  - Don't create git tags.
  - Don't put model names or identifiers in commits or files.
  - Never commit secrets: the MQTT password is never stored, keys go in a git-ignored `.env`.
- **After a change:**
  1. Build it.
  2. Test it in the browser (Playwright, headless) and check for page errors.
  3. Update `README.md` and the **Unreleased** section of `CHANGELOG.md`.
  4. Commit and push.
  5. Republish the published page (the artifact) when the app changed.
- **Data layer:**
  - The database is the source of truth for the site, lines, work centres, equipment and people. The files are for
    the first start and for export: run `npm run export:factory` before committing data changes and before
    republishing the published page.
  - Keep it consistent: new tables follow `server/db.mjs` (rows deactivated, not deleted; `active`, `created_at`,
    `updated_at`, `removed_at`; references registered so a row in use can't be removed; changes audited; the shared
    API router and file format), and the server checks every write.
- **Data files:**
  - Keep the files in `public/factory/` in the app's own format (one asset instance per line).
  - Instance ids must stay unique across the site and all lines.

## Where things are

| What | Where |
|---|---|
| Data layer (shared) | `server/db.mjs`: one database (`data/factory.db`), API router, audit log, reference checks, file format |
| Lines, work centres, equipment (source of truth) | Database tables `production_lines`, `work_centers`, `equipment`, `site_settings`, `server/factoryDb.mjs` |
| Employees, roles, qualifications (source of truth) | Database tables `employees`, `departments`, `shifts`, `crews`, `job_roles`, `employee_roles`, `qualification_types`, `employee_qualifications`, `inspection_stamps`, `work_center_requirements`, `server/peopleDb.mjs`; shared logic `src/people/peopleModel.js` |
| Who changed what | Database table `audit_log` |
| Site, line and people files (first start, export) | `public/factory/site.json`, `lines/`, `people.json`; `npm run export:factory` writes them from the database |
| Catalog, 3D models | `public/factory/packages/`, `models/` (files) |
| Server for saving files | `server/factoryRepo.mjs`, `server/configFile.mjs` |
| User preferences | Database table `personalization` (`data/factory.db`, SQLite), `server/personalization.mjs` |
| Browser storage | One IndexedDB store (`smart-factory`), cleared at each new browser session |
| Line simulations | `src/sim/` (pulse line, feeder line, shared schedule) |
| Mock MES and tags | `src/state/` |

## Security plan (Keycloak) — planning only, nothing built yet

### Decided

| Topic | Decision |
|---|---|
| Identity server | **Own Keycloak**, run in Docker; a realm export in the repository, no secrets in it |
| Hosting | Local first; for the internet, a small server with HTTPS in front |
| Sign-in | **Through the app's own server**: login tokens stay on the server, the browser has a session cookie only |
| Model | Fine-grained **permissions** bundled into **job roles**; job roles and **line / work-centre access** are assignments in the app's database (`employee_roles`, with dates). Keycloak only signs people in (decision A) |
| Enforcement | The server checks every request; the UI only hides what a role can't use |
| Administrator | The owner: Factory configuration (MQTT) and Keycloak setup |
| Published page | Stays an open demo with sample data and no login |

### Job roles

| Role | Main job | Scope |
|---|---|---|
| Operator | Carries out operations at a work centre | Own work centre(s), own line |
| Quality inspector | Inspects, records results, signs off | Own line(s) |
| Production line supervisor | Runs the shift: flow, people, problems | Own line(s) |
| Production line manager | Line performance, planning, priorities | Lines managed |
| Manufacturing engineer | Process, routing, layout, equipment, AFP programs | Lines supported |
| Quality engineer | Inspection plans, nonconformance decisions, quality analysis | Lines supported |
| Administrator (technical) | Factory configuration, Keycloak | Everything |

### Permissions (proposed)

**Viewing:**
- **3D factory, live tags and work-centre data:** all roles.
- **Orders, product data, inspection data:** all roles. Operators see only their own station or operations.
- **AFP program listing:** manufacturing and quality engineers, and AFP operators.
- **Line performance figures:** supervisor, manager, both engineers.
- **Audit log:** manager, both engineers.

**Doing:**
- **Run or hold the line:** supervisor, manager.
- **Edit layout** (import 3D models, place or remove equipment) and **delete packages:** manufacturing engineer.
- **Edit catalog** (packages, routing, ply book): the manufacturing engineer proposes; the quality engineer
  approves (if the approval flow is kept, see open decisions).
- **Edit inspection plans:** quality engineer.
- **Factory configuration (MQTT):** administrator only.
- **Future MES actions:**

  | Action | Who |
  |---|---|
  | Confirm operations | operator, supervisor |
  | Record inspections | inspector |
  | Raise a nonconformance | operator, inspector, supervisor, quality engineer |
  | Decide on a nonconformance | quality engineer only |
  | Change order priority | manager |

**Aerospace-style rules to keep in mind:**
- An inspector doesn't inspect their own work.
- Whoever raises a nonconformance doesn't decide on it.
- Routing and ply book changes are approved before use.
- Qualifications and inspection stamps have expiry dates.

### Where user data lives

| Data | Where |
|---|---|
| Sign-in account | Keycloak (linked to an employee through `employees.account_id`) |
| Employees, organisation (departments, crews, shifts) | The app's database |
| Job roles and assigned lines / work centres | The app's database (`employee_roles`): several roles per person, per line or work centre, with dates |
| Qualifications, inspection stamps, work-centre requirements | The app's database (sample data; there is no separate MES or training system) |
| Preferences | `personalization` table, keyed by the account id |
| Who changed what | `audit_log` table in the app's database |

### People model decisions (settled)

| # | Decision |
|---|---|
| A | The app's database holds job roles and line / work-centre assignments; Keycloak only signs people in |
| B | One person can have several roles, different per line or work centre (closes former open decision 1) |
| C | Inspection stamps in their own table (unique stamp numbers, suspended or withdrawn) |
| D | Shifts and crews are in the data, as a filter only (open decision 5 still open) |
| E | Work-centre requirements are recorded and shown as warnings; blocking comes with the future MES actions |
| F | Audit log now, for the factory and the people |
| G | The fictional employees are on the published page (read-only, from `people.json`) |
| H | Linking the 3D operator figures to employees: later |
| I | Minimal personal fields (name, badge, number, dates); no email or phone |

### Open decisions

1. ~~Several roles per person, per line?~~ Settled: yes (people model decision B).
2. Do operators see the whole line, or only their own work centre?
3. Is the AFP program listing restricted to engineers and AFP operators?
4. Do routing and ply book changes need quality engineer approval (draft, then approved)?
5. Is shift a security limit or only a filter?
6. MQTT broker:
   - **Recommended:** EMQX, which checks Keycloak tokens itself.
   - **Simpler:** Mosquitto with a read-only account for the browser.
