package panelinspect.app

import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import panelinspect.vision.PanelLocator
import panelinspect.vision.PanelSurface
import panelinspect.vision.ScanModel
import panelinspect.vision.V3
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.ShortBuffer
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.tan

/**
 * The camera of the 3D view: it turns round the panel's centre ([yaw] round the vertical, [pitch] above the tool
 * plane) at a distance set by [zoom]. [matrix] is projection × view (column-major, as OpenGL takes it).
 */
class Orbit3d(val centre: V3, val size: Double, val yaw: Float, val pitch: Float, val zoom: Float, val aspect: Float) {
    val eye: V3 = centre + V3(cos(pitch.toDouble()) * cos(yaw.toDouble()), cos(pitch.toDouble()) * sin(yaw.toDouble()), sin(pitch.toDouble())) * (1.7 * size / zoom)
    val matrix: FloatArray = run {
        val f = (eye - centre).unit()                    // from the centre to the eye (camera looks along -f)
        val s = V3(0.0, 0.0, 1.0).cross(f).unit()        // right
        val u = f.cross(s)                               // up
        val view = floatArrayOf(
            s.x.toFloat(), u.x.toFloat(), f.x.toFloat(), 0f,
            s.y.toFloat(), u.y.toFloat(), f.y.toFloat(), 0f,
            s.z.toFloat(), u.z.toFloat(), f.z.toFloat(), 0f,
            -s.dot(eye).toFloat(), -u.dot(eye).toFloat(), -f.dot(eye).toFloat(), 1f,
        )
        val dist = eye.dist(centre)
        val near = (dist - 1.5 * size).coerceAtLeast(dist * 0.05).toFloat()
        val far = (dist + 1.5 * size).toFloat()
        val t = 1f / tan(Math.toRadians(20.0)).toFloat()
        val proj = floatArrayOf(
            t / aspect, 0f, 0f, 0f,
            0f, t, 0f, 0f,
            0f, 0f, (far + near) / (near - far), -1f,
            0f, 0f, 2 * far * near / (near - far), 0f,
        )
        FloatArray(16) { k -> val c = k / 4; val r = k % 4; (0..3).fold(0f) { a, m -> a + proj[m * 4 + r] * view[c * 4 + m] } }
    }

    /** Screen position of a point in a view of [w] × [h] pixels; null when behind the camera. */
    fun project(p: V3, w: Float, h: Float): Offset? {
        val m = matrix
        val x = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]
        val y = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]
        val ww = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15]
        if (ww <= 1e-6) return null
        return Offset(((x / ww + 1) / 2 * w).toFloat(), ((1 - y / ww) / 2 * h).toFloat())
    }

    /** True when the surface at [p] with outward normal [n] faces the viewer. */
    fun facing(p: V3, n: V3) = n.dot(eye - p) > 0
}

/** Draws the panel surface with OpenGL ES 2 (shaded by a light at the viewer). */
class SurfaceRenderer(private val mesh: PanelSurface.Mesh) : GLSurfaceView.Renderer {
    @Volatile var orbit: Orbit3d? = null
    private var program = 0
    private val pos: FloatBuffer = buffer(mesh.pos)
    private val nrm: FloatBuffer = buffer(mesh.nrm)
    private val idx: ShortBuffer = ByteBuffer.allocateDirect(mesh.idx.size * 2).order(ByteOrder.nativeOrder()).asShortBuffer()
        .apply { put(ShortArray(mesh.idx.size) { mesh.idx[it].toShort() }); position(0) }

    private fun buffer(a: FloatArray) = ByteBuffer.allocateDirect(a.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(a); position(0) }

    override fun onSurfaceCreated(gl: javax.microedition.khronos.opengles.GL10?, config: javax.microedition.khronos.egl.EGLConfig?) {
        fun shader(type: Int, src: String) = GLES20.glCreateShader(type).also { GLES20.glShaderSource(it, src); GLES20.glCompileShader(it) }
        val vs = shader(GLES20.GL_VERTEX_SHADER, """
            uniform mat4 uMvp; uniform vec3 uLight;
            attribute vec3 aPos; attribute vec3 aNrm;
            varying float vShade;
            void main() { gl_Position = uMvp * vec4(aPos, 1.0); vShade = 0.30 + 0.70 * abs(dot(normalize(aNrm), uLight)); }
        """.trimIndent())
        val fs = shader(GLES20.GL_FRAGMENT_SHADER, """
            precision mediump float; varying float vShade; uniform vec3 uColor;
            void main() { gl_FragColor = vec4(uColor * vShade, 1.0); }
        """.trimIndent())
        program = GLES20.glCreateProgram().also { GLES20.glAttachShader(it, vs); GLES20.glAttachShader(it, fs); GLES20.glLinkProgram(it) }
        GLES20.glClearColor(0.16f, 0.17f, 0.19f, 1f)
        GLES20.glEnable(GLES20.GL_DEPTH_TEST)
    }

    override fun onSurfaceChanged(gl: javax.microedition.khronos.opengles.GL10?, width: Int, height: Int) = GLES20.glViewport(0, 0, width, height)

    override fun onDrawFrame(gl: javax.microedition.khronos.opengles.GL10?) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
        val o = orbit ?: return
        GLES20.glUseProgram(program)
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "uMvp"), 1, false, o.matrix, 0)
        val l = (o.eye - o.centre).unit()
        GLES20.glUniform3f(GLES20.glGetUniformLocation(program, "uLight"), l.x.toFloat(), l.y.toFloat(), l.z.toFloat())
        GLES20.glUniform3f(GLES20.glGetUniformLocation(program, "uColor"), 0.55f, 0.57f, 0.62f)
        val ap = GLES20.glGetAttribLocation(program, "aPos"); val an = GLES20.glGetAttribLocation(program, "aNrm")
        GLES20.glEnableVertexAttribArray(ap); GLES20.glVertexAttribPointer(ap, 3, GLES20.GL_FLOAT, false, 0, pos)
        GLES20.glEnableVertexAttribArray(an); GLES20.glVertexAttribPointer(an, 3, GLES20.GL_FLOAT, false, 0, nrm)
        GLES20.glDrawElements(GLES20.GL_TRIANGLES, mesh.idx.size, GLES20.GL_UNSIGNED_SHORT, idx)
    }
}

private val isRobolectric = Build.FINGERPRINT == "robolectric"

/**
 * The panel in 3D: surface, zone grid with labels, the boundary markers and the numbered defects. Drag to turn,
 * pinch to zoom, tap a defect to select it.
 */
@Composable
fun Panel3dView(scan: ScanModel, i: Inspection, selected: Int?, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val surface = scan.surface ?: return
    val mesh = remember(scan) { surface.mesh() }
    val centre = remember(scan) { surface.at(0.5, 0.5).let { V3(it.x, it.y, it.z * 0.6) } }
    val size = remember(scan) { maxOf(surface.lengthMm, surface.widthMm) }
    var yaw by remember { mutableFloatStateOf(-2.0f) }
    var pitch by remember { mutableFloatStateOf(0.75f) }
    var zoom by remember { mutableFloatStateOf(1f) }
    val renderer = remember(scan) { if (isRobolectric) null else SurfaceRenderer(mesh) }
    val glView = remember(scan) { arrayOfNulls<GLSurfaceView>(1) }
    val defects = i.defects.filter { it.status != "rejected" && it.x3 != null }
    Box(modifier.fillMaxWidth().aspectRatio(4f / 3f).background(Color(0xFF292B30)).testTag("view3d")) {
        if (renderer != null) AndroidView(factory = { c ->
            GLSurfaceView(c).apply {
                setEGLContextClientVersion(2)
                setEGLConfigChooser(8, 8, 8, 8, 16, 0)
                setRenderer(renderer)
                renderMode = GLSurfaceView.RENDERMODE_WHEN_DIRTY
            }
        }, update = { v -> glView[0] = v }, modifier = Modifier.fillMaxSize())
        Canvas(Modifier.fillMaxSize()
            .pointerInput(scan) {
                detectTransformGestures { _, pan, zoomBy, _ ->
                    yaw -= pan.x * 0.008f
                    pitch = (pitch + pan.y * 0.008f).coerceIn(-0.2f, 1.5f)
                    zoom = (zoom * zoomBy).coerceIn(0.4f, 6f)
                }
            }
            .pointerInput(scan, defects) {
                detectTapGestures { t ->
                    val o = Orbit3d(centre, size, yaw, pitch, zoom, this.size.width.toFloat() / this.size.height)
                    defects.mapNotNull { d -> o.project(V3(d.x3!!, d.y3!!, d.z3!!), this.size.width.toFloat(), this.size.height.toFloat())?.let { d to it } }
                        .minByOrNull { (it.second - t).getDistance() }?.takeIf { (it.second - t).getDistance() < 60f }?.let { onSelect(it.first.no) }
                }
            }
        ) {
            val o = Orbit3d(centre, size, yaw, pitch, zoom, this.size.width / this.size.height)
            renderer?.orbit = o
            glView[0]?.requestRender()
            val w = this.size.width; val h = this.size.height
            fun seg(a: Pair<Double, Double>, b: Pair<Double, Double>, color: Color, width: Float) {
                val pa = surface.at(a.first, a.second); val pb = surface.at(b.first, b.second)
                val mid = surface.at((a.first + b.first) / 2, (a.second + b.second) / 2)
                val n = surface.normal(mid.x, surface.param(mid)[1])
                if (!o.facing(mid, n)) return
                val sa = o.project(pa, w, h) ?: return; val sb = o.project(pb, w, h) ?: return
                drawLine(color, sa, sb, width)
            }
            // zone grid: columns along the length, rows across the curve; the outline stronger
            val steps = 24
            for (c in 0..i.cols) for (k in 0 until steps) seg(c.toDouble() / i.cols to k.toDouble() / steps, c.toDouble() / i.cols to (k + 1.0) / steps,
                if (c == 0 || c == i.cols) Color.White else Color(0xFFB0B4BC), if (c == 0 || c == i.cols) 3f else 1.5f)
            for (r in 0..i.rows) for (k in 0 until steps) seg(k.toDouble() / steps to r.toDouble() / i.rows, (k + 1.0) / steps to r.toDouble() / i.rows,
                if (r == 0 || r == i.rows) Color.White else Color(0xFFB0B4BC), if (r == 0 || r == i.rows) 3f else 1.5f)
            for (c in 0 until i.cols) for (r in 0 until i.rows) {
                val p = surface.at((c + 0.5) / i.cols, (r + 0.5) / i.rows)
                if (!o.facing(p, surface.normal(p.x, surface.param(p)[1]))) continue
                o.project(p, w, h)?.let { label(PanelLocator.rowLabel(r) + (c + 1), it.x - 14f, it.y + 8f, android.graphics.Color.argb(150, 220, 220, 220)) }
            }
            // start corner
            o.project(surface.at(0.0, 0.0), w, h)?.let { drawCircle(Color.White, 7f, it); label("start", it.x + 8f, it.y + 26f, android.graphics.Color.WHITE) }
            // markers
            for ((_, c) in scan.markers) {
                val m = V3.mean(c)
                o.project(m, w, h)?.let { drawRect(Color.Cyan, it - Offset(4f, 4f), androidx.compose.ui.geometry.Size(8f, 8f)) }
            }
            // defects
            for (d in defects) {
                val p = V3(d.x3!!, d.y3!!, d.z3!!)
                val s = o.project(p, w, h) ?: continue
                val visible = o.facing(p, surface.normal(p.x, surface.param(p)[1]))
                val col = when (d.status) { "confirmed" -> Green; else -> Amber }.copy(alpha = if (visible) 1f else 0.35f)
                drawCircle(col, if (d.no == selected) 16f else 11f, s)
                if (d.no == selected) drawCircle(Color.White, 22f, s, style = Stroke(4f))
                label("${d.no}", s.x + 14f, s.y - 10f)
            }
        }
    }
}

/** The table of 3D positions: number, zone, type and the chosen columns; tap a row to select its defect. */
@Composable
fun Defect3dTable(i: Inspection, selected: Int?, onSelect: (Int) -> Unit) {
    val cols = AppSettings.TABLE_COLUMNS.filter { it.first in i.settings.tableColumns }
    val widths = mapOf("no" to 40, "zone" to 56, "type" to 96, "severity" to 64, "position" to 96, "status" to 88)
    Column(Modifier.horizontalScroll(rememberScrollState()).testTag("table3d")) {
        Row(Modifier.padding(vertical = 4.dp)) {
            for ((k, title) in cols) Text(title, Modifier.width((widths[k] ?: 76).dp), fontWeight = FontWeight.Bold, fontSize = 13.sp)
        }
        HorizontalDivider()
        for (d in i.defects) {
            val sel = d.no == selected
            Row(Modifier.clickable { onSelect(d.no) }
                .background(if (sel) MaterialTheme.colorScheme.primaryContainer else Color.Transparent).padding(vertical = 6.dp)) {
                for ((k, _) in cols) Text(Report.cell3d(i, d, k), Modifier.width((widths[k] ?: 76).dp), fontSize = 13.sp,
                    fontWeight = if (sel) FontWeight.Bold else FontWeight.Normal)
            }
            HorizontalDivider()
        }
    }
}
