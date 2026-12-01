# DELMIA Apriso Development – Learning Notes (Process Builder, 2022-era)

> **How to read this document**
> Every statement is tagged with where it comes from:
> - **[S1]–[S6]** = taken from a web source listed at the bottom (via search-engine excerpts – the
>   pages themselves could not be opened from this environment, so details are partial).
> - **[GK]** = general Apriso knowledge, *not verified against official 2022 documentation*.
>   Check these against your Process Builder Help before relying on them.
> - **[TODO]** = open point to verify on your own Apriso installation.
>
> The Tencent article requested (`cloud.tencent.com/developer/article/2322002`) is most likely
> **Part 1** of the Chinese series *"Apriso 开发葵花宝典"* ("Apriso Development Bible");
> Parts 2 and 3 are articles 2322003 and 2322004. Part 1's content could not be retrieved.

---

## 1. Platform overview

| Concept | Notes |
|---|---|
| DELMIA Apriso | Dassault Systèmes' Manufacturing Operations Management (MOM/MES) platform. [S6] |
| FlexNet | The historic name of the Apriso platform architecture ("Apriso FlexNet"). [S4] **This is probably where the word "Flex" in "data-flex binding" comes from.** [GK] |
| Process Builder | The built-in IDE (low-code) used to build and customise Apriso business logic and screens. Mainstream MES products ship their own IDE for customer-side development. [S4][S5] |
| Portal | The default client application through which users run Apriso screens. [S3] |
| `[Apriso]` placeholder | Resolves to the Apriso **WebSite\Portal** directory on the server – used to reference files (scripts, images, CSS) from screens. [S3] |
| GPM (Global Process Manager) | Packaging/deployment of Process Builder content between environments. [GK] |

---

## 2. Process Builder building blocks [GK]

```
Process  ──►  Operation(s)  ──►  Step(s)  ──►  Function(s)
                   │
                   └─► Screen(s)  (UI: views, controls, actions)
```

- **Business Components**: Processes, Operations, Screens, Functions, Business Controls,
  Screen Flows. [S2 lists Business Controls, Processes, Operations, Screen Flows]
- **Operation** – the unit of business logic; made of Steps executed in sequence/branches.
- **Step** – container of one or more Functions plus routing (next step, error step).
- **Function types** – Standard (built-in library), **C#** (custom code), **SQL** (query/DML),
  Composite, and calls to other Operations.
- **Inputs / Outputs** – each Function, Step, Operation and Screen declares typed inputs and
  outputs. Outputs can be **single values or lists** (lists feed grids / dropdowns).
- **Entity Explorer** – tree of all available data (inputs, outputs, session variables,
  constants). **Dragging a function output from one step onto a function in another step
  automatically creates a session variable** to carry the value. [S5]

### 2.1 Data binding – how data flows in a screen [GK + S5]

1. Screen **inputs** are filled from the calling context (previous screen / operation / URL).
2. Controls (textbox, dropdown, grid…) are **bound** to screen inputs/outputs or session
   variables.
3. When the user submits, an **Action** runs an Operation; control values are mapped to the
   Operation **inputs**.
4. Operation **outputs** are mapped back to screen variables → controls refresh.
5. Values that must survive across steps/screens go through **session variables**
   (auto-created by the Entity Explorer drag-and-drop, see above). [S5]
6. **Formulas / user formulas** can be used to compute a bound value instead of a direct
   mapping. [S1 mentions "User formula" settings in the debugger]

> [TODO] Confirm in your 2022 help what your team calls "data-flex binding" – it may be the
> standard control ↔ variable binding above, or a project-specific convention.

---

## 3. Screens & Actions

### 3.1 Action priority (what runs when a screen is submitted) [S1]

Process Builder has several sources of actions and evaluates them **in a fixed order**.
After a screen is submitted it checks, in sequence:

1. Navigation path
2. Actions of the screen views (including pop-up views)
3. *Go To Screen* external outputs
4. Header view actions
5. Header search-box event
6. The screen's **default Action**
7. If none of the above apply → the screen is simply **refreshed**.

> Practical consequence: if "my button does nothing" or the "wrong" logic fires, check
> whether a higher-priority action source is intercepting the submit.

### 3.2 Action chains – *Next Action* [S1]

- Split multi-step back-end validation/processing into **small, standard, reusable
  operations**.
- Chain them with **Next Action** to control execution order and timing.
- Benefit: each small operation can be reused across screens.

---

## 4. HTML layout & JavaScript in screens

### 4.1 Where code lives
- Asynchronous/interactive behaviour is built with the **HTML Layout Editor**. [S2-zh: BorgWarner article]
- JavaScript is written in the editor's **JavaScript panel**. [same]
- **Controls are accessed by CSS class, not by ID** (IDs are generated by the framework). [same]
- Apriso provides **special custom attributes** usable in the HTML Layout Editor and the
  HTML tab of the HTML editor (full list in Process Builder Help). [S3]

### 4.2 Client-side objects mentioned in the series [S3]

| Object / property | Purpose |
|---|---|
| `$Context` | Client-side access to the screen context (data of the current screen). |
| AJAX calls | Call back-end operations asynchronously from JS. |
| `$View.isUnloading` | True while the view is being unloaded – check it to **stop AJAX callbacks** from running on a dead view. |
| `View.hasChanges` | Indicates unsaved changes – use it to **warn the user before losing data**. |
| `[Apriso]` placeholder | Points to the WebSite\Portal folder – reference your own JS/CSS files with it. |

Example pattern (illustrative, [GK] – adapt names to your help file):

```javascript
// Guard AJAX callbacks against an unloading view
function onDataLoaded(result) {
  if ($View.isUnloading) { return; }   // view is closing – ignore late response
  // ... update controls (select them by class, not id)
  $(".myGridContainer").show();
}
```

### 4.3 Using third-party JS libraries (e.g. AG Grid) [GK]
- Copy the library into a custom folder under WebSite\Portal and reference it through the
  `[Apriso]` placeholder (keep it out of standard folders – upgrades overwrite them).
- Put a container element with a **class** in the HTML layout, load the script from the
  JavaScript panel, then build the grid from list outputs bound to the screen.
- See the `AprisoAgGrid` helper drafted earlier in this project.

---

## 5. Debugging Process Builder [S1]

Topics covered by *Part 2 – Debugging*:

| Topic | What to know |
|---|---|
| Server mode vs client mode | Pages render differently in each mode, so the **debug view and debug tree differ**. Know which mode your screen runs in. |
| Debug tree | Shows the executed actions/operations/steps. |
| Session variables tab | Inspect current session variable values while debugging. |
| Search box | Find items inside the debug tree. |
| User formula | Settings for evaluating formulas in the debugger. |
| AJAX debugging | Debug asynchronous calls made from screens. |
| Getting the SQL | Retrieve the actual SQL statement executed by a SQL function. |
| Developer Tools view | Browser dev-tools integration. |
| JavaScript debugging | Debug the screen's JS (browser debugger). |

Extra recommendation: in asynchronous scenarios, **add logging at key back-end points**
so problems can be traced afterwards. [S2-zh: BorgWarner article]

---

## 6. Functions – coding notes [GK]

### 6.1 SQL functions
- Write a parameterised query; parameters map to function inputs, result columns map to
  outputs (single row → single values, multiple rows → **list outputs**).
- Use the debugger's "get SQL" feature (section 5) to see the final statement.

### 6.2 C# functions
- Inputs/outputs are declared on the function and accessed in code; keep logic small and
  reusable (same philosophy as Next Action chains).
- Raise business errors through the framework so the Operation's error routing applies,
  rather than letting raw exceptions escape.

> [TODO] Copy the exact C# function template/signature from your 2022 installation here.

---

## 7. Best-practice checklist

- [ ] Small, reusable operations chained with **Next Action**. [S1]
- [ ] Understand **action priority** before adding buttons/default actions. [S1]
- [ ] Select controls by **class**, not id, in JS. [S2-zh]
- [ ] Guard async callbacks with **`$View.isUnloading`**. [S3]
- [ ] Use **`View.hasChanges`** to protect unsaved data. [S3]
- [ ] Use the **Entity Explorer** drag-and-drop to create session variables. [S5]
- [ ] Add **logging** at key back-end points for async flows. [S2-zh]
- [ ] Custom files under a **custom folder** in WebSite\Portal, referenced via `[Apriso]`. [S3][GK]
- [ ] Package changes with GPM; never hand-edit production. [GK]

---

## 8. Open items / to verify

1. Content of Part 1 (article 2322002) – not retrievable; network access to
   `cloud.tencent.com` was not granted.
2. Exact meaning of "data-flex binding" in your team's vocabulary.
3. Exact names/signatures of `$Context`, AJAX helper and custom HTML attributes in **2022**.
4. C# / SQL function templates for 2022.

---

## Sources

- [S1] Apriso开发葵花宝典之二 Process Builder调试篇 (Part 2 – Debugging) – https://cloud.tencent.com/developer/article/2322003
- [S2] DELMIA Apriso 2023 End-user Documentation (3DS) – https://www.3ds.com/support/documentation/resource-library/single/delmia-apriso-2023-end-user-documentation/
- [S2-zh] 「智」造未来｜DELMIA Apriso Process Builder在博格华纳项目中的应用 – https://www.zaoche168.com/detail/_01-ABC00000000000337124.shtml
- [S3] Apriso 开发葵花宝典之三 Process builder HTML 篇 (Part 3 – HTML) – https://cloud.tencent.com/developer/article/2322004
- [S4] Apriso FlexNet平台介绍 – https://zhuanlan.zhihu.com/p/37945592 / https://cloud.tencent.com/developer/news/240140
- [S5] Increase control with DELMIA Apriso Process Builder (Andea) – https://www.andea.com/resources/blog/process-builder-in-delmia-apriso-how-its-key-features-increase-your-control-of-manufacturing-processes-at-decreased-cost/
- [S6] DELMIA Apriso product page – https://www.3ds.com/products/delmia/apriso
- Requested but not retrieved: https://cloud.tencent.com/developer/article/2322002 (likely Part 1 of the series)
