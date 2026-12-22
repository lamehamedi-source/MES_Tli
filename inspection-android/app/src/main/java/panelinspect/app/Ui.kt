package panelinspect.app

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import java.io.File
import java.util.Locale

val Green = Color(0xFF2E9E4F)
val Amber = Color(0xFFE0A200)
val Red = Color(0xFFD03A2F)

fun fmt(v: Double?, d: Int = 0) = if (v == null) "—" else String.format(Locale.ROOT, "%.${d}f", v)

@Composable
fun Header(title: String, sub: String? = null, onBack: (() -> Unit)? = null, actions: @Composable () -> Unit = {}) {
    Surface(color = MaterialTheme.colorScheme.primaryContainer) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) TextButton(onClick = onBack) { Text("‹ Back") }
            Column(Modifier.weight(1f).padding(start = 8.dp)) {
                Text(title, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                if (sub != null) Text(sub, fontSize = 13.sp)
            }
            actions()
        }
    }
}

@Composable
fun Section(title: String, note: String? = null) {
    Spacer(Modifier.height(14.dp))
    Text(title, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
    if (note != null) Text(note, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Spacer(Modifier.height(4.dp))
}

@Composable
fun TextIn(label: String, value: String, enabled: Boolean = true, lines: Int = 1, onChange: (String) -> Unit) {
    OutlinedTextField(value, onChange, label = { Text(label) }, enabled = enabled, singleLine = lines == 1, minLines = lines,
        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp))
}

/** A number field that keeps what is typed until it parses. */
@Composable
fun NumIn(label: String, value: Double?, enabled: Boolean = true, onChange: (Double?) -> Unit) {
    var text by remember(value == null) { mutableStateOf(value?.let { fmtPlain(it) } ?: "") }
    LaunchedEffect(value) { if (text.replace(',', '.').toDoubleOrNull() != value) text = value?.let { fmtPlain(it) } ?: "" }
    OutlinedTextField(text, { t -> text = t; onChange(t.replace(',', '.').toDoubleOrNull()) }, label = { Text(label) },
        enabled = enabled, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp))
}

fun fmtPlain(v: Double): String = if (v == Math.floor(v) && Math.abs(v) < 1e9) v.toLong().toString() else v.toString()

@Composable
fun Choice(options: List<Pair<String, String>>, selected: String, enabled: Boolean = true, onSelect: (String) -> Unit) {
    Column {
        for ((key, label) in options) Row(
            Modifier.fillMaxWidth().selectable(selected == key, enabled) { onSelect(key) }.padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RadioButton(selected == key, { onSelect(key) }, enabled = enabled)
            Text(label)
        }
    }
}

@Composable
fun SwitchRow(label: String, value: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Switch(value, onChange, enabled = enabled)
    }
}

@Composable
fun CheckRow(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onChange(!value) }, verticalAlignment = Alignment.CenterVertically) {
        Checkbox(value, onChange)
        Text(label)
    }
}

@Composable
fun Chip(text: String, color: Color) {
    Surface(color = color.copy(alpha = 0.15f), shape = MaterialTheme.shapes.small) {
        Text(text, color = color, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
    }
}

fun statusColor(s: String) = when (s) { "confirmed" -> Green; "rejected" -> Color.Gray; "superseded" -> Color.Gray; else -> Amber }

/** A photo with a drawing on top; taps give positions from 0 to 1. */
@Composable
fun PhotoOverlay(
    bmp: Bitmap,
    modifier: Modifier = Modifier,
    onTap: ((Double, Double) -> Unit)? = null,
    draw: DrawScope.(Size) -> Unit = {},
) {
    Box(modifier.fillMaxWidth().aspectRatio(bmp.width.toFloat() / bmp.height)) {
        Image(bmp.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds)
        Canvas(Modifier.fillMaxSize().let { m ->
            if (onTap == null) m else m.pointerInput(bmp) {
                detectTapGestures { o -> onTap(o.x.toDouble() / size.width, o.y.toDouble() / size.height) }
            }
        }) { draw(size) }
    }
}

@Composable
fun Buttons(content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { content() }
}

@Composable
fun Gap(h: Int = 8) = Spacer(Modifier.height(h.dp).width(h.dp))

fun shareFile(ctx: Context, file: File, mime: String) {
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
    val send = Intent(Intent.ACTION_SEND).apply { type = mime; putExtra(Intent.EXTRA_STREAM, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    ctx.startActivity(Intent.createChooser(send, "Share ${file.name}"))
}

fun viewFile(ctx: Context, file: File, mime: String) {
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
    runCatching {
        ctx.startActivity(Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, mime); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) })
    }
}

/** Copies a file into the shareable exports folder. */
fun exportCopy(ctx: Context, file: File): File {
    val out = File(File(ctx.cacheDir, "exports").apply { mkdirs() }, file.name)
    file.copyTo(out, overwrite = true)
    return out
}
