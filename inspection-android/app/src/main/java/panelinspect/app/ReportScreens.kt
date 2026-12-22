package panelinspect.app

import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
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
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Report: what is missing, confirmation by the inspector (name, optional signature), then the files. */
@Composable
fun ReportScreen(state: AppState, id: Long) {
    val i = remember(state.version, id) { state.load(id) } ?: return run { state.back() }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(i.confirmedBy ?: i.inspector) }
    var busy by remember { mutableStateOf(false) }
    var zip by remember { mutableStateOf<File?>(null) }
    val strokes = remember { mutableStateListOf<List<Offset>>() }
    var current by remember { mutableStateOf<List<Offset>>(emptyList()) }
    val saveZip = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
        val z = zip
        if (uri != null && z != null) ctx.contentResolver.openOutputStream(uri)?.use { out -> z.inputStream().use { it.copyTo(out) } }
    }
    fun build(then: (File) -> Unit) {
        busy = true
        scope.launch { val f = withContext(Dispatchers.IO) { Report.exportZip(ctx, state.store, state.load(id)!!) }; zip = f; busy = false; then(f) }
    }
    Column(Modifier.fillMaxSize()) {
        Header("Report", "Panel ${i.panelId} · revision ${i.revision}", onBack = { state.back() }) { Chip(i.status, statusColor(i.status)) }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
            InfoCard(i)
            Text("${i.confirmedDefects.size} defect(s) confirmed · ${i.defects.count { it.status == "rejected" }} rejected · ${i.open} to review", fontWeight = FontWeight.SemiBold)
            for (d in i.confirmedDefects) Text("${d.no}. zone ${d.zone ?: "—"} · ${i.settings.defectName(d.typeCode)} · severity ${d.severity ?: "—"}" +
                (d.lengthMm?.let { " · ${fmt(it, 1)} mm" } ?: "") + (if (d.text.isNotBlank()) " · \"${d.text}\"" else ""), fontSize = 14.sp)
            if (i.status == "draft") {
                Section("Confirmation", "The inspector confirms the visual defects report")
                i.blockers().forEach { Text("• $it", color = Amber) }
                TextIn("Inspector name", name) { name = it }
                if (i.settings.signature) {
                    Text("Signature", fontSize = 13.sp)
                    Canvas(Modifier.fillMaxWidth().height(140.dp).background(Color.White).pointerInput(Unit) {
                        detectDragGestures(onDragStart = { current = listOf(it) }, onDragEnd = { strokes += current; current = emptyList() }) { ch, _ ->
                            current = current + ch.position
                        }
                    }) {
                        for (st in strokes + listOf(current)) for (k in 1 until st.size) drawLine(Color.Black, st[k - 1], st[k], 4f)
                    }
                    OutlinedButton({ strokes.clear() }) { Text("Clear signature") }
                }
                Text(if (i.settings.lockAfterConfirm) "Once confirmed, this revision is locked; a change makes a new revision." else "This revision stays editable after confirmation (setting).", fontSize = 13.sp)
                Button({
                    var sig: String? = null
                    if (i.settings.signature && strokes.isNotEmpty()) {
                        val bmp = Bitmap.createBitmap(600, 200, Bitmap.Config.ARGB_8888)
                        val cv = android.graphics.Canvas(bmp)
                        cv.drawColor(android.graphics.Color.WHITE)
                        val p = android.graphics.Paint().apply { strokeWidth = 4f; color = android.graphics.Color.BLACK; isAntiAlias = true }
                        val maxX = strokes.flatten().maxOf { it.x }.coerceAtLeast(1f); val maxY = strokes.flatten().maxOf { it.y }.coerceAtLeast(1f)
                        val k = minOf(600f / maxX, 200f / maxY)
                        for (st in strokes) for (n in 1 until st.size) cv.drawLine(st[n - 1].x * k, st[n - 1].y * k, st[n].x * k, st[n].y * k, p)
                        sig = "signature-rev${i.revision}.png"
                        state.store.file(i.rootId, sig).outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    }
                    state.save(i.copy(status = "confirmed", confirmedBy = name.trim(), confirmedAt = nowText(), signature = sig))
                    build { }
                }, Modifier.fillMaxWidth().height(52.dp), enabled = i.readyToConfirm() && name.isNotBlank() && (!i.settings.signature || strokes.isNotEmpty())) {
                    Text("Confirm the report")
                }
            } else {
                Text("Confirmed by ${i.confirmedBy} on ${i.confirmedAt}", color = Green, fontWeight = FontWeight.SemiBold)
            }
            Section("Files", listOfNotNull(if (i.settings.reportPdf) "PDF" else null, if (i.settings.reportCsv) "CSV" else null, "data (JSON)", "photos").joinToString(", ") + " in one zip")
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            Buttons {
                OutlinedButton({
                    busy = true
                    scope.launch {
                        val files = withContext(Dispatchers.IO) { Report.write(ctx, state.store, state.load(id)!!) }
                        busy = false
                        files.firstOrNull { it.name.endsWith(".pdf") }?.let { viewFile(ctx, exportCopy(ctx, it), "application/pdf") }
                    }
                }, Modifier.weight(1f), enabled = i.settings.reportPdf) { Text("Open PDF") }
                OutlinedButton({ build { shareFile(ctx, it, "application/zip") } }, Modifier.weight(1f)) { Text("Share zip") }
            }
            OutlinedButton({ build { saveZip.launch(it.name) } }, Modifier.fillMaxWidth()) { Text("Save zip on the device") }
            if (i.status == "confirmed") {
                Section("Change after confirmation")
                Button({ val n = state.store.newRevision(i); state.version++; state.home(); state.go(Screen.Inspect(n.id)) }, Modifier.fillMaxWidth()) {
                    Text("New revision ${i.revision + 1}")
                }
            }
        }
    }
}
