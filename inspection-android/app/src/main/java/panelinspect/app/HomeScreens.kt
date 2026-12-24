package panelinspect.app

import android.graphics.Bitmap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

@Composable
fun HomeScreen(state: AppState) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val list = remember(state.version) { state.store.list() }
    var msg by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize()) {
        Header("Panel Inspect", "Visual inspection assistance · ${AppSettings.LOCATING.first { it.first == state.settings.locating }.second}")
        Column(Modifier.padding(12.dp)) {
            Button({ state.go(Screen.NewInspection) }, Modifier.fillMaxWidth().height(56.dp)) { Text("New inspection", fontSize = 18.sp) }
            Buttons {
                OutlinedButton({ state.go(Screen.Settings) }, Modifier.weight(1f)) { Text("Settings") }
                OutlinedButton({ state.go(Screen.Markers) }, Modifier.weight(1f)) { Text("Print markers") }
            }
            OutlinedButton({
                scope.launch {
                    val (f, n) = withContext(Dispatchers.IO) { Report.exportTraining(ctx, state.store, state.settings) }
                    if (n == 0) msg = "No training records yet: confirm inspections with outlined defects first."
                    else shareFile(ctx, f, "application/zip")
                }
            }, Modifier.fillMaxWidth()) { Text("Export training set") }
            msg?.let { Text(it, color = Amber) }
        }
        HorizontalDivider()
        if (list.isEmpty()) Text("No inspections yet.", Modifier.padding(16.dp))
        LazyColumn(Modifier.fillMaxSize()) {
            items(list, key = { it.id }) { i ->
                Row(Modifier.fillMaxWidth().clickable { state.go(Screen.Inspect(i.id)) }.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("${i.panelId}  ·  rev ${i.revision}", fontWeight = FontWeight.SemiBold)
                        Text("${i.createdAt} · ${i.inspector} · ${i.confirmedDefects.size} defect(s), ${i.open} to review", fontSize = 13.sp)
                    }
                    Chip(i.status, statusColor(i.status))
                }
                HorizontalDivider()
            }
        }
    }
}

/** Panel identification: QR code, serial number text, or typed, in the order of the settings; then the size. */
@Composable
fun NewInspectionScreen(state: AppState) {
    val s = state.settings
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var panelId by remember { mutableStateOf("") }
    var serial by remember { mutableStateOf("") }
    var part by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var length by remember { mutableStateOf<Double?>(null) }
    var width by remember { mutableStateOf<Double?>(null) }
    var dimsSource by remember { mutableStateOf("") }
    var rows by remember { mutableStateOf(s.defaultRows.toDouble()) }
    var cols by remember { mutableStateOf(s.defaultCols.toDouble()) }
    var idSource by remember { mutableStateOf("manual") }
    var inspector by remember { mutableStateOf(s.lastInspector) }
    var locating by remember { mutableStateOf(s.locating) }
    var mapName by remember { mutableStateOf(s.map()?.name ?: "") }
    var mode by remember { mutableStateOf<String?>(null) }
    var lines by remember { mutableStateOf<List<String>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var info by remember { mutableStateOf<String?>(null) }
    val handle = remember { CameraHandle() }

    fun applyType(t: PanelType) {
        part = t.partNumber; name = t.name; rows = t.rows.toDouble(); cols = t.cols.toDouble()
        val order = s.dimsSources
        if (dimsSource != "qr" || order.indexOf("type") < order.indexOf("qr")) { length = t.lengthMm; width = t.widthMm; dimsSource = "type" }
    }
    fun applyQr(raw: String) {
        val f = Work.parseQr(raw, s)
        f["panelId"]?.let { panelId = it }
        f["serial"]?.let { serial = it }
        f["partNumber"]?.let { p -> part = p; s.panelTypes.firstOrNull { it.partNumber == p }?.let { applyType(it) } }
        val l = f["length"]?.toDoubleOrNull(); val w = f["width"]?.toDoubleOrNull()
        if (l != null && w != null && "qr" in s.dimsSources) { length = l; width = w; dimsSource = "qr" }
        idSource = "qr"
        info = "QR code read: $raw"
    }

    Column(Modifier.fillMaxSize()) {
        Header("New inspection", "Identify the panel", onBack = { state.back() })
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            val methods = s.idMethods.filter { it in listOf("qr", "serial", "manual") }
            if (mode != null) {
                Text(if (mode == "qr") "Aim at the QR or DataMatrix code" else "Aim at the serial number label, then take the photo")
                CameraPreview(handle, s.camera.copy(mode = "auto"), analyze = if (mode == "qr") { bmp: Bitmap ->
                    val codes = Work.readCodes(bmp)
                    if (codes.isNotEmpty()) scope.launch { applyQr(codes.first()); mode = null }
                } else null)
                Buttons {
                    if (mode == "serial") Button({
                        busy = true
                        val f = File(ctx.cacheDir, "serial.jpg")
                        handle.takePhoto(ctx, f) { r ->
                            scope.launch {
                                lines = r.getOrNull()?.let { withContext(Dispatchers.Default) { Work.readText(Images.decodeUpright(it, 2000)) } } ?: emptyList()
                                busy = false; mode = null
                                if (lines.isEmpty()) info = "No text read: type the serial number."
                            }
                        }
                    }) { Text("Take photo") }
                    OutlinedButton({ mode = null }) { Text("Cancel") }
                }
            } else {
                Buttons {
                    if ("qr" in methods) Button({ mode = "qr" }, Modifier.weight(1f)) { Text("Scan QR code") }
                    if ("serial" in methods) OutlinedButton({ mode = "serial" }, Modifier.weight(1f)) { Text("Read serial number") }
                }
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            info?.let { Text(it, fontSize = 13.sp) }
            if (lines.isNotEmpty()) {
                Section("Text read on the label", "Tap the serial number, then check it")
                for (l in lines) Text(l, Modifier.fillMaxWidth().clickable { serial = l; if (panelId.isBlank()) panelId = l; idSource = "serial"; lines = emptyList() }.padding(8.dp))
            }
            Section("Panel")
            TextIn("Panel ID", panelId) { panelId = it }
            TextIn("Serial number", serial) { serial = it }
            if (s.panelTypes.isNotEmpty()) {
                Text("Panel type", fontSize = 13.sp)
                Choice(s.panelTypes.map { it.partNumber to "${it.name} (${it.partNumber})" }, part) { p -> s.panelTypes.first { it.partNumber == p }.let { applyType(it) } }
            }
            TextIn("Part number", part) { part = it }
            NumIn("Length mm", length) { length = it; dimsSource = if (it != null) "typed" else "" }
            NumIn("Width mm (along the surface)", width) { width = it; dimsSource = if (it != null) "typed" else "" }
            Text(if (length == null) "No size: it will be measured from the corner markers (if used)." else "Size from: $dimsSource", fontSize = 13.sp)
            Row { Column(Modifier.weight(1f)) { NumIn("Zone rows", rows) { rows = it ?: 1.0 } }; Gap(); Column(Modifier.weight(1f)) { NumIn("Zone columns", cols) { cols = it ?: 1.0 } } }
            Section("Locating the stickers")
            Choice(AppSettings.LOCATING, locating) { locating = it }
            if (locating == "map") {
                if (s.markerMaps.isEmpty()) Text("No marker map: add one in the settings.", color = Red)
                Choice(s.markerMaps.map { it.name to "${it.name} (${it.kind}, ${it.markers.size} markers)" }, mapName) { mapName = it }
            }
            if (locating == "scan3d") Text("Boundary labels ${s.scanBoundaryIds} along the panel edges (0 at the start corner, " +
                "then along the first long edge), tool labels ${s.scanToolIds} on the tool; ${fmt(s.scanMarkerSizeMm)} mm.", fontSize = 13.sp)
            Section("Inspector")
            TextIn("Inspector name", inspector) { inspector = it }
            Gap()
            val ok = panelId.isNotBlank() && inspector.isNotBlank()
            Button({
                val i = state.save(Inspection(
                    panelId = panelId.trim(), serial = serial.trim(), partNumber = part.trim(), panelName = name, idSource = idSource,
                    lengthMm = length, widthMm = width, dimsSource = if (length != null) dimsSource else "",
                    rows = rows.toInt().coerceIn(1, 52), cols = cols.toInt().coerceIn(1, 99), locating = locating,
                    mapName = if (locating == "map") mapName else null, inspector = inspector.trim(), createdAt = nowText(), settings = s,
                ))
                state.updateSettings(s.copy(lastInspector = inspector.trim()))
                state.replace(Screen.Inspect(i.id))
                state.go(if (locating == "scan3d") Screen.ScanCapture(i.id) else Screen.OverviewCapture(i.id))
            }, Modifier.fillMaxWidth().height(52.dp), enabled = ok) { Text(if (locating == "scan3d") "Start: 3D scan" else "Start: overview photo") }
            if (!ok) Text("Panel ID and inspector name are needed.", fontSize = 13.sp)
        }
    }
    DisposableEffect(Unit) { onDispose { } }
}

@Composable
fun InfoCard(i: Inspection) {
    Card(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Column(Modifier.padding(12.dp)) {
            Text("${i.panelName.ifBlank { i.partNumber }}  ${if (i.serial.isNotBlank()) "· serial ${i.serial}" else ""}", fontWeight = FontWeight.SemiBold)
            Text("Size ${fmt(i.lengthMm)} × ${fmt(i.widthMm)} mm (${i.dimsSource.ifBlank { "unknown" }})" +
                (i.measuredLengthMm?.let { " · measured ${fmt(it)} × ${fmt(i.measuredWidthMm)} ± ${fmt(i.measuredUncMm)}" } ?: ""), fontSize = 13.sp)
            Text("Zones ${i.rows} × ${i.cols} · ${AppSettings.LOCATING.firstOrNull { it.first == i.locating }?.second}${i.mapName?.let { " ($it)" } ?: ""}", fontSize = 13.sp)
            Text("Inspector ${i.inspector} · ${i.createdAt}", fontSize = 13.sp)
        }
    }
}

@Suppress("unused")
@Composable
private fun Unused() = TextButton({}) {}
