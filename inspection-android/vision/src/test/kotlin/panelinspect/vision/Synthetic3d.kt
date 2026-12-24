package panelinspect.vision

import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Renders photos of a curved panel on a tool for the 3D scan tests: a cylinder section (radius [radius], angles
 * ±[halfAngleDeg], length [length]) lying on the tool plane z = 0, with boundary marker labels stuck along its
 * edges, tool marker labels on the plane, green stickers, a carbon-like texture with blotches, and a textured tool.
 * Panel coordinates: s along the length (0..length), t across the curve from the y < 0 edge.
 */
class Synthetic3d(
    val length: Double = 800.0,
    val radius: Double = 500.0,
    val halfAngleDeg: Double = 50.0,
    val markerMm: Double = 50.0,
    val marginMm: Double = 5.0,
) {
    init { nu.pattern.OpenCV.loadLocally() }

    companion object {
        /** Focal length of the test camera, in pixels (1600 × 1200 photos, about 60° wide). */
        const val F = 1375.0
    }

    /** True positions of the marker centres (panel labels on the surface, tool labels on the plane). */
    fun markerCentre(l: Label): V3 = if (l.onPanel) panelPoint(l.a + label / 2, l.b + label / 2) else V3(l.a + label / 2, l.b + label / 2, 0.0)

    val half = Math.toRadians(halfAngleDeg)
    val zc = -radius * cos(half)
    val width = radius * 2 * half

    /** A label: marker id, panel or tool, and the lower corner of the label in (s, t) or (x, y) mm. */
    data class Label(val id: Int, val onPanel: Boolean, val a: Double, val b: Double)

    val label = markerMm + 2 * marginMm
    val labels: List<Label> = buildList {
        val ss = listOf(0.0, 185.0, 370.0, 555.0, length - label)
        ss.forEachIndexed { i, s -> add(Label(i, true, s, 0.0)) }
        ss.forEachIndexed { i, s -> add(Label(5 + i, true, s, width - label)) }
        add(Label(10, true, 0.0, width / 2 - label / 2))
        add(Label(11, true, length - label, width / 2 - label / 2))
        val yEdge = radius * sin(half)
        listOf(100.0, 300.0, 500.0, 700.0).forEachIndexed { i, x ->
            add(Label(20 + i, false, x - label / 2, -yEdge - 80 - label / 2))
            add(Label(24 + i, false, x - label / 2, yEdge + 80 - label / 2))
        }
        add(Label(28, false, -80 - label / 2, -150.0 - label / 2)); add(Label(29, false, -80 - label / 2, 150.0 - label / 2))
        add(Label(30, false, length + 80 - label / 2, -150.0 - label / 2)); add(Label(31, false, length + 80 - label / 2, 150.0 - label / 2))
    }
    private val markerBits = labels.associate { it.id to MarkerDetector.render(it.id, 60).let { m -> Array(60) { r -> IntArray(60) { c -> m.get(r, c)[0].toInt() } } } }

    /** True 3D point of panel coordinates (s, t). */
    fun panelPoint(s: Double, t: Double): V3 {
        val phi = -half + t / radius
        return V3(s, radius * sin(phi), zc + radius * cos(phi))
    }

    private fun hash(i: Int, j: Int, seed: Int): Double {
        var h = i * 374761393 + j * 668265263 + seed * 1442695041
        h = (h xor (h ushr 13)) * 1274126177
        return ((h xor (h ushr 16)) and 0xffff) / 65535.0
    }

    private fun noise(x: Double, y: Double, cell: Double, seed: Int): Double {
        val gx = x / cell; val gy = y / cell
        val i = floor(gx).toInt(); val j = floor(gy).toInt()
        val fx = gx - i; val fy = gy - j
        val sx = fx * fx * (3 - 2 * fx); val sy = fy * fy * (3 - 2 * fy)
        val a = hash(i, j, seed); val b = hash(i + 1, j, seed); val c = hash(i, j + 1, seed); val d = hash(i + 1, j + 1, seed)
        return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy
    }

    private fun labelColour(l: Label, u: Double, v: Double): Double? {
        val du = u - l.a; val dv = v - l.b
        if (du < 0 || dv < 0 || du > label || dv > label) return null
        val mu = du - marginMm; val mv = dv - marginMm
        if (mu < 0 || mv < 0 || mu >= markerMm || mv >= markerMm) return 235.0
        val bits = markerBits[l.id]!!
        // rows run against v so the label reads correctly seen from above (not mirrored)
        return bits[((markerMm - mv) / markerMm * 60).toInt().coerceIn(0, 59)][(mu / markerMm * 60).toInt().coerceIn(0, 59)].toDouble()
    }

    /** BGR colour of the panel at (s, t). */
    private fun panelColour(s: Double, t: Double, stickers: List<Pair<Double, Double>>, stickerMm: Double): DoubleArray {
        for ((ss, tt) in stickers) if ((s - ss) * (s - ss) + (t - tt) * (t - tt) <= stickerMm * stickerMm / 4) return doubleArrayOf(60.0, 175.0, 55.0)
        for (l in labels) if (l.onPanel) labelColour(l, s, t)?.let { return doubleArrayOf(it, it, it) }
        val weave = if (((floor(s / 4) + floor(t / 4)).toInt() and 1) == 0) -6.0 else 6.0
        val v = 45 + weave + 70 * (noise(s, t, 14.0, 3) - 0.5) + 40 * (noise(s, t, 5.0, 7) - 0.5)
        return doubleArrayOf(v, v, v + 3)
    }

    private fun toolColour(x: Double, y: Double): DoubleArray {
        for (l in labels) if (!l.onPanel) labelColour(l, x, y)?.let { return doubleArrayOf(it, it, it) }
        val v = 140 + 70 * (noise(x, y, 18.0, 11) - 0.5) + 40 * (noise(x, y, 6.0, 13) - 0.5)
        return doubleArrayOf(v - 10, v, v + 8)
    }

    /** A camera at [pos] looking at [target], z up. */
    fun lookAt(pos: V3, target: V3): Pose {
        val d = (target - pos).unit()
        val right = d.cross(V3(0.0, 0.0, 1.0)).unit()
        val down = d.cross(right).unit()
        val r = M3.rows(right, down, d)
        return Pose.of(r, M3.mul(r, pos) * -1.0)
    }

    /** Camera positions walking round the panel at two heights. */
    fun walkAround(count: Int = 18, dist: Double = 1500.0): List<Pose> {
        val target = V3(length / 2, 0.0, 120.0)
        return (0 until count).map { k ->
            val az = 2 * PI * k / count
            val el = Math.toRadians(if (k % 2 == 0) 42.0 else 64.0)
            val pos = target + V3(cos(az) * cos(el), sin(az) * cos(el), sin(el)) * dist
            lookAt(pos, target)
        }
    }

    fun render(
        pose: Pose, w: Int = 1600, h: Int = 1200, f: Double = F,
        stickers: List<Pair<Double, Double>> = emptyList(), stickerMm: Double = 20.0, seed: Long = 1,
    ): Mat {
        val img = Mat(h, w, CvType.CV_8UC3)
        val buf = ByteArray(w * h * 3)
        val o = pose.centre
        val light = V3(0.3, -0.4, 1.0).unit()
        for (v in 0 until h) for (u in 0 until w) {
            val d = pose.ray(P(u.toDouble(), v.toDouble()), f, w / 2.0, h / 2.0)
            var best = Double.MAX_VALUE
            var col = doubleArrayOf(90.0, 90.0, 95.0)
            // cylinder
            val oy = o.y; val oz = o.z - zc
            val a = d.y * d.y + d.z * d.z
            val b = 2 * (oy * d.y + oz * d.z)
            val c = oy * oy + oz * oz - radius * radius
            val disc = b * b - 4 * a * c
            if (disc > 0 && a > 1e-12) {
                val sq = sqrt(disc)
                for (s in listOf((-b - sq) / (2 * a), (-b + sq) / (2 * a)).sorted()) {
                    if (s <= 0 || s >= best) continue
                    val p = o + d * s
                    val phi = atan2(p.y, p.z - zc)
                    if (p.x < 0 || p.x > length || abs(phi) > half) continue
                    best = s
                    val n = V3(0.0, sin(phi), cos(phi))
                    val shade = 0.65 + 0.35 * abs(n.dot(light))
                    col = panelColour(p.x, (phi + half) * radius, stickers, stickerMm).map { it * shade }.toDoubleArray()
                    break
                }
            }
            if (d.z < 0) {
                val s = -o.z / d.z
                if (s > 0 && s < best) { best = s; val p = o + d * s; col = toolColour(p.x, p.y) }
            }
            val k = (v * w + u) * 3
            for (ch in 0..2) buf[k + ch] = col[ch].coerceIn(0.0, 255.0).toInt().toByte()
        }
        img.put(0, 0, buf)
        Imgproc.GaussianBlur(img, img, Size(3.0, 3.0), 0.7)
        Core.setRNGSeed(seed.toInt())
        val noise = Mat(h, w, CvType.CV_8UC3)
        Core.randn(noise, 128.0, 3.0)
        val noisy = Mat()
        Core.addWeighted(img, 1.0, noise, 1.0, -128.0, noisy)
        img.release(); noise.release()
        return noisy
    }
}
