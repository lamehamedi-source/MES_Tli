package panelinspect.app

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import panelinspect.vision.CloseUpAnalyzer
import panelinspect.vision.Outline
import panelinspect.vision.P
import panelinspect.vision.PanelLocator

/** One defect: where it is, its close-ups and outline, what the inspector records, and the decision. */
@Composable
fun DefectScreen(state: AppState, id: Long, no: Int) {
    val i = remember(state.version, id) { state.load(id) } ?: return run { state.back() }
    val d = i.defects.firstOrNull { it.no == no } ?: return run { state.back() }
    val s = i.settings
    val ro = i.locked
    fun upd(f: (Defect) -> Defect) {
        val cur = state.load(id)!!
        state.save(cur.copy(defects = cur.defects.map { if (it.no == no) f(it) else it }))
    }
    val crop = remember(d.photo, d.nx, d.ny) { Report.crop(state.store, i, d) }
    Column(Modifier.fillMaxSize()) {
        Header("Defect $no", "Panel ${i.panelId} · ${d.source}", onBack = { state.back() }) { Chip(d.status, statusColor(d.status)) }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            if (crop != null) Image(crop.asImageBitmap(), null, Modifier.fillMaxWidth().height(220.dp), contentScale = ContentScale.Fit)
            Text("Zone ${d.zone ?: "—"}" + (if (d.xMm != null) " · x ${fmt(d.xMm)} mm, y ${fmt(d.yMm)} mm (${d.quality})" else "") +
                (d.diameterMm?.let { " · sticker ${fmt(it, 1)} mm" } ?: ""), fontWeight = FontWeight.SemiBold)

            Section("Zone", if (d.zone == null) "No position from the photo: pick the zone" else "Change it if needed")
            Column(Modifier.horizontalScroll(rememberScrollState())) {
                for (r in 0 until i.rows) Row {
                    for (c in 0 until i.cols) {
                        val z = "${PanelLocator.rowLabel(r)}${c + 1}"
                        val sel = z == d.zone
                        Button({ upd { it.copy(zone = z) } }, Modifier.padding(1.dp).width(52.dp).height(36.dp), enabled = !ro,
                            colors = if (sel) ButtonDefaults.buttonColors() else ButtonDefaults.outlinedButtonColors(),
                            contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) { Text(z, fontSize = 12.sp) }
                    }
                }
            }

            val lights = s.lightDirections
            if (lights.isNotEmpty()) {
                Section("Close-ups", "One photo per light direction" + if (s.closeUpRequired) " (required)" else " (optional)")
                for ((k, light) in lights.withIndex()) {
                    val c = d.closeUps.firstOrNull { it.light == light }
                    Row(Modifier.padding(vertical = 4.dp)) {
                        val thumb = remember(c?.photo) { c?.let { Images.load(state.store.file(i.rootId, it.photo))?.let { b -> Images.scaled(b, 400) } } }
                        if (thumb != null) Image(thumb.asImageBitmap(), null, Modifier.width(120.dp).height(90.dp), contentScale = ContentScale.Crop)
                        Column(Modifier.padding(start = 8.dp).weight(1f)) {
                            Text(light, fontWeight = FontWeight.SemiBold)
                            Text(c?.let { "Scale ${it.mmPerPx?.let { v -> fmt(v, 3) + " mm/px" } ?: "unknown (no sticker seen)"}" } ?: "Not taken", fontSize = 13.sp)
                            if (!ro) OutlinedButton({ state.go(Screen.CloseUpCapture(id, no, k)) }) { Text(if (c == null) "Take" else "Retake") }
                        }
                    }
                }
                if (d.closeUps.isNotEmpty()) {
                    Section("Outline", "Draw round the defect on a close-up: its size, and a training record")
                    Text(if (d.outline.size >= 3) "Length ${fmt(d.lengthMm, 1)} mm · width ${fmt(d.widthMm, 1)} mm · area ${fmt(d.areaMm2, 1)} mm²" else "No outline", fontSize = 13.sp)
                    if (!ro) OutlinedButton({ state.go(Screen.OutlineDraw(id, no, d.closeUps.indexOfFirst { it.light == lights.first() }.coerceAtLeast(0))) }) {
                        Text(if (d.outline.isEmpty()) "Draw outline" else "Redraw outline")
                    }
                }
            }

            if (s.stickerText != "off") {
                Section("Text or sign on the sticker", if (d.textSuggested.isNotBlank()) "Read by the app: \"${d.textSuggested}\" — check it" else null)
                TextIn("Text", d.text, enabled = !ro) { t -> upd { it.copy(text = t) } }
                if (d.textSuggested.isNotBlank() && d.text.isBlank() && !ro) OutlinedButton({ upd { it.copy(text = it.textSuggested) } }) { Text("Use \"${d.textSuggested}\"") }
            }

            Section("Type")
            Choice(s.defectTypes.map { it.code to "${it.code} — ${it.name}" }, d.typeCode ?: "", enabled = !ro) { c -> upd { it.copy(typeCode = c) } }
            Section("Severity")
            Row { for (v in 1..s.severityMax) OutlinedButton({ upd { it.copy(severity = v) } }, Modifier.padding(end = 4.dp), enabled = !ro) { Text(if (d.severity == v) "• $v" else "$v") } }
            TextIn("Notes", d.notes, enabled = !ro, lines = 2) { t -> upd { it.copy(notes = t) } }

            if (!ro) {
                val missing = buildList {
                    if (d.typeCode == null) add("type")
                    if (d.zone == null) add("zone")
                    if (s.closeUpRequired && d.closeUps.size < lights.size) add("close-ups")
                }
                Gap()
                if (missing.isNotEmpty()) Text("To confirm: ${missing.joinToString(", ")}", color = Amber, fontSize = 13.sp)
                Buttons {
                    Button({ upd { it.copy(status = "confirmed") }; state.back() }, Modifier.weight(1f), enabled = missing.isEmpty()) { Text("Confirm defect") }
                    OutlinedButton({ upd { it.copy(status = "rejected") }; state.back() }, Modifier.weight(1f)) { Text("Not a defect") }
                }
                if (d.status != "pending") OutlinedButton({ upd { it.copy(status = "pending") } }, Modifier.fillMaxWidth()) { Text("Back to review") }
            }
        }
    }
}

/** Close-up: live scale from the sticker and whether the smallest scratch is resolved; then the photo. */
@Composable
fun CloseUpCaptureScreen(state: AppState, id: Long, no: Int, light: Int) {
    val i = remember(id) { state.load(id) } ?: return run { state.back() }
    val s = i.settings
    val lightName = s.lightDirections.getOrElse(light) { "Close-up" }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val handle = remember { CameraHandle() }
    var scale by remember { mutableStateOf<Pair<Double, Int>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize()) {
        Header("Defect $no · close-up", lightName, onBack = { state.back() })
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            Text("Set the light: $lightName. Keep the green sticker and the defect in the frame.")
            CameraPreview(handle, state.settings.camera, analyze = { bmp ->
                val small = Images.scaled(bmp, 1280)
                val mat = Images.toBgr(small)
                val r = try { CloseUpAnalyzer.analyze(mat, s.vision()) } finally { mat.release() }
                scope.launch { scale = r?.let { it.mmPerPx to maxOf(small.width, small.height) } }
            })
            val sc = scale
            if (sc == null) Text("No sticker seen yet", color = Amber)
            else {
                // the photo has more pixels than the live frame: scale by the photo's work width
                val photoMmPerPx = sc.first * sc.second / s.workImageMaxPx.toDouble()
                val px = s.smallestScratchWidthMm / photoMmPerPx
                Text("About ${fmt(photoMmPerPx, 3)} mm per pixel on the photo: the smallest scratch (${fmt(s.smallestScratchWidthMm, 2)} mm) is ${fmt(px, 1)} px wide",
                    color = if (px >= 3) Green else Amber)
                if (px < 3) Text("Move closer (3 px or more is best)", color = Amber, fontSize = 13.sp)
            }
            CameraControls(state, handle)
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            err?.let { Text(it, color = Red) }
            Button({
                busy = true
                val f = state.store.file(i.rootId, "originals/closeup-${System.currentTimeMillis()}.jpg")
                handle.takePhoto(ctx, f) { res ->
                    scope.launch {
                        res.onFailure { err = "Photo failed: ${it.message}"; busy = false }
                        res.onSuccess { file ->
                            val c = withContext(Dispatchers.Default) { Work.closeUp(state.store, i, lightName, file) }
                            val suggested = if (s.stickerText == "suggest") withContext(Dispatchers.Default) {
                                Images.load(state.store.file(i.rootId, c.photo))?.let { Work.stickerText(it, s) } ?: ""
                            } else ""
                            val cur = state.load(id)!!
                            state.save(cur.copy(defects = cur.defects.map { d ->
                                if (d.no != no) d else d.copy(closeUps = d.closeUps.filter { it.light != lightName } + c,
                                    textSuggested = d.textSuggested.ifBlank { suggested })
                            }))
                            busy = false
                            state.back()
                        }
                    }
                }
            }, Modifier.fillMaxWidth().height(56.dp), enabled = !busy) { Text("Take close-up", fontSize = 18.sp) }
        }
    }
}

/** Draw round the defect with a finger on the close-up. */
@Composable
fun OutlineScreen(state: AppState, id: Long, no: Int, photo: Int) {
    val i = remember(id) { state.load(id) } ?: return run { state.back() }
    val d = i.defects.first { it.no == no }
    var k by remember { mutableStateOf(photo.coerceIn(0, (d.closeUps.size - 1).coerceAtLeast(0))) }
    val c = d.closeUps.getOrNull(k) ?: return run { state.back() }
    val bmp = remember(c.photo) { Images.load(state.store.file(i.rootId, c.photo)) } ?: return run { state.back() }
    val pts = remember { mutableStateListOf<Offset>().apply { if (d.outlinePhoto == k) addAll(d.outline.map { Offset(it[0].toFloat(), it[1].toFloat()) }) } }
    Column(Modifier.fillMaxSize()) {
        Header("Defect $no · outline", c.light, onBack = { state.back() })
        Column(Modifier.padding(12.dp)) {
            Text("Draw round the defect with your finger (not the sticker).", fontSize = 13.sp)
            if (d.closeUps.size > 1) Row { d.closeUps.forEachIndexed { n, cu -> OutlinedButton({ k = n; pts.clear() }, Modifier.padding(end = 4.dp)) { Text(if (n == k) "• ${cu.light}" else cu.light, fontSize = 12.sp) } } }
            Box(Modifier.fillMaxWidth().aspectRatio(bmp.width.toFloat() / bmp.height)) {
                Image(bmp.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds)
                Canvas(Modifier.fillMaxSize().pointerInput(Unit) {
                    detectDragGestures(onDragStart = { o -> pts.clear(); pts += Offset(o.x / size.width, o.y / size.height) }) { ch, _ ->
                        pts += Offset(ch.position.x / size.width, ch.position.y / size.height)
                    }
                }) {
                    if (pts.size > 1) {
                        val path = Path().apply {
                            moveTo(pts[0].x * size.width, pts[0].y * size.height)
                            for (q in pts.drop(1)) lineTo(q.x * size.width, q.y * size.height)
                            close()
                        }
                        drawPath(path, Color.Magenta, style = Stroke(4f))
                    }
                }
            }
            val simplified = pts.filterIndexed { n, _ -> n % maxOf(1, pts.size / 60) == 0 }
            val sz = if (simplified.size >= 3 && c.mmPerPx != null)
                Outline.measure(simplified.map { P(it.x.toDouble() * bmp.width, it.y.toDouble() * bmp.height) }, c.mmPerPx) else null
            Text(sz?.let { "Length ${fmt(it.lengthMm, 1)} mm · width ${fmt(it.widthMm, 1)} mm" } ?: if (c.mmPerPx == null) "No scale on this photo (sticker not seen): size not measured" else "", fontSize = 13.sp)
            Buttons {
                OutlinedButton({ pts.clear() }, Modifier.weight(1f)) { Text("Clear") }
                Button({
                    val cur = state.load(id)!!
                    state.save(cur.copy(defects = cur.defects.map {
                        if (it.no != no) it else it.copy(outline = simplified.map { q -> listOf(q.x.toDouble(), q.y.toDouble()) }, outlinePhoto = k,
                            lengthMm = sz?.lengthMm, widthMm = sz?.widthMm, areaMm2 = sz?.areaMm2)
                    }))
                    state.back()
                }, Modifier.weight(1f), enabled = simplified.size >= 3) { Text("Save outline") }
            }
        }
    }
}

@Suppress("unused")
private fun keep(b: Bitmap) = b
