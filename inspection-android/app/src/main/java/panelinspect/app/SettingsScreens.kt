package panelinspect.app

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** A list setting edited as text, one item per line; [parse] returns null when a line is wrong. */
@Composable
fun <T> ListIn(label: String, help: String, value: List<T>, show: (T) -> String, parse: (String) -> T?, onChange: (List<T>) -> Unit) {
    var text by remember { mutableStateOf(value.joinToString("\n") { show(it) }) }
    var bad by remember { mutableStateOf(false) }
    TextIn(label, text, lines = 3) { t ->
        text = t
        val items = t.lines().filter { it.isNotBlank() }.map { parse(it.trim()) }
        bad = items.any { it == null }
        if (!bad) onChange(items.filterNotNull())
    }
    Text(if (bad) "A line doesn't match: $help" else help, fontSize = 12.sp, color = if (bad) Red else androidx.compose.ui.graphics.Color.Gray)
}

fun splitLine(s: String) = s.split(";").map { it.trim() }

/**
 * Every setting, grouped by the decision it carries (D1 to D11, as in the README's decision graph). Presets set
 * several at once; any setting can then be changed.
 */
@Composable
fun SettingsScreen(state: AppState) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var unlocked by remember { mutableStateOf(state.settings.settingsPin.isBlank()) }
    var pin by remember { mutableStateOf("") }
    var reload by remember { mutableStateOf(0) }
    var note by remember { mutableStateOf<String?>(null) }
    val s = state.settings
    fun set(f: (AppSettings) -> AppSettings) = state.updateSettings(f(state.settings))
    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) ctx.contentResolver.openOutputStream(uri)?.use { it.write(state.settingsStore.export(state.settings).toByteArray()) }
    }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) runCatching {
            val text = ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes().decodeToString() }
            state.updateSettings(state.settingsStore.import(text).copy(lastInspector = state.settings.lastInspector))
            reload++; note = "Settings imported"
        }.onFailure { note = "Not a settings file: ${it.message}" }
    }
    Column(Modifier.fillMaxSize()) {
        Header("Settings", "Each decision is a setting", onBack = { state.back() })
        if (!unlocked) {
            Column(Modifier.padding(12.dp)) {
                TextIn("Settings PIN", pin) { pin = it }
                Button({ unlocked = pin == s.settingsPin }) { Text("Open") }
            }
            return@Column
        }
        androidx.compose.runtime.key(reload) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            note?.let { Text(it, color = Green) }
            Section("Presets", "Start from one, then change any setting below")
            for ((name, f) in AppSettings.PRESETS) OutlinedButton({ set(f); reload++; note = "Preset applied: $name" }, Modifier.fillMaxWidth()) { Text(name) }
            Buttons {
                OutlinedButton({ exportLauncher.launch("panel-inspect-settings.json") }, Modifier.weight(1f)) { Text("Export") }
                OutlinedButton({ importLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) }, Modifier.weight(1f)) { Text("Import") }
                OutlinedButton({ state.updateSettings(AppSettings(lastInspector = s.lastInspector)); reload++; note = "Defaults restored" }, Modifier.weight(1f)) { Text("Defaults") }
            }

            Section("D1 · Locating the stickers", "How a sticker's position and zone are found")
            Choice(AppSettings.LOCATING, s.locating) { v -> set { it.copy(locating = v) } }
            NumIn("Merge distance between photos (mm)", s.mergeDistanceMm) { v -> v?.let { set { it.copy(mergeDistanceMm = v) } } }
            MarkerMapsEditor(state) { reload++ }

            Section("D2 · Defect stickers")
            NumIn("Sticker diameter (mm)", s.stickerDiameterMm) { v -> v?.let { set { it.copy(stickerDiameterMm = v) } } }
            NumIn("Accepted size difference (%)", s.stickerTolerancePct) { v -> v?.let { set { it.copy(stickerTolerancePct = v) } } }
            Text("Sticker colour (hue ${s.stickerColor.hMin}–${s.stickerColor.hMax}, saturation ≥ ${s.stickerColor.sMin}, brightness ≥ ${s.stickerColor.vMin}). " +
                "Learn it from a photo: on the overview result, \"Learn the sticker colour\".", fontSize = 13.sp)
            Row {
                Column(Modifier.weight(1f)) { NumIn("Hue min", s.stickerColor.hMin.toDouble()) { v -> v?.let { set { it.copy(stickerColor = it.stickerColor.copy(hMin = v.toInt())) } } } }
                Gap(); Column(Modifier.weight(1f)) { NumIn("Hue max", s.stickerColor.hMax.toDouble()) { v -> v?.let { set { it.copy(stickerColor = it.stickerColor.copy(hMax = v.toInt())) } } } }
            }
            Row {
                Column(Modifier.weight(1f)) { NumIn("Saturation min", s.stickerColor.sMin.toDouble()) { v -> v?.let { set { it.copy(stickerColor = it.stickerColor.copy(sMin = v.toInt())) } } } }
                Gap(); Column(Modifier.weight(1f)) { NumIn("Brightness min", s.stickerColor.vMin.toDouble()) { v -> v?.let { set { it.copy(stickerColor = it.stickerColor.copy(vMin = v.toInt())) } } } }
            }
            Text("Where the inspector puts the sticker", fontSize = 13.sp)
            Choice(AppSettings.PLACEMENT, s.stickerPlacement) { v -> set { it.copy(stickerPlacement = v) } }
            NumIn("Search area around the sticker (mm)", s.searchAreaMm) { v -> v?.let { set { it.copy(searchAreaMm = v) } } }

            Section("D3 · Text or sign on the sticker")
            Choice(AppSettings.STICKER_TEXT, s.stickerText) { v -> set { it.copy(stickerText = v) } }

            Section("D4 · Corner labels", "Used by \"4 corner labels\": black marker plus white margin; the label's corner goes on the panel's corner")
            NumIn("Marker size (mm, black square)", s.markerSizeMm) { v -> v?.let { set { it.copy(markerSizeMm = v) } } }
            NumIn("White margin (mm)", s.markerMarginMm) { v -> v?.let { set { it.copy(markerMarginMm = v) } } }
            TextIn("Marker numbers: top-left, top-right, bottom-right, bottom-left", s.markerIds.joinToString(", ")) { t ->
                val ids = t.split(",").mapNotNull { it.trim().toIntOrNull() }
                if (ids.size == 4) set { it.copy(markerIds = ids) }
            }

            Section("D5 · Panel identification", "Methods, in order: qr, serial, manual")
            TextIn("Methods", s.idMethods.joinToString(", ")) { t -> set { it.copy(idMethods = t.split(",").map { m -> m.trim() }.filter { m -> m.isNotEmpty() }) } }
            TextIn("QR code fields, in order (panelId, serial, partNumber, length, width)", s.qrFields.joinToString(", ")) { t ->
                set { it.copy(qrFields = t.split(",").map { f -> f.trim() }.filter { f -> f.isNotEmpty() }) }
            }
            TextIn("QR code separator", s.qrSeparator) { t -> set { it.copy(qrSeparator = t) } }

            Section("D6 · Panel types and size")
            ListIn("Panel types", "part number; name; length mm; width mm; zone rows; zone columns", s.panelTypes,
                { "${it.partNumber}; ${it.name}; ${fmtPlain(it.lengthMm)}; ${fmtPlain(it.widthMm)}; ${it.rows}; ${it.cols}" },
                { l -> splitLine(l).let { p -> if (p.size < 4) null else runCatching {
                    PanelType(p[0], p[1], p[2].toDouble(), p[3].toDouble(), p.getOrNull(4)?.toInt() ?: s.defaultRows, p.getOrNull(5)?.toInt() ?: s.defaultCols) }.getOrNull() } }) { v ->
                set { it.copy(panelTypes = v) }
            }
            TextIn("Size sources, in order (qr, type, measured)", s.dimsSources.joinToString(", ")) { t -> set { it.copy(dimsSources = t.split(",").map { x -> x.trim() }) } }
            NumIn("Size check tolerance (mm)", s.dimsToleranceMm) { v -> v?.let { set { it.copy(dimsToleranceMm = v) } } }
            Row {
                Column(Modifier.weight(1f)) { NumIn("Default zone rows", s.defaultRows.toDouble()) { v -> v?.let { set { it.copy(defaultRows = v.toInt().coerceIn(1, 52)) } } } }
                Gap(); Column(Modifier.weight(1f)) { NumIn("Default zone columns", s.defaultCols.toDouble()) { v -> v?.let { set { it.copy(defaultCols = v.toInt().coerceIn(1, 99)) } } } }
            }

            Section("D7 · Photos and light")
            ListIn("Light directions (one close-up each)", "one per line; empty for no close-ups", s.lightDirections, { it }, { it }) { v -> set { it.copy(lightDirections = v) } }
            SwitchRow("Close-ups required to confirm a defect", s.closeUpRequired) { v -> set { it.copy(closeUpRequired = v) } }
            NumIn("Smallest scratch width (mm)", s.smallestScratchWidthMm) { v -> v?.let { set { it.copy(smallestScratchWidthMm = v) } } }
            NumIn("Smallest scratch length (mm)", s.smallestScratchLengthMm) { v -> v?.let { set { it.copy(smallestScratchLengthMm = v) } } }
            Text("Panel surface", fontSize = 13.sp)
            Choice(AppSettings.SURFACES.map { it to it }, s.surface) { v -> set { it.copy(surface = v) } }
            NumIn("Work photo size (long side, px)", s.workImageMaxPx.toDouble()) { v -> v?.let { set { it.copy(workImageMaxPx = v.toInt().coerceIn(1000, 12000)) } } }

            Section("D8 · Camera", "Also on the camera screens")
            Choice(AppSettings.CAMERA_MODES, s.camera.mode) { v -> set { it.copy(camera = it.camera.copy(mode = v)) } }
            NumIn("Manual ISO", s.camera.iso.toDouble()) { v -> v?.let { set { it.copy(camera = it.camera.copy(iso = v.toInt())) } } }
            NumIn("Manual shutter (ms)", s.camera.exposureMs) { v -> v?.let { set { it.copy(camera = it.camera.copy(exposureMs = v)) } } }

            Section("D9 · Defect types and severity")
            ListIn("Defect types", "code; name", s.defectTypes, { "${it.code}; ${it.name}" },
                { l -> splitLine(l).let { p -> if (p.size < 2 || p[0].isEmpty()) null else DefectType(p[0], p[1]) } }) { v -> set { it.copy(defectTypes = v) } }
            NumIn("Highest severity", s.severityMax.toDouble()) { v -> v?.let { set { it.copy(severityMax = v.toInt().coerceIn(1, 10)) } } }

            Section("D10 · Report and confirmation")
            TextIn("Report title", s.reportTitle) { t -> set { it.copy(reportTitle = t) } }
            SwitchRow("PDF report", s.reportPdf) { v -> set { it.copy(reportPdf = v) } }
            SwitchRow("CSV table", s.reportCsv) { v -> set { it.copy(reportCsv = v) } }
            SwitchRow("Signature drawn by the inspector", s.signature) { v -> set { it.copy(signature = v) } }
            SwitchRow("Lock the revision once confirmed", s.lockAfterConfirm) { v -> set { it.copy(lockAfterConfirm = v) } }

            Section("D12 · 3D scan", "Used by \"3D scan\": markers on the tool and along the panel edges, photos round the panel, reconstruction on the phone")
            TextIn("Boundary marker numbers (on the panel edges; 0 at the start corner, then along the first long edge)", s.scanBoundaryIds) { t -> set { it.copy(scanBoundaryIds = t) } }
            TextIn("Tool marker numbers (on the tool or fixture)", s.scanToolIds) { t -> set { it.copy(scanToolIds = t) } }
            NumIn("Scan marker size mm (black square)", s.scanMarkerSizeMm) { v -> v?.let { set { it.copy(scanMarkerSizeMm = v) } } }
            NumIn("Scan label margin mm (white border; its outer edge on the panel edge)", s.scanMarginMm) { v -> v?.let { set { it.copy(scanMarginMm = v) } } }
            Text("What links the photos", fontSize = 13.sp)
            Choice(AppSettings.SCAN_LINKS, s.scanLinks) { v -> set { it.copy(scanLinks = v) } }
            Text("Stickers and scan", fontSize = 13.sp)
            Choice(AppSettings.SCAN_ORDER, s.scanOrder) { v -> set { it.copy(scanOrder = v) } }
            SwitchRow("Find the stickers on the scan photos", s.scanFindStickers) { v -> set { it.copy(scanFindStickers = v) } }
            NumIn("Photos recommended", s.scanMinPhotos.toDouble()) { v -> v?.let { set { it.copy(scanMinPhotos = v.toInt().coerceIn(2, 200)) } } }
            NumIn("Scan photo size px (longest side; larger is slower)", s.scanMaxPx.toDouble()) { v -> v?.let { set { it.copy(scanMaxPx = v.toInt().coerceIn(800, 4000)) } } }
            NumIn("SIFT points per photo", s.scanSiftFeatures.toDouble()) { v -> v?.let { set { it.copy(scanSiftFeatures = v.toInt().coerceIn(200, 8000)) } } }
            Text("Columns of the 3D position table", fontSize = 13.sp)
            for ((k, title) in AppSettings.TABLE_COLUMNS) CheckRow(title, k in s.tableColumns) { on ->
                set { st -> st.copy(tableColumns = AppSettings.TABLE_COLUMNS.map { it.first }.filter { c -> if (c == k) on else c in st.tableColumns }) }
            }

            Section("D11 · Data and access")
            SwitchRow("Include the camera originals in the export zip", s.exportOriginals) { v -> set { it.copy(exportOriginals = v) } }
            TextIn("Settings PIN (empty: anyone can change the settings)", s.settingsPin) { t -> set { it.copy(settingsPin = t) } }
            Gap(24)
        }
        }
    }
    scope.hashCode()
}

/** Marker maps: choose the active one, edit it, or generate one (markers along the edges of a tool or plate, or a grid on the panel). */
@Composable
fun MarkerMapsEditor(state: AppState, onChanged: () -> Unit) {
    val s = state.settings
    val map = s.map()
    Text("Marker maps", fontWeight = FontWeight.SemiBold)
    if (s.markerMaps.isNotEmpty()) Choice(s.markerMaps.map { it.name to "${it.name} (${it.kind}, ${it.markers.size} markers, ${fmt(it.markerSizeMm)} mm)" }, map?.name ?: "") { v ->
        state.updateSettings(state.settings.copy(activeMap = v)); onChanged()
    }
    fun setMap(m: MarkerMap) {
        val maps = state.settings.markerMaps.map { if (it.name == map?.name) m else it }
        state.updateSettings(state.settings.copy(markerMaps = maps, activeMap = m.name))
    }
    if (map != null) {
        TextIn("Map name", map.name) { t -> if (t.isNotBlank()) setMap(map.copy(name = t)) }
        Choice(listOf("plate" to "On the inspection plate", "tool" to "On the tool or fixture", "panel" to "Stuck on the panel"), map.kind) { v -> setMap(map.copy(kind = v)) }
        NumIn("Marker size (mm)", map.markerSizeMm) { v -> v?.let { setMap(map.copy(markerSizeMm = v)) } }
        Row {
            Column(Modifier.weight(1f)) { NumIn("Panel corner x on the map (mm)", map.panelX) { v -> v?.let { setMap(map.copy(panelX = v)) } } }
            Gap(); Column(Modifier.weight(1f)) { NumIn("Panel corner y on the map (mm)", map.panelY) { v -> v?.let { setMap(map.copy(panelY = v)) } } }
        }
        ListIn("Markers", "number; x mm; y mm (marker centre, along the surface)", map.markers, { "${it.id}; ${fmtPlain(it.x)}; ${fmtPlain(it.y)}" },
            { l -> splitLine(l).let { p -> runCatching { MapMarkerDef(p[0].toInt(), p[1].toDouble(), p[2].toDouble()) }.getOrNull() } }) { v -> setMap(map.copy(markers = v)) }
        OutlinedButton({
            state.updateSettings(state.settings.copy(markerMaps = state.settings.markerMaps.filter { it.name != map.name }, activeMap = "")); onChanged()
        }) { Text("Delete this map") }
    }
    var gl by remember { mutableStateOf(3000.0) }
    var gw by remember { mutableStateOf(1800.0) }
    var sp by remember { mutableStateOf(1000.0) }
    var first by remember { mutableStateOf(10.0) }
    var grid by remember { mutableStateOf("edges") }
    Text("Generate a map", fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp))
    Row {
        Column(Modifier.weight(1f)) { NumIn("Length (mm)", gl) { gl = it ?: gl } }
        Gap(); Column(Modifier.weight(1f)) { NumIn("Width (mm)", gw) { gw = it ?: gw } }
    }
    Row {
        Column(Modifier.weight(1f)) { NumIn("Spacing (mm)", sp) { sp = it ?: sp } }
        Gap(); Column(Modifier.weight(1f)) { NumIn("First number", first) { first = it ?: first } }
    }
    Choice(listOf("edges" to "Along both long edges, outside the panel (tool or plate)", "grid" to "Grid on the panel, at the zone corners"), grid) { grid = it }
    OutlinedButton({
        val size = 50.0
        val nx = (gl / sp).toInt().coerceAtLeast(1)
        var id = first.toInt()
        val markers = ArrayList<MapMarkerDef>()
        if (grid == "edges") {
            for (k in 0..nx) markers += MapMarkerDef(id++, k * gl / nx, -size)
            for (k in 0..nx) markers += MapMarkerDef(id++, k * gl / nx, gw + size)
        } else {
            val ny = (gw / sp).toInt().coerceAtLeast(1)
            for (r in 0..ny) for (k in 0..nx) markers += MapMarkerDef(id++,
                (k * gl / nx).coerceIn(size, gl - size), (r * gw / ny).coerceIn(size, gw - size))
        }
        val name = "Map ${fmt(gl)} × ${fmt(gw)} ${if (grid == "edges") "edges" else "grid"} ${state.settings.markerMaps.size + 1}"
        val m = MarkerMap(name, if (grid == "edges") "tool" else "panel", size, 0.0, 0.0, markers.filter { it.id < 50 })
        state.updateSettings(state.settings.copy(markerMaps = state.settings.markerMaps + m, activeMap = name))
        onChanged()
    }, Modifier.fillMaxWidth()) { Text("Generate and select it") }
    Text("Marker numbers go from 0 to 49. Measure the real positions after sticking the markers and correct the list.", fontSize = 12.sp)
    HorizontalDivider(Modifier.padding(vertical = 6.dp))
}

/** Printable markers: the corner labels, or the markers of the active map. */
@Composable
fun MarkersScreen(state: AppState) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val s = state.settings
    var which by remember { mutableStateOf("corners") }
    var file by remember { mutableStateOf<File?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
        val f = file
        if (uri != null && f != null) ctx.contentResolver.openOutputStream(uri)?.use { out -> f.inputStream().use { it.copyTo(out) } }
    }
    Column(Modifier.fillMaxSize()) {
        Header("Print markers", "A4, real size", onBack = { state.back() })
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            val opts = listOf("corners" to "4 corner labels (${fmt(s.markerSizeMm)} mm, numbers ${s.markerIds.joinToString()})",
                "scan" to "3D scan labels: boundary ${s.scanBoundaryIds}, tool ${s.scanToolIds} (${fmt(s.scanMarkerSizeMm)} mm)") +
                s.markerMaps.map { "map:${it.name}" to "${it.name}: ${it.markers.size} markers of ${fmt(it.markerSizeMm)} mm" }
            Choice(opts, which) { which = it }
            Text("Print at 100 % (actual size) and check the 100 mm line. Stick markers upright: the top of the marker towards the panel's top edge (y = 0).", fontSize = 13.sp)
            Buttons {
                Button({
                    scope.launch {
                        val out = File(File(ctx.cacheDir, "exports").apply { mkdirs() }, "markers.pdf")
                        withContext(Dispatchers.Default) {
                            if (which == "scan") Report.markersPdf(out,
                                AppSettings.parseIds(s.scanBoundaryIds).sorted().map { it to "boundary" } + AppSettings.parseIds(s.scanToolIds).sorted().map { it to "tool" },
                                s.scanMarkerSizeMm, s.scanMarginMm)
                            else if (which == "corners") Report.markersPdf(out, s.markerIds.zip(listOf("top-left", "top-right", "bottom-right", "bottom-left")), s.markerSizeMm, s.markerMarginMm)
                            else s.markerMaps.first { "map:${it.name}" == which }.let { m ->
                                Report.markersPdf(out, m.markers.map { it.id to "x ${fmt(it.x)} y ${fmt(it.y)}" }, m.markerSizeMm, 5.0)
                            }
                        }
                        file = out
                        viewFile(ctx, out, "application/pdf")
                    }
                }, Modifier.weight(1f)) { Text("Create PDF") }
                OutlinedButton({ file?.let { shareFile(ctx, it, "application/pdf") } }, Modifier.weight(1f), enabled = file != null) { Text("Share") }
                OutlinedButton({ save.launch("markers.pdf") }, Modifier.weight(1f), enabled = file != null) { Text("Save") }
            }
        }
    }
}
