# Panel Inspect: visual inspection assistance (Android, proof of concept)

An Android app that helps an inspector record the defects they find by eye on carbon composite panels, under LED
light. The inspector marks each defect with a **green paper sticker** (20 mm by default). The app then:

1. identifies the panel (QR code, serial number text, or typed);
2. finds every green sticker in the overview photo(s) and works out its **zone** and position on the panel; or, with
   the **3D scan**, rebuilds the panel in 3D from photos taken round it and places the stickers on the 3D surface;
3. guides a **close-up** of each defect per light direction, with the scale read from the sticker;
4. lets the inspector record the type, severity and the text or sign written on the sticker, draw the defect's
   outline, and confirm or reject each defect;
5. builds a **report** (PDF and CSV) that the inspector confirms; the confirmed revision is locked;
6. keeps each confirmed, outlined defect as a **training record** for a later automatic scratch detector.

Every design decision is a **setting**: the defaults are the easiest set-up (4 corner labels on the panel, one
overview photo), and the inspector can change any of them (see the [decision graph](#decisions-and-settings)).

> Proof of concept with sample data. It assists a visual inspection; it is not a qualified inspection record, and it
> only sees surface defects (delamination needs other methods: tap test, ultrasound, thermography).

## Install

- Download the APK: the **Panel Inspect APK** GitHub Actions run of this repository (artifact `panel-inspect-apk`),
  or build it (below).
- On the phone or tablet: open the APK, allow installing from this source, install. Android 10 or later, 64-bit ARM
  (all recent Samsung Galaxy A phones and Galaxy Tab A tablets).
- The app works fully offline: it has no internet permission; the QR code and text readers are built in.
- It is signed with a development key (proof of concept): Android may warn about an unknown developer.

## Set-up for a first test (easiest configuration)

1. **Print the corner labels**: *Print markers* → *4 corner labels* → print at 100 % (actual size) and check the
   100 mm line. Cut out the 4 labels.
2. **Stick a label on each panel corner**, the label's outer corner on the panel's corner, upright (arrow ↑ towards
   the panel's top edge): top-left = no. 0, top-right = 1, bottom-right = 2, bottom-left = 3.
3. **Mark the defects** with 20 mm green stickers, next to each defect (not on it), and write the code on the sticker
   if you like (S = scratch, D = dent, …).
4. **Light**: block daylight; one LED bar at a low angle (10–30°) makes scratches show as bright lines. Polarising
   film on the LED and on the lens removes the glare of the resin.
5. *New inspection* → identify the panel → *Start* → take the overview photo with the whole panel and the 4 labels
   in view → *Use this photo* → review each defect → *Report and confirmation*.

Sample panel types are in the settings (`SAMPLE-600x400`, `SAMPLE-3000x1800`); a QR code with
`P-001;SAMPLE-600x400;600;400` fills in the panel ID, part number and size.

## Large or curved panels (up to 3000 × 1800 mm, 1700 mm high)

One photo with 4 corners treats the panel as flat. For large or curved panels use a **marker map**
(*Settings → D1 → Marker map*):

| Where the markers are | Good for | Positions |
|---|---|---|
| On the **tool or fixture**, along both panel edges (fixed, measured once) | Curved panels: the markers follow the shape, nothing to stick on each panel | Exact near the markers; across the curve, approximate (zone level) |
| On the **inspection plate**, around the panel | Flat or low panels on the plate | High points of a tall panel look shifted (parallax) |
| **Stuck on the panel** as a grid | Most accurate along the surface | Labels to stick and remove on each panel |

- A map lists each marker's number and centre position in mm, measured along the surface, and where the panel's
  top-left corner is on the map. *Generate a map* makes one (markers every N mm along both edges, or a grid); then
  correct the positions after measuring.
- Take one overview photo per section (overlapping is fine): each sticker is placed from the 4 markers nearest to it;
  a sticker found on two photos (within the merge distance) is kept once.
- Each defect shows its position quality: *exact* (inside the markers used), *approximate*, or *none* (zone picked by
  the inspector).
- Exact millimetre positions on a curved surface: use the **3D scan** (next section).

## 3D scan (curved panels)

*Settings → D1 → 3D scan*, or the preset **3D scan: curved panel on a tool**. Everything runs on the phone, offline.

1. **Markers** (*Print markers → 3D scan labels*, 50 mm by default):
   - **boundary labels** (numbers 0–19) stuck on the panel along its edges, each label's outer edge on the panel
     edge; no. 0 at the **start corner**, then 1, 2, … along the first long edge (this sets the length direction),
     then the other edges;
   - **tool labels** (numbers 20–49) on the tool or fixture round the panel. Their positions need no measuring:
     the scan finds them, and their printed size gives the scale.
2. **Scan** (*Start: 3D scan*): walk round the panel and take 20–40 photos at two heights, each overlapping the last
   by about 70 %, with 4 or more markers in view. Markers turn green on the screen once they are on 2 photos.
   By default the bare panel is scanned first (setting *Stickers and scan*); with stickers already on, the scan finds
   them too.
3. **Build the 3D panel** (1–3 minutes on a mid-range phone for 30 photos):
   - SIFT points and the marker corners are matched between the photos;
   - the camera positions are found photo by photo, the points triangulated, then all cameras, points and the focal
     length are refined together (**bundle adjustment**);
   - the panel's **freeform surface** is fitted through the points inside the boundary labels.
4. **Stickers**: on the scan photos, and on any overview photo taken afterwards with 2 or more scan markers in view,
   each sticker is placed on the 3D surface.
5. **3D view**: the panel surface with the **zone grid** drawn on it (columns along the length from the start corner,
   rows across the curve, both measured along the surface) and the numbered stickers. Drag to turn, pinch to zoom,
   tap a defect.
6. **3D position table** (in the app, the PDF report and the CSV): number, zone, type, severity, X, Y, Z in the
   **panel frame** (origin at the start corner, X along the length, Z up from the tool), the distances along and
   across on the surface, the position quality and the status. Columns can be hidden (setting).

On generated photos of a curved panel (800 mm long, radius 500 mm) the tests find: panel 802 × 872 mm along the surface
(true 800 × 873), surface within 1.7 mm of the true shape, stickers within 1–2 mm (seen on the scan photos) and
2–5 mm (one overview photo).

## Decisions and settings

Each decision of the design is a group of settings (*Settings*, groups D1 to D12). Bold: the default.
*Presets* set several at once: **Easiest: corner labels, one photo**, Large or curved panel on a tool, No markers:
zones by hand, Quick check: no close-ups, 3D scan: curved panel on a tool.

```mermaid
flowchart LR
    APP([Panel Inspect settings])

    APP --> D1{D1 Locating the stickers}
    D1 --> D1a["**4 corner labels on the panel**<br/>locating = corners"]
    D1 --> D1b["Marker map: plate, tool or panel grid<br/>locating = map, markerMaps, activeMap,<br/>mergeDistanceMm = 30"]
    D1 --> D1c["No markers: zone picked by hand<br/>locating = manual"]
    D1 --> D1d["3D scan: markers on the tool and the panel edges<br/>locating = scan3d (see D12)"]

    APP --> D2{D2 Defect stickers}
    D2 --> D2a["diameter **20 mm** ± **20 %**<br/>colour **green** (learn from a photo)<br/>placement **next to the defect**<br/>search area **20 mm**"]

    APP --> D3{D3 Text on the sticker}
    D3 --> D3a["**inspector types, app suggests**<br/>/ inspector types / not recorded"]

    APP --> D4{D4 Corner labels}
    D4 --> D4a["marker **30 mm**, margin **5 mm**<br/>numbers **0 1 2 3** (TL TR BR BL)"]

    APP --> D5{D5 Panel identification}
    D5 --> D5a["order **QR, serial, manual**<br/>QR fields **panelId;partNumber;length;width**"]

    APP --> D6{D6 Panel types and size}
    D6 --> D6a["panel types list<br/>size from **QR, type, measured**<br/>size check **± 5 mm**<br/>zones **4 × 6** by default"]

    APP --> D7{D7 Photos and light}
    D7 --> D7a["close-ups: **left, top** light<br/>**required** to confirm<br/>smallest scratch **0.2 × 5 mm**<br/>surface **bare carbon**<br/>work photo **4000 px**"]

    APP --> D8{D8 Camera}
    D8 --> D8a["**lock after aiming**<br/>/ automatic / manual ISO, shutter, focus"]

    APP --> D9{D9 Defect types}
    D9 --> D9a["**S scratch, D dent, C chip,<br/>R resin issue, O other**<br/>severity **1 to 3**"]

    APP --> D10{D10 Report and confirmation}
    D10 --> D10a["**PDF** and **CSV**<br/>name + confirm (signature **off**)<br/>**lock** once confirmed: changes = new revision"]

    APP --> D11{D11 Data and access}
    D11 --> D11a["export zip (originals **off**)<br/>settings **export / import**<br/>settings PIN **none**"]

    D1d --> D12{D12 3D scan}
    D12 --> D12a["boundary labels **0-19**, tool labels **20-49**<br/>**50 mm**, margin **5 mm**"]
    D12 --> D12b["photos linked by **markers and SIFT**<br/>/ markers only / SIFT only"]
    D12 --> D12c["**bare panel scanned first**<br/>/ stickers on during the scan<br/>find stickers on the scan photos **on**"]
    D12 --> D12d["**8** photos or more, **2000 px**,<br/>**2000** SIFT points per photo"]
    D12 --> D12e["3D table columns: **all**<br/>No, Zone, Type, Severity, X, Y, Z,<br/>Along, Across, Position, Status"]
```

| Decision | Setting (JSON key) | Default | Options |
|---|---|---|---|
| D1 Locating | `locating` | `corners` | `corners`, `map`, `manual` |
| | `markerMaps`, `activeMap` | sample tool map 3000 × 1800 | maps of kind `plate`, `tool`, `panel`: marker size, panel corner on the map, markers `id; x; y` |
| | `mergeDistanceMm` | 30 | stickers closer than this on two photos are one |
| D2 Stickers | `stickerDiameterMm`, `stickerTolerancePct` | 20, 20 | any |
| | `stickerColor` | green (hue 35–85, sat ≥ 70, value ≥ 50) | any, or learnt by tapping a sticker |
| | `stickerPlacement` | `next` | `next`, `on`, `circle` |
| | `searchAreaMm` | 20 | crop around the sticker in the report |
| D3 Sticker text | `stickerText` | `suggest` | `suggest` (read by the app, checked by the inspector), `type`, `off` |
| D4 Corner labels | `markerSizeMm`, `markerMarginMm`, `markerIds` | 30, 5, 0 1 2 3 | any (ArUco 4×4, numbers 0–49) |
| D5 Identification | `idMethods` | `qr, serial, manual` | any order or subset |
| | `qrFields`, `qrSeparator` | `panelId, partNumber, length, width`, `;` | also `serial` |
| D6 Panel and size | `panelTypes` | 2 samples | `part number; name; length; width; rows; columns` |
| | `dimsSources`, `dimsToleranceMm` | `qr, type, measured`, 5 | |
| | `defaultRows`, `defaultCols` | 4, 6 | zone rows are letters (A at the top), columns numbers (1 at the left) |
| D7 Photos | `lightDirections` | left, top | any list; empty = no close-ups |
| | `closeUpRequired` | on | |
| | `smallestScratchWidthMm`, `smallestScratchLengthMm` | 0.2, 5 | the close-up screen says when the scratch is resolved (3 px or more) |
| | `surface` | bare carbon, weave visible | smooth resin, painted (recorded; for the later automatic detection) |
| | `workImageMaxPx` | 4000 | size of the photo copies used everywhere |
| D8 Camera | `camera.mode` | `lock` | `auto`, `lock`, `manual` (`iso`, `exposureMs`, `manualFocus`, `focusDiopters`) |
| D9 Defects | `defectTypes`, `severityMax` | S D C R O, 3 | `code; name` per line |
| D10 Report | `reportTitle`, `reportPdf`, `reportCsv` | on, on | |
| | `signature`, `lockAfterConfirm` | off, on | |
| D11 Data | `exportOriginals`, `settingsPin` | off, none | |
| D12 3D scan | `scanBoundaryIds`, `scanToolIds` | `0-19`, `20-49` | any numbers 0–49, as ranges and lists |
| | `scanMarkerSizeMm`, `scanMarginMm` | 50, 5 | |
| | `scanLinks` | `both` | `both` (markers and SIFT points), `markers`, `sift` |
| | `scanOrder`, `scanFindStickers` | `bare`, on | `bare` (scan first, stickers after), `stickers` (stickers on during the scan) |
| | `scanMinPhotos`, `scanMaxPx`, `scanSiftFeatures` | 8, 2000, 2000 | larger photos and more points: slower |
| | `tableColumns` | all | `no zone type severity x y z along across position status` |

Settings are kept on the device and exported or imported as a JSON file (*Settings → Export / Import*), so several
devices can share them. A file from an older version loads with the defaults for missing settings.

## What the app records

- **Inspections**: a local SQLite database, one row per revision with the inspection as a JSON document; photos
  in the app's own storage. A confirmed revision is locked (setting); *New revision* copies it as a draft and marks
  the old one superseded.
- **Export zip** (*Report → Share zip / Save zip*): the PDF report, the CSV table (one row per defect), the
  inspection JSON, and the work photos (and the camera originals if the setting is on).
- **Training set** (*Home → Export training set*): for every confirmed defect with an outline, the close-up photo,
  its label in the YOLO segmentation format (class, then the outline points from 0 to 1), `classes.txt`,
  `data.yaml` and `manifest.csv`.

## Project

| Part | Where |
|---|---|
| Image processing (stickers, markers, panel fit, marker maps, close-up scale, outline size, labels) | `vision/` (Kotlin on the OpenCV Java API) |
| 3D scan: structure from motion, bundle adjustment, freeform surface, stickers in 3D | `vision/.../Scan3d.kt`, `Bundle.kt`, `Surface.kt`, `Geom3.kt` |
| Tests on generated photos (perspective, noise, weave, wrong green objects; rendered photos of a curved panel on a tool) | `vision/src/test/` |
| 3D view (OpenGL ES 2 surface, zone grid and stickers drawn over it) and 3D table | `app/.../Viewer3d.kt`, scan screen `ScanScreens.kt` |
| App: screens, camera, storage, report | `app/src/main/java/panelinspect/app/` |
| App tests on a simulated Android (data, rules, screens) | `app/src/test/` |
| APK build on GitHub | `.github/workflows/panel-inspect-apk.yml` |

Libraries: OpenCV 4.14 (Android), CameraX 1.7 (with Camera2 manual controls), ML Kit barcode and text recognition
(built-in models), Jetpack Compose, kotlinx.serialization.

### Build and test

Needs JDK 17 or later and the Android SDK (platform `android-37.1`, build tools 36).

```sh
cd inspection-android
echo "sdk.dir=/path/to/android-sdk" > local.properties
./gradlew :vision:test :app:testDebugUnitTest   # image processing and app tests
./gradlew :app:assembleRelease                   # app/build/outputs/apk/release/app-release.apk
```

## Limits of this proof of concept

- Built and tested with generated photos and a simulated Android; **not yet tried on a real device**: camera
  control, lighting and sticker colour need checking on the phone (Infinix Hot 60i, Android 15).
- Manual ISO, shutter and focus need a camera that allows them; many phones only allow *lock after aiming*.
- Without the 3D scan, positions across the curve of a curved panel are approximate (zone level).
- 3D scan: tested on rendered photos only. Glossy resin and the regular weave give few SIFT points: the markers carry
  the reconstruction, and where points are missing the surface is the smoothest one through the markers. The surface
  model sees the panel from an axis below it: very deep or overhanging shapes are not covered. The 3D pictures and
  the 3D file (GLB) in the PDF report, and reusing a tool scan for the next panels, are the next step.
- The 3D view needs OpenGL ES 2 (all Android phones); it has not been tried on the Infinix Hot 60i yet.
- The text written on a sticker is suggested by the text reader and must be checked: handwriting is often misread.
- No automatic scratch detection yet: the inspector finds the defects; the training records prepare for it.
