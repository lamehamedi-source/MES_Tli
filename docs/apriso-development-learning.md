# DELMIA Apriso Development – Learning Notes (Process Builder, 2022/2023)

> **Sources & reliability**
> This document is a translated and organised summary of the Chinese article series
> *"Apriso 开发技巧葵花宝典"* ("Apriso development tips bible") by 陈捌华, published on Tencent Cloud
> Developer Community (2023-09-02; originally on WeChat 2023-05-16):
> - **[P1]** Part 1 – Process Builder tips – https://cloud.tencent.com/developer/article/2322002
> - **[P2]** Part 2 – Debugging – https://cloud.tencent.com/developer/article/2322003
> - **[P3]** Part 3 – HTML – https://cloud.tencent.com/developer/article/2322004
>
> Content is taken from the article text **and its screenshots**. Where I add my own explanation
> it is tagged **[GK]** (general knowledge, not verified against official docs).
> The articles' screenshots/paths refer to **DELMIA Apriso 2023**; behaviour should be the same or
> very close in 2022, but verify on your installation.
>
> **Official help (cited by the articles):** your own Apriso server hosts the Process Builder help:
> `http://[ServerName]/Apriso/Help/en-us/ProcessBuilder/index.htm` – e.g.
> `#UIKeyboardShortcuts1.htm` (shortcuts) and `#Custom_Attribute_Overview.htm` (HTML custom
> attributes). These pages are on your company network and were not readable from here.

---

## 1. What Process Builder is [P1]

Process Builder is the main business-process tool of DELMIA Apriso and the core application of the
Apriso MOM solution. It authors **user interfaces and business logic** using a *screen-flow* design
approach and entities such as **Projects, Screens, Layouts, Views and Operations (Functions)**.
Strong reuse support lets previously developed logic be reused quickly in new designs.

---

## 2. Data-flex binding – the `data-flx-*` HTML attributes ⭐ [P3]

This is the binding mechanism of the **HTML Layout Editor**. Every screen built with the HTML
Layout Editor contains a **Screen Interface** function; its inputs, outputs, business controls and
sub-operations are placed in the HTML with `data-flx-*` attributes.

### 2.1 Control tags – placing Screen Interface items in HTML

| Item on the Screen Interface | HTML in the HTML tab | What appears at runtime |
|---|---|---|
| **Input** (`InputToOutput1.Input1`) | `<div data-flx-input="InputToOutput1.Input1"/>` | Labelled input box "Input1" |
| **Output** (`InputToOutput1.Output1`) | `<div data-flx-output="InputToOutput1.Output1"/>` | Labelled display of the output value |
| **Business Control** (e.g. Grid) | `<div data-flx-bc="Grid"/>` | The full grid control (filters, rows, paging) |
| **Sub-Operation** | `<div data-flx-subop="Call_Help_SubOperation01"/>` | The sub-operation's own UI rendered inline |

Example from the screenshot – a grid plus its toolbar sub-operation:
```html
<div data-flx-bc="Grid"/>
<div data-flx-subop="Call_PortalGenerateGridButtonList"/>
```

### 2.2 Reading inputs, writing outputs, literals, conditionals

| Feature | HTML syntax | JavaScript | Snippet | Typical use |
|---|---|---|---|---|
| **Screen input** | `{InputName}` (single value) / `{InputName[i]}` (list item) | `$Context.inputs.InputName` | `in`+Tab | Show input values in the markup |
| **Screen output** | Only via `data-flx-bind`: `data-flx-bind="{ScreenInterfaceOutput}"` (single) / `data-flx-bind="{ScreenInterfaceOutput[i]}"` (list) | `$Context.outputs.OutputName` | `bind`+Tab | Send user-entered values back. **Several tags may bind to the same output.** |
| **Literal (translation)** | `{@LiteralName}` (wrapped in a `<span>`) / `{@LiteralName:text}` (plain text, for attributes) | `$Context.literals.LiteralName` | `lit`+Tab | Translated labels, e.g. `<input type="text" placeholder="{@InputSerial:text}"/>` |
| **Conditional** | `{?[condition]?[content if true]:[content if false]?}` | – | `if`+Tab | Conditional markup / styles |

Conditional examples [P3]:
```html
<div>{?Input1=='Online'?<b>online</b>:<b>offline</b>?}</div>

<p style="background-color:{?Status=='online'?green:red?}">
  <b>{?Status=='online'?online:offline?}</b></p>

{?Status=='online'?<div><img src="Resources/Images/Images/Status.Normal.png"></div>:<div><img src="Images/Status.Error.png"></div>?}

<div class="{?Input1==='AAA'?red:green?}"></div>
```

### 2.3 Custom attributes (full table from the article) [P3]

| Attribute | Syntax | Snippet | What it does | Typical use | Where allowed |
|---|---|---|---|---|---|
| **Iterate** | `<tag data-flx-iterate="i,ListA,ListB">…</tag>` | `itr`+Tab | Repeats the HTML block **including** the tag | Radio buttons, repeated elements | Only inside tags (must be a tag attribute) |
| **Iterate children** | `<tag data-flx-iterate-children="i,ListA,ListB">…</tag>` | `itrc`+Tab | Repeats only the **child nodes** | Combo-box options, siblings under one parent | Only inside tags |
| **Filter** | `<tag data-flx-filter="[condition]">…</tag>` | `fil`+Tab | Removes tags that don't meet the condition | Cut part of the HTML; with Iterate, keep only matching list items | Only inside tags; **not** inside user input/output, business-control or sub-operation containers |
| **Attribute** | `<tag data-flx-attr="[attribute]"></tag>` | `attr`+Tab | At runtime the whole expression is replaced by the attribute value | Boolean attributes (`checked`, `selected`…) | Tags supporting boolean attributes |
| **Bind** | `<tag data-flx-bind="[OutputName]"></tag>` | `bind`+Tab | Binds an HTML input value to a **Screen Interface output** | Replace standard user inputs; simpler routing (one output bound to several inputs) | `input`, `button`, `textarea`, `select` |
| **Dynamic bind** | `<tag data-flx-dynamic-bind="[OutputName]"></tag>` | – | Like Bind, but the output name can be assigned **dynamically** | Same as Bind + dynamic output names | `input`, `button`, `textarea`, `select` |
| **Key** | `data-flx-key="[key_number]"` / `"[key_enumerable]"` / `"#[key_code]"` | `key`+Tab | Fires the element's click when the key is pressed. Keys come from the **KeyboardMapping** section of the central configuration file (F2–F10 configured by default) | Submit / click buttons by keyboard | `input`, `button`, `textarea`, `select` |
| **Autoadvance** | `data-flx-autoadvance="true/false"` | `adv`+Tab | Moves focus to the next input when: (1) Enter is pressed (textarea: Shift+Enter; Screen Flows client mode: Ctrl+Enter), or (2) typed length reaches `maxlength` (not for textarea) | Fast form entry; auto-move after a barcode scan | `input`, `button`, `textarea`, `select` (browser differences) |
| **Autofocus** | `data-flx-autofocus="true/false"` | `foc`+Tab | Focuses the control when the page loads | Start-of-screen focus | `input`, `button`, `textarea`, `select` |
| **Scan** | `data-scan-mode`, `data-scan-type`, `data-scan-length`, `data-scan-format`, `data-scan-sign-substitution`, `data-scan-postfix`, `data-scan-area-size` (all `="[text]"`) | – | Configures a text input to receive data from a device scanner | Mobile camera scanning | `input` |

### 2.4 Worked example – list output bound to a select [GK, built from P3 syntax]

```html
<!-- Options generated from two list inputs; the selected value goes to output SelectedOrder -->
<select data-flx-bind="{SelectedOrder}" data-flx-iterate-children="i,OrderNoList,OrderDescList">
  <option value="{OrderNoList[i]}">{OrderNoList[i]} - {OrderDescList[i]}</option>
</select>

<label>{@Quantity}
  <input type="text" data-flx-bind="{Qty}" data-flx-autoadvance="true" data-flx-autofocus="true"/>
</label>

<button type="button" data-flx-key="F2">{@Confirm:text}</button>
```
> The exact list-iteration semantics (`i,ListA,ListB`) should be checked against the
> `Custom_Attribute_Overview` help page on your server.

---

## 3. Screen Interface function [P3]

- **Cannot be created manually** – it appears automatically when you use the HTML Layout Editor.
- Cannot be iterated or copied on its own (copy the whole **step** instead).
- **Only one Screen Interface function per step.**
- Cannot contain inputs/outputs of **user** type.
- Cannot be deleted directly – switch back to the Layout Editor (HTML Layout Editor right-click menu).
- Control tags are of four kinds: **input**, **output**, **business control**, **sub-operation**.

---

## 4. JavaScript API in the HTML Layout Editor [P3]

`$Context` is a special variable available **only in HTML inside Process Builder** (Screen
Interface function).

| Member | Description |
|---|---|
| `$Context.inputs` | Screen inputs |
| `$Context.outputs` | Screen outputs |
| `$Context.literals` | Literals (translations) |
| `$Context.view` | The current View (same as the `$View` object) |
| `$View.node : HTMLElement` | The view's root HTML element |
| `$View.onLoaded(func)` | Callback after the view is loaded and added to the DOM (client mode: `onViewLoaded`; server mode: "DOM content ready") |
| `$View.onUnloading(func)` | Callback before the view is removed (client mode: `onViewsUnloading`; server mode: before the screen is submitted) |
| `$View.isUnloading : boolean` | True while the view is unloading – use it to **stop AJAX callbacks** |
| `View.hasChanges = true` | Tells the screen-flow manager that the user entered data, so the user is warned before losing it (e.g. set from an input's `onchange`) |
| `$Context.submit()` | Submits the view. In **client mode** updates External Outputs; in **server mode** refreshes the screen |
| `$Context.callOperation()` | Calls an Operation **asynchronously** (AJAX) |

> The article's `hasChanges` code sample is cut off in the source; the idea is
> `<input type="text" onchange="…set View.hasChanges = true…">`. [P3]

### 4.1 Placeholders (CSS / JavaScript / HTML tabs) [P3]

| Placeholder | Maps to (2023 install; 2022 analogous) |
|---|---|
| `[Apriso]` | `<drive>\Program Files\Dassault Systemes\DELMIA Apriso 2023\WebSite\Portal` |
| `[AprisoStyles]` | `…\WebSite\Portal\Styles\Default` |
| `[AprisoScripts]` | `…\WebSite\Portal\Scripts` |

### 4.2 AJAX calls – step by step [P3]

1. Create a new **step**.
2. Select the step → Properties → **Advanced** tab → **Invoke Operations/AJAX** → `+` → link the
   Operation to call (project and revision can be specified).
3. **Drag the AJAX Operation into the HTML Layout Editor (HTML tab).** Process Builder adds a button
   and generates complete JavaScript, which you can adapt.
4. Handle the outputs: pass `successCallback` / `errorCallback` functions, or implement them directly.

Generated code (verbatim from the article/screenshot):
```javascript
function call_AJAX_Operation_1_0(context, Input1, successCallback,errorCallback){
    var inputs = {};
    inputs.Input1 = Input1;
    context.callOperation('AJAX Operation','1.0', inputs,
        function(outputs){
            //Operation outputs: Output1
            if (typeof successCallback == "function")
                successCallback(outputs);
            else {
                var message = 'Result:';
                for(var name in outputs)
                    message = message + '\r\n  ' + name + ': ' + outputs[name];
                alert(message);
            }
        },
        function(message) {
            if (typeof errorCallback == "function")
                errorCallback(outputs);
            else
                alert(message);
        });
}
```
> ⚠️ [GK] In the generated error branch `errorCallback(outputs)` passes `outputs`, which is not
> defined in that scope – pass `message` instead when you adapt it.

async/await version:
```javascript
async function call_AJAXOperation(context, input1){
    var inputs = {};
    inputs.input1 = input1;
    try {
        var result = await context.callOperation('AJAXOperation', 'REV.001.000', inputs);
        var message = 'Result:';
        for(var name in result) {
            message = message + '\r\n ' + name + ': ' + result[name];
        }
        alert(message);
    } catch (ex) {
        console.log(ex);
    }
}
```
When the response message comes from a literal, its ID is in `message.literalId` (errorCallback)
or `ex.literalId` (catch).

---

## 5. Screen execution flow & actions [P2]

### 5.1 Page processing flow (from the article's diagram)

```
Start → Request Screen → First time? ─yes→ Call On Initialize ─┐
                                   └─no──────────────────────────┴→ Call On Load
→ Push Screen + data to stack → Display ──(Submit)──→ Merge View Outputs → Find Action
→ On Action set? ─yes→ Call On Action → Action changed? ─yes→ (back to On Action set?)
                 │                                     └─no─→ Action chaining completed?
                 └─no──────────────────────────────────────→ Action chaining completed?
Action chaining completed? ─no (next Action)→ back to "On Action set?"
                           ─yes (next Screen)→ Request Screen
```

### 5.2 Action chain (Next Action)
For multi-step back-end validation/processing, split the work into dedicated, fine-grained
**standard operations** and chain them with **Next Action**. This makes the operations reusable.

### 5.3 Action priority – what runs after a submit (in order)
1. Navigation path in the Header
2. Actions from screen views (including pop-up views)
3. *Go To Screen* external outputs
4. Header view actions
5. Header view search-box event
6. The screen's default Action
7. None of the above → the screen is refreshed

---

## 6. Process Builder productivity tips [P1]

### 6.1 Keyboard shortcuts
| Shortcut | Action |
|---|---|
| `Ctrl+E` | Open Entity Manager (if open: clear folder and filters) |
| `Ctrl+P` | Open Project Manager |
| `Ctrl+F` / `F3` | Find entities (advanced options: search inside a project) |
| `Ctrl+Shift+B` | **Compile** entity – compile only and check the result in the browser when no debugging is needed |
| `Ctrl+T` | Test run |
| `Ctrl+G` / `Ctrl+U` | Group / ungroup steps |
| `Ctrl+Shift+↑/↓`, `Ctrl+Shift+Left-click` | Select the current HTML tag |
| `Ctrl+Shift+Space`, or `in`, `lit`, `bind`, `itr`, `itrc`, `fil`, `attr`, `key`, `adv`, `foc` + `Tab` | Insert code snippet (also via right-click menu) |
| `Ctrl+Space` | In the HTML tab `class` attribute: CSS class suggestions; in the JavaScript tab: IntelliSense (may require English input mode) |
| `F1` | Context help |
| `F11` | Toggle full screen |

### 6.2 Dictionary items (literals) and dev environment
- Develop in a **Chinese (or your target-language) environment** so you can type descriptions and
  pick dictionary items directly.
- Do **not** reuse native/standard dictionary items – define a **naming convention** and create
  all dictionary items your project needs.
- Quick add: type the code (Title or Grid Column Caption) and the Translation, then click **"+"**:
  - translation text doesn't exist → a new dictionary entry is created and bound automatically;
  - text already exists → a dialog asks whether to link to the existing entry.

### 6.3 Editing tricks
- **Block (column) selection** in SQL Editor and HTML Layout Editor: hold **Alt** + drag with the
  left mouse button (like Notepad++ / VS Code).
- **Copy function inputs/outputs** between two functions with `Ctrl+C`/`Ctrl+V` or drag-and-drop –
  the links are created automatically. Drag to reorder parameters; cut/paste to move them to the next step.
- **Step numbers**: drag steps in the Entity Explorer to renumber them for readability
  (this does **not** change the real execution order).

### 6.4 Function dependencies (execution order inside a step)
Process Builder determines the order of functions in a step from their **dependencies**:
1. Select the step.
2. Properties pane → **General** tab.
3. For each function, define which other functions must execute first.
4. Click **"Show Execution Order"** to see the predicted order.

### 6.5 Finding session variables
Main menu **View → Session Variables**. Double-click a variable: its usage nodes are highlighted in
the **Entity Explorer** tree – a quick way to trace where a session variable is used.

---

## 7. Debugging [P2]

### 7.1 Run modes
Process Builder runs pages in **server mode** or **client mode**; rendering differs, so the debug
view and debug tree differ too.
- **Step** – only when running a Process/Operation; lists all steps; you can pick a step as start point.
- **Style context** – preview how the entity renders in an available context.
- **Enable Remote Debugging** – client mode only.

### 7.2 Session Variables tab
Grid of all session variables used by the running step/screen (Name, Value). Colours:
- **Blue** – system variable · **Black** – session variable · **Grey** – read-only ·
  **Pink** – modified value (until you click *Update Session Variables*).
- Editable values can be changed while executing a step; invalid values raise an error on update.
- Updated values are saved as **user personalisation** (per user, operation and step).
- Client mode also allows import/export, add and delete of variables.

### 7.3 Search box
Search tree nodes by name and/or value; matches are highlighted and parents expanded;
←/→ buttons jump between matches – useful to trace a variable's inputs/outputs and value changes.

### 7.4 Debug tree
- Green node = executed OK, **red = error**.
- Double-click a node → jump to the entity.
- Execution **time** shown next to each entity; **revision numbers** next to operations/sub-operations.
- Selecting an input/output shows its value in the Properties window.
- Client-mode entries: **Initialize**, **Load**, **Display**, **Call** (AJAX), **Calculate**
  (on view submit), **Action**. Time info: *client time* (full display time) and *server time*
  (sum of operation executions).

### 7.5 Reproduce a function call with real inputs ("User formula")
1. In the debug tree right-click the function node → **Copy Input values**.
2. Open the function editor → **Paste from clipboard** – inputs are filled.

### 7.6 Debugging an AJAX call
1. Browser dev tools → find the AJAX request.
2. Right-click the `inputs` parameter → **Copy object**.
3. In Process Builder open the Operation → **Advanced Test Run** → **Paste test values from
   clipboard** → run.

### 7.7 Get the SQL of a Grid / SQL Query function
Right-click the Grid or SQL Query node in the debug tree → **Copy SQL**, then paste it into your
SQL tool.

### 7.8 Developer Tools & JavaScript
- Built-in **Developer Tools** view in test-run mode: menu **View → HTML Source** (same as Chrome dev tools).
- Browser console (`F12`): `console.log/info/warn/error`, `console.dir` (object details),
  `console.assert`, `console.time`/`timeEnd`; Chrome console helpers `$()`/`$$()`, `copy`,
  `keys`/`values`, `monitor`/`unmonitor`, `debug`/`undebug`.
- Breakpoints in dev tools, or the `debugger;` keyword (only active when dev tools are open).

### 7.9 Remote debugging (client mode only)
Debug a screen running **outside** Process Builder – in the browser (FlexPart launched in the
DELMIA Apriso **Portal**) or on mobile (FlexPart in the Apriso mobile app):
1. Start a test run of the screen.
2. Log in to Portal / mobile and run the same screen.
3. Tick **Enable Remote Debugging**.
4. Pick the remote session from the drop-down (employee name (time), host name, platform, browser,
   e.g. `System Administrator(10:57:42), hostname.com, Windows 10, Chrome 76.0`).
The debug tree shows the remote session live; messages/errors appear in **Debug Results → Properties**.

---

## 8. HTML best practices for the Layout Editor [P3]

1. Keep indentation. 2. Lower-case tag and attribute names. 3. No extra spaces in names/attributes.
4. One space between attributes. 5. Always close tags. 6. Use double quotes, don't mix with single.
7. Boolean attributes without a value. 8. Escape `& < > " '` (e.g. `&quot;&amp;&quot;`).
9. Spaces inside comments `<!-- like this -->`. 10. One list item per line. 11. Use `<br>` for line
breaks. 12. Always set `alt` on images. 13. Give submit inputs a `value`. 14. Use `<label>` (not only
`placeholder`) – `<label>Email: <input name="email" placeholder="john.doe@example.com" type="text"></label>`.
15. One table cell per line. 16. One `<option>` per line. 17. `<progress max="100" value="50">50%</progress>`.
18. `<meter min="0" max="1024" value="10">10/1024GB used</meter>`.

---

## 9. Applying this: AG Grid in an HTML-Layout screen [GK, built on P3 APIs]

```javascript
// JavaScript tab – library copied to a custom folder under WebSite\Portal\Scripts
$View.onLoaded(function () {
  var s = document.createElement("script");
  s.src = "[AprisoScripts]/Custom/aggrid/ag-grid-community.min.js";   // placeholder resolved by Apriso
  s.onload = function () {
    var el = $View.node.querySelector(".order-grid");
    var nos = $Context.inputs.OrderNoList, sts = $Context.inputs.StatusList;
    var rows = nos.map(function (n, i) { return { OrderNo: n, Status: sts[i] }; });
    agGrid.createGrid(el, {
      theme: agGrid.themeQuartz,
      columnDefs: [{ field: "OrderNo" }, { field: "Status" }],
      rowData: rows,
      rowSelection: { mode: "singleRow" },
      onRowSelected: function (e) {
        if ($View.isUnloading || !e.node.isSelected()) return;
        // write the selection into an input bound with data-flx-bind="{SelectedOrder}"
        var hidden = $View.node.querySelector(".selected-order");
        hidden.value = e.data.OrderNo;
      }
    });
  };
  document.head.appendChild(s);
});
```
```html
<!-- HTML tab -->
<div class="order-grid" style="height:400px"></div>
<input type="hidden" class="selected-order" data-flx-bind="{SelectedOrder}"/>
```
> To verify: whether `[AprisoScripts]` is resolved inside JS string literals, whether
> `$Context.inputs.X` returns a JS array for list inputs, and whether a programmatic value on a
> bound hidden input is picked up on submit (else use `$Context.submit()` / `callOperation`).

---

## 10. Open points to verify on your 2022 server

1. Full list of custom attributes: `http://[ServerName]/Apriso/Help/en-us/ProcessBuilder/index.htm#Custom_Attribute_Overview.htm`
2. Keyboard shortcuts page: `…/index.htm#UIKeyboardShortcuts1.htm`
3. Exact install path in placeholders (2022 vs 2023 folder name).
4. The truncated `View.hasChanges` example.

## Sources
- [P1] Apriso 开发技巧葵花宝典(1) – https://cloud.tencent.com/developer/article/2322002
- [P2] Apriso开发葵花宝典之二 Process Builder调试篇 – https://cloud.tencent.com/developer/article/2322003
- [P3] Apriso 开发葵花宝典之三 Process builder HTML 篇 – https://cloud.tencent.com/developer/article/2322004
- Cited by the articles (internal, not reachable): `http://[ServerName]/Apriso/Help/en-us/ProcessBuilder/index.htm`
