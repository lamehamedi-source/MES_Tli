package panelinspect.app

import android.graphics.Bitmap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import panelinspect.vision.OverviewResult
import panelinspect.vision.PanelLocator
import java.io.File

/** Draws a number next to a point (on the photo overlays). */
fun DrawScope.label(text: String, x: Float, y: Float, color: Int = android.graphics.Color.WHITE) {
    val p = android.graphics.Paint().apply { this.color = color; textSize = 30f; isFakeBoldText = true; setShadowLayer(4f, 0f, 0f, android.graphics.Color.BLACK) }
    drawContext.canvas.nativeCanvas.drawText(text, x, y, p)
}

/** The inspection: overview photos with the defects on them, the panel map, the defect list, the report. */
@Composable
fun InspectScreen(state: AppState, id: Long) {
    val i = remember(state.version, id) { state.load(id) } ?: return run { state.back() }
    val ctx = LocalContext.current
    var photo by remember { mutableStateOf(0) }
    var adding by remember { mutableStateOf(false) }
    var sel by remember { mutableStateOf<Int?>(null) }
    val ov = i.overviews.getOrNull(photo)
    val bmp = remember(ov?.photo) { ov?.let { Images.load(state.store.file(i.rootId, it.photo)) } }
    Column(Modifier.fillMaxSize()) {
        Header("Panel ${i.panelId}", "Revision ${i.revision} · ${Report.statusText(i)}", onBack = { state.home() }) {
            Chip(i.status, statusColor(i.status))
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            InfoCard(i)
            if (i.locating == "scan3d") {
                Section("1 · 3D scan", if (i.scanned) "${i.scan!!.photosPlaced} photos · panel ${fmt(i.scan.surface!!.lengthMm)} × ${fmt(i.scan.surface!!.widthMm)} mm along the surface"
                    else "Walk round the panel taking photos with the tool and boundary markers in view.")
                if (!i.locked) Button({ state.go(Screen.ScanCapture(id)) }, Modifier.fillMaxWidth()) {
                    Text(if (i.scanShots.isEmpty()) "Scan the panel" else if (i.scanned) "Add photos or redo the scan" else "Continue the scan (${i.scanShots.size} photos)")
                }
                if (i.scanned) {
                    Panel3dView(i.scan!!, i, sel, { sel = it }, Modifier.padding(vertical = 6.dp))
                    Text("Drag to turn, pinch to zoom, tap a defect. Zones: columns along the length from the start corner, rows across the curve.", fontSize = 12.sp)
                    sel?.let { n -> OutlinedButton({ state.go(Screen.DefectEdit(id, n)) }, Modifier.fillMaxWidth()) { Text("Open defect $n") } }
                    Section("3D positions", "Panel frame: origin at the start corner, X along the length, Z up · along and across on the surface")
                    Defect3dTable(i, sel) { sel = if (sel == it) null else it }
                }
            }
            Section(if (i.locating == "scan3d") "Overview photos (after placing the stickers)" else "1 · Overview photos", when (i.locating) {
                "scan3d" -> "Optional when the stickers were on during the scan. Each photo needs 2 or more scan markers in view."
                "corners" -> "One photo showing the whole panel and its 4 corner labels."
                "map" -> "One photo per section, each showing the markers around it. Overlapping photos are fine."
                else -> "Photos showing the stickers; you pick each defect's zone."
            })
            if (!i.locked && (i.locating != "scan3d" || i.scanned)) Button({ state.go(Screen.OverviewCapture(id)) }, Modifier.fillMaxWidth()) {
                Text(if (i.overviews.isEmpty()) "Take the overview photo" else "Add an overview photo")
            }
            if (i.overviews.size > 1) Row { for (k in i.overviews.indices) OutlinedButton({ photo = k }, Modifier.padding(end = 4.dp)) { Text("${k + 1}" + if (k == photo) " •" else "") } }
            if (bmp != null && ov != null) {
                if (!i.locked) OutlinedButton({ adding = !adding }) { Text(if (adding) "Tap on the photo where the defect is…" else "Add a defect the app missed") }
                PhotoOverlay(bmp, Modifier.padding(vertical = 6.dp), onTap = { x, y ->
                    if (adding) {
                        val (mm, zone, quality) = Work.locate(i, photo, x, y)
                        val no = (i.defects.maxOfOrNull { it.no } ?: 0) + 1
                        val p3 = if (i.locating == "scan3d") Work.locate3d(i, photo, x, y) else null
                        state.save(i.copy(defects = i.defects + Defect(no = no, source = "added", photo = photo, nx = x, ny = y,
                            nr = i.settings.stickerDiameterMm / 2 / (i.lengthMm ?: 1000.0) * 0.8, xMm = mm?.x, yMm = mm?.y, quality = quality, zone = zone,
                            x3 = p3?.x, y3 = p3?.y, z3 = p3?.z)))
                        adding = false
                        state.go(Screen.DefectEdit(id, no))
                    } else {
                        val d = i.defects.filter { it.photo == photo && !it.scanPhoto }.minByOrNull { Math.hypot(it.nx - x, (it.ny - y) * ov.height / ov.width) }
                        if (d != null && Math.hypot(d.nx - x, (d.ny - y) * ov.height / ov.width) < 0.05) state.go(Screen.DefectEdit(id, d.no))
                    }
                }) { sz ->
                    for (d in i.defects.filter { it.photo == photo && !it.scanPhoto }) {
                        val c = Offset((d.nx * sz.width).toFloat(), (d.ny * sz.height).toFloat())
                        val col = when (d.status) { "confirmed" -> Green; "rejected" -> Color.Gray; else -> Amber }
                        drawCircle(col, (d.nr * sz.width).toFloat().coerceAtLeast(10f) + 6f, c, style = Stroke(4f))
                        label("${d.no}", c.x + 14f, c.y - 10f)
                    }
                }
                ov.messages.forEach { Text(it, fontSize = 13.sp) }
            }
            if (i.locating != "scan3d" && i.lengthMm != null && i.widthMm != null && i.defects.any { it.xMm != null || it.zone != null }) {
                Section("Panel map", "Unrolled panel with its zones")
                PanelMap(i) { state.go(Screen.DefectEdit(id, it)) }
            }
            Section("2 · Defects", "${i.defects.size} found · ${i.open} to review · ${i.confirmedDefects.size} confirmed")
            for (d in i.defects) {
                Row(Modifier.fillMaxWidth().clickable { state.go(Screen.DefectEdit(id, d.no)) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("${d.no}", Modifier.padding(end = 12.dp), fontWeight = FontWeight.Bold)
                    Column(Modifier.weight(1f)) {
                        Text("Zone ${d.zone ?: "—"} · ${i.settings.defectName(d.typeCode).ifBlank { "type not set" }}" + (d.severity?.let { " · severity $it" } ?: ""))
                        Text((if (d.xMm != null && i.locating == "scan3d") "along ${fmt(d.xMm)} across ${fmt(d.yMm)} mm (${d.quality})"
                            else if (d.xMm != null) "x ${fmt(d.xMm)} y ${fmt(d.yMm)} mm (${d.quality})" else "no position") +
                            " · ${d.closeUps.size} close-up(s)" + (if (d.text.isNotBlank()) " · \"${d.text}\"" else ""), fontSize = 13.sp)
                    }
                    Chip(d.status, statusColor(d.status))
                }
                HorizontalDivider()
            }
            Section("3 · Report")
            i.blockers().forEach { Text("• $it", color = Amber, fontSize = 13.sp) }
            Button({ state.go(Screen.ReportView(id)) }, Modifier.fillMaxWidth().height(52.dp)) { Text(if (i.locked) "Report" else "Report and confirmation") }
            if (i.status == "draft" && i.overviews.isEmpty() && i.scanShots.isEmpty()) OutlinedButton({ state.store.delete(i); state.version++; state.home() }, Modifier.fillMaxWidth()) { Text("Delete this empty draft") }
            ctx.hashCode()
        }
    }
}

/** The unrolled panel with its zone grid and the defects (tap a defect to open it). */
@Composable
fun PanelMap(i: Inspection, onOpen: (Int) -> Unit) {
    val l = i.lengthMm ?: return
    val w = i.widthMm ?: return
    val ratio = (l / w).toFloat().coerceIn(0.4f, 6f)
    val pts = i.defects.filter { it.status != "rejected" }.mapNotNull { d ->
        when {
            d.xMm != null -> Triple(d, d.xMm / l, d.yMm!! / w)
            d.zone != null -> zoneCentre(d.zone, i)?.let { Triple(d, it.first, it.second) }
            else -> null
        }
    }
    androidx.compose.foundation.layout.Box(Modifier.fillMaxWidth().aspectRatio(ratio)) {
        androidx.compose.foundation.Canvas(Modifier.fillMaxSize().pointerInput(pts) {
            detectTapGestures { o ->
                val x = o.x.toDouble() / size.width
                val y = o.y.toDouble() / size.height
                pts.minByOrNull { Math.hypot(it.second - x, it.third - y) }?.takeIf { Math.hypot(it.second - x, it.third - y) < 0.06 }?.let { onOpen(it.first.no) }
            }
        }) {
            drawRect(Color(0xFF2B2D31))
            for (c in 1 until i.cols) drawLine(Color.Gray, Offset(size.width * c / i.cols, 0f), Offset(size.width * c / i.cols, size.height))
            for (r in 1 until i.rows) drawLine(Color.Gray, Offset(0f, size.height * r / i.rows), Offset(size.width, size.height * r / i.rows))
            for (c in 0 until i.cols) label("${c + 1}", size.width * (c + 0.5f) / i.cols - 8, 30f, android.graphics.Color.LTGRAY)
            for (r in 0 until i.rows) label(PanelLocator.rowLabel(r), 6f, size.height * (r + 0.5f) / i.rows + 10, android.graphics.Color.LTGRAY)
            for ((d, x, y) in pts) {
                val c = Offset((x * size.width).toFloat(), (y * size.height).toFloat())
                drawCircle(when (d.status) { "confirmed" -> Green; else -> Amber }, 12f, c)
                label("${d.no}", c.x + 14, c.y + 10)
            }
        }
    }
}

/** Centre of a zone, from 0 to 1 along the length and the width. */
fun zoneCentre(zone: String, i: Inspection): Pair<Double, Double>? {
    val letters = zone.takeWhile { it.isLetter() }
    val col = zone.drop(letters.length).toIntOrNull() ?: return null
    var r = 0
    for (ch in letters) r = r * 26 + (ch - 'A' + 1)
    return ((col - 0.5) / i.cols) to ((r - 0.5) / i.rows)
}

/** Overview photo: live view with the markers and stickers found, then the photo's result to accept or retake. */
@Composable
fun OverviewCaptureScreen(state: AppState, id: Long) {
    val i = remember(state.version, id) { state.load(id) } ?: return run { state.back() }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val handle = remember { CameraHandle() }
    var live by remember { mutableStateOf<OverviewResult?>(null) }
    var result by remember { mutableStateOf<Triple<Overview, OverviewResult, Bitmap>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var learn by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val s = state.settings
    Column(Modifier.fillMaxSize()) {
        Header("Overview photo ${i.overviews.size + 1}", "Panel ${i.panelId}", onBack = { state.back() })
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            val r = result
            if (r == null) {
                CameraPreview(handle, s.camera, analyze = { bmp ->
                    val small = Images.scaled(bmp, 1280)
                    val res = Work.analyze(small, i.settings.copy(stickerColor = s.stickerColor), i)
                    scope.launch { live = res }
                }) {
                    val lr = live
                    if (lr != null) androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
                        drawResult(lr, size.width / lr.width, size.height / lr.height)
                    }
                }
                val lr = live
                Text(when {
                    lr == null -> "Looking…"
                    i.locating == "corners" -> "Corner markers ${lr.markers.count { it.id in s.markerIds }}/4 · stickers ${lr.stickers.size}"
                    i.locating == "map" -> "Map markers ${lr.markers.size} · stickers ${lr.stickers.size}"
                    i.locating == "scan3d" -> "Scan markers ${lr.markers.count { i.scan?.markers?.containsKey(it.id) == true }} (2 or more needed) · stickers ${lr.stickers.size}"
                    else -> "Stickers ${lr.stickers.size}"
                }, fontWeight = FontWeight.SemiBold)
                CameraControls(state, handle)
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                err?.let { Text(it, color = Red) }
                Button({
                    busy = true; err = null
                    val f = state.store.file(i.rootId, "originals/overview-${System.currentTimeMillis()}.jpg")
                    handle.takePhoto(ctx, f) { res ->
                        scope.launch {
                            res.onFailure { err = "Photo failed: ${it.message}"; busy = false }
                            res.onSuccess { file -> result = withContext(Dispatchers.Default) { Work.overview(state.store, i.copy(settings = i.settings.copy(stickerColor = s.stickerColor)), file) }; busy = false }
                        }
                    }
                }, Modifier.fillMaxWidth().height(56.dp), enabled = !busy) { Text("Take photo", fontSize = 18.sp) }
            } else {
                val (ov, res, bmp) = r
                PhotoOverlay(bmp, onTap = if (!learn) null else { x, y ->
                    val (h, sat, v) = Images.sampleHsv(bmp, (x * bmp.width).toInt(), (y * bmp.height).toInt())
                    val col = StickerColor((h - 12).coerceAtLeast(0), (h + 12).coerceAtMost(180), (sat * 0.5).toInt(), (v * 0.4).toInt())
                    state.updateSettings(state.settings.copy(stickerColor = col))
                    learn = false
                    scope.launch {
                        busy = true
                        val i2 = i.copy(settings = i.settings.copy(stickerColor = col))
                        val again = withContext(Dispatchers.Default) { Work.analyze(bmp, i2.settings, i2) }
                        result = Triple(ov.copy(messages = again.messages, markers = ov.markers), again, bmp)
                        state.save(state.load(id)!!.let { it.copy(settings = it.settings.copy(stickerColor = col)) })
                        busy = false
                    }
                }) { sz -> drawResult(res, sz.width / res.width, sz.height / res.height, numbers = true) }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                Text("${res.stickers.count { it.insidePanel }} sticker(s) found" + (if (res.rejectedBlobs > 0) " · ${res.rejectedBlobs} green thing(s) ignored (not round or wrong size)" else ""), fontWeight = FontWeight.SemiBold)
                res.messages.forEach { Text(it, fontSize = 13.sp) }
                val p = res.panel
                if (p != null && i.lengthMm != null && i.dimsSource != "measured") {
                    val off = maxOf(Math.abs(p.measuredLengthMm - i.lengthMm), Math.abs(p.measuredWidthMm - (i.widthMm ?: p.measuredWidthMm)))
                    if (off > i.settings.dimsToleranceMm) Text("Size check: measured differs by ${fmt(off)} mm (more than ${fmt(i.settings.dimsToleranceMm)} mm). Check the panel type and the corner labels.", color = Red)
                    else Text("Size check passed (within ${fmt(i.settings.dimsToleranceMm)} mm).", color = Green)
                }
                if (i.locating == "corners" && p == null) Text("The 4 corner labels were not all found: defects will have no position. Retake, or continue and pick zones by hand.", color = Amber)
                OutlinedButton({ learn = !learn }, Modifier.fillMaxWidth()) { Text(if (learn) "Tap a sticker on the photo…" else "Stickers missed? Learn the sticker colour") }
                Buttons {
                    OutlinedButton({ result = null; live = null }, Modifier.weight(1f)) { Text("Retake") }
                    Button({
                        val cur = state.load(id)!!
                        val (next, merged) = Work.accept(cur, ov, res)
                        state.save(next)
                        if (merged > 0) android.widget.Toast.makeText(ctx, "$merged sticker(s) already found on another photo", android.widget.Toast.LENGTH_LONG).show()
                        state.back()
                    }, Modifier.weight(1f)) { Text("Use this photo") }
                }
            }
        }
    }
}

/** Markers, panel outline and stickers of a result, scaled to the view. */
fun DrawScope.drawResult(r: OverviewResult, sx: Float, sy: Float, numbers: Boolean = false) {
    for (m in r.markers) {
        val path = Path().apply {
            moveTo((m.corners[0].x * sx).toFloat(), (m.corners[0].y * sy).toFloat())
            for (k in 1..3) lineTo((m.corners[k].x * sx).toFloat(), (m.corners[k].y * sy).toFloat())
            close()
        }
        drawPath(path, Color.Cyan, style = Stroke(3f))
    }
    r.panel?.let { p ->
        val path = Path().apply {
            moveTo((p.corners[0].x * sx).toFloat(), (p.corners[0].y * sy).toFloat())
            for (k in 1..3) lineTo((p.corners[k].x * sx).toFloat(), (p.corners[k].y * sy).toFloat())
            close()
        }
        drawPath(path, Color.Yellow, style = Stroke(3f))
    }
    r.stickers.forEachIndexed { k, s ->
        val c = Offset((s.blob.c.x * sx).toFloat(), (s.blob.c.y * sy).toFloat())
        drawCircle(if (s.insidePanel) Green else Color.Gray, (s.blob.major / 2 * sx).toFloat() + 6f, c, style = Stroke(4f))
        if (numbers) label("${k + 1}${s.zone?.let { " $it" } ?: ""}", c.x + 14f, c.y - 10f)
    }
}

/** Camera mode: automatic, locked after aiming, or manual ISO / shutter / focus; saved in the settings. */
@Composable
fun CameraControls(state: AppState, handle: CameraHandle) {
    val cam = state.settings.camera
    fun set(c: CameraPreset) = state.updateSettings(state.settings.copy(camera = c))
    Row(verticalAlignment = Alignment.CenterVertically) {
        for ((k, label) in AppSettings.CAMERA_MODES) OutlinedButton({ set(cam.copy(mode = k)) }, Modifier.padding(end = 4.dp)) {
            Text(if (cam.mode == k) "• ${label.substringBefore(" (")}" else label.substringBefore(" ("), fontSize = 12.sp)
        }
    }
    if (cam.mode == "lock") OutlinedButton({ handle.apply(cam, null); set(cam.copy()) }) { Text("Aim at the panel, then tap to re-lock", fontSize = 12.sp) }
    if (cam.mode == "manual") {
        val a = handle.abilities
        if (a != null && !a.manualSensor) Text("This camera doesn't allow manual control (${a.hardwareLevel}); use Lock.", color = Amber, fontSize = 13.sp)
        Text("ISO ${cam.iso}", fontSize = 13.sp)
        Slider(cam.iso.toFloat(), { set(cam.copy(iso = it.toInt())) }, valueRange = (a?.iso?.lower ?: 50).toFloat()..(a?.iso?.upper ?: 3200).toFloat())
        Text("Shutter ${fmt(cam.exposureMs, 1)} ms", fontSize = 13.sp)
        Slider(cam.exposureMs.toFloat(), { set(cam.copy(exposureMs = it.toDouble())) }, valueRange = 0.5f..100f)
        SwitchRow("Manual focus", cam.manualFocus) { set(cam.copy(manualFocus = it)) }
        if (cam.manualFocus) {
            Text("Focus ${fmt(cam.focusDiopters.toDouble(), 1)} dioptres (≈ ${if (cam.focusDiopters > 0) fmt(1000.0 / cam.focusDiopters) + " mm" else "far"})", fontSize = 13.sp)
            Slider(cam.focusDiopters, { set(cam.copy(focusDiopters = it)) }, valueRange = 0f..(a?.minFocusDiopters?.takeIf { it > 0 } ?: 10f))
        }
    }
}

@Suppress("unused")
private fun unusedFile(f: File) = f
