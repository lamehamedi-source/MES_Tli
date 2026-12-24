package panelinspect.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import panelinspect.vision.Marker
import panelinspect.vision.MarkerDetector
import panelinspect.vision.ScanModel

/**
 * The 3D scan: photos walking round the panel (tool and boundary markers in view, about 70 % overlap), then the
 * reconstruction on the phone; the result is checked and used, or more photos are added.
 */
@Composable
fun ScanCaptureScreen(state: AppState, id: Long) {
    val i = remember(state.version, id) { state.load(id) } ?: return run { state.back() }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val handle = remember { CameraHandle() }
    val s = i.settings
    val p = remember(s) { s.scanParams() }
    var live by remember { mutableStateOf<Pair<List<Marker>, Pair<Int, Int>>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf("") }
    var result by remember { mutableStateOf<ScanModel?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    val seen = i.scanShots.flatMap { it.markerIds }.groupingBy { it }.eachCount()
    Column(Modifier.fillMaxSize()) {
        Header("3D scan · ${i.scanShots.size} photo(s)", "Panel ${i.panelId}", onBack = { state.back() })
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            val r = result
            if (r == null) {
                Text(if (s.scanOrder == "bare") "Scan the bare panel: walk round it and take a photo every step, at two heights, " +
                    "each overlapping the last by about 70 %. Keep 4 or more markers in view. Place the stickers afterwards."
                else "Stickers on: walk round the panel and take a photo every step, at two heights, about 70 % overlap. " +
                    "The scan also finds the stickers.", fontSize = 13.sp)
                CameraPreview(handle, state.settings.camera, analyze = { bmp ->
                    val small = Images.scaled(bmp, 1280)
                    val m = Images.toBgr(small)
                    val found = try { MarkerDetector.detect(m) } finally { m.release() }
                    val ms = found.filter { it.id in p.boundaryIds || it.id in p.toolIds }
                    scope.launch { live = ms to (small.width to small.height) }
                }) {
                    val lv = live
                    if (lv != null) androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
                        val sx = size.width / lv.second.first; val sy = size.height / lv.second.second
                        for (m in lv.first) {
                            val path = Path().apply {
                                moveTo((m.corners[0].x * sx).toFloat(), (m.corners[0].y * sy).toFloat())
                                for (k in 1..3) lineTo((m.corners[k].x * sx).toFloat(), (m.corners[k].y * sy).toFloat())
                                close()
                            }
                            val col = if ((seen[m.id] ?: 0) >= 2) Green else if (m.id in p.boundaryIds) Color.Cyan else Color.Yellow
                            drawPath(path, col, style = Stroke(3f))
                            label("${m.id}", (m.center.x * sx).toFloat() + 8f, (m.center.y * sy).toFloat(), android.graphics.Color.WHITE)
                        }
                    }
                }
                val lv = live
                Text("Markers in view: ${lv?.first?.size ?: 0} (boundary ${lv?.first?.count { it.id in p.boundaryIds } ?: 0}, " +
                    "tool ${lv?.first?.count { it.id in p.toolIds } ?: 0})" + if ((lv?.first?.size ?: 0) < 4) " · move back or turn to see 4 or more" else "",
                    fontWeight = FontWeight.SemiBold)
                Text("Markers on 2 or more photos: ${seen.count { it.value >= 2 }} · on one photo only: ${seen.count { it.value == 1 }}" +
                    " (green: already covered)", fontSize = 13.sp)
                CameraControls(state, handle)
                err?.let { Text(it, color = Red) }
                if (busy) { LinearProgressIndicator(Modifier.fillMaxWidth()); Text(progress, fontSize = 13.sp) }
                Button({
                    busy = true; err = null; progress = "Saving the photo"
                    val f = state.store.file(i.rootId, "originals/scan-${System.currentTimeMillis()}.jpg")
                    handle.takePhoto(ctx, f) { res ->
                        scope.launch {
                            res.onFailure { err = "Photo failed: ${it.message}"; busy = false }
                            res.onSuccess { file ->
                                val shot = withContext(Dispatchers.Default) { Work.scanShot(state.store, i, file) }
                                val cur = state.load(id)!!
                                state.save(cur.copy(scanShots = cur.scanShots + shot))
                                if (shot.markerIds.isEmpty()) err = "No scan marker on this photo: it will not help. Keep markers in view."
                                busy = false
                            }
                        }
                    }
                }, Modifier.fillMaxWidth().height(56.dp), enabled = !busy) { Text("Take scan photo ${i.scanShots.size + 1}", fontSize = 18.sp) }
                Buttons {
                    OutlinedButton({
                        val cur = state.load(id)!!
                        if (cur.scanShots.isNotEmpty()) state.save(cur.copy(scanShots = cur.scanShots.dropLast(1)))
                    }, Modifier.weight(1f), enabled = !busy && i.scanShots.isNotEmpty()) { Text("Remove last") }
                    Button({
                        busy = true; err = null
                        scope.launch {
                            val m = withContext(Dispatchers.Default) {
                                runCatching { Work.runScan(state.store, state.load(id)!!) { t -> scope.launch { progress = t } } }
                            }
                            m.onSuccess { result = it }.onFailure { err = "The 3D panel could not be built: ${it.message}" }
                            busy = false
                        }
                    }, Modifier.weight(1f), enabled = !busy && i.scanShots.size >= 2) { Text("Build the 3D panel") }
                }
                if (i.scanShots.size < s.scanMinPhotos) Text("${s.scanMinPhotos} or more photos are recommended.", color = Amber, fontSize = 13.sp)
            } else {
                if (r.ok) {
                    val preview = Work.applyScan(i, r)
                    Panel3dView(r, preview, null, {})
                    Text("Panel ${fmt(r.surface!!.lengthMm)} × ${fmt(r.surface!!.widthMm)} mm along the surface · ${r.photosPlaced} of ${i.scanShots.size} photos placed",
                        fontWeight = FontWeight.SemiBold)
                } else Text("The 3D panel could not be built.", color = Red, fontWeight = FontWeight.SemiBold)
                r.messages.forEach { Text(it, fontSize = 13.sp) }
                if (r.ok && r.rmsPx > 2.0) Text("The photos fit together poorly (${fmt(r.rmsPx, 1)} px): check that nothing moved.", color = Amber)
                Buttons {
                    OutlinedButton({ result = null }, Modifier.weight(1f)) { Text("Add photos") }
                    Button({
                        state.save(Work.applyScan(state.load(id)!!, r))
                        state.back()
                    }, Modifier.weight(1f), enabled = r.ok) { Text("Use this scan") }
                }
                OutlinedButton({
                    val cur = state.load(id)!!
                    state.save(cur.copy(scanShots = emptyList(), scan = null, defects = cur.defects.filterNot { it.source == "scan" && it.status == "pending" })); result = null
                }, Modifier.fillMaxWidth()) { Text("Start the scan again") }
            }
        }
    }
}
