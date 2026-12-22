package panelinspect.vision

import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Rect
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import java.util.Random

/** Draws test photos: a carbon-like panel with corner marker labels and green stickers, seen at an angle. */
object Synthetic {
    init { nu.pattern.OpenCV.loadLocally() }

    data class Scene(val image: Mat, val panelToImage: Homography)

    /**
     * Panel of [w] × [h] mm drawn at [pxPerMm] then warped into a [outW] × [outH] photo. [stickers]: centre and
     * diameter in mm. [extra] draws more things on the flat panel (in panel pixels).
     */
    fun panel(
        w: Double, h: Double, stickers: List<Pair<P, Double>>, p: VisionParams = VisionParams(),
        pxPerMm: Double = 2.0, outW: Int = 2400, outH: Int = 1800, tilt: Double = 0.12, seed: Long = 1,
        mapMarkers: List<MapMarker>? = null,
        mapMarkerMm: Double = 50.0,
        extra: (Mat, Double) -> Unit = { _, _ -> },
    ): Scene {
        val rnd = Random(seed)
        val pw = (w * pxPerMm).toInt()
        val ph = (h * pxPerMm).toInt()
        val flat = Mat(ph, pw, CvType.CV_8UC3, Scalar(32.0, 32.0, 34.0))
        // twill-like weave: alternating darker / lighter 4 mm tiles with a slight sheen
        val tile = (4 * pxPerMm).toInt().coerceAtLeast(2)
        for (y in 0 until ph step tile) for (x in 0 until pw step tile) {
            val v = if (((x / tile) + (y / tile)) % 2 == 0) 26.0 else 44.0
            Imgproc.rectangle(flat, Point(x.toDouble(), y.toDouble()), Point((x + tile - 1).toDouble(), (y + tile - 1).toDouble()), Scalar(v, v, v + 2), -1)
        }
        // corner marker labels: white square with a black marker inside
        val s = p.markerSizeMm
        val g = p.markerMarginMm
        val origins = listOf(P(0.0, 0.0), P(w - s - 2 * g, 0.0), P(w - s - 2 * g, h - s - 2 * g), P(0.0, h - s - 2 * g))
        if (mapMarkers != null) for (mk in mapMarkers) {
            val side = (mapMarkerMm * pxPerMm).toInt()
            val lab = ((mapMarkerMm + 2 * g) * pxPerMm).toInt()
            val x0 = ((mk.x - mapMarkerMm / 2 - g) * pxPerMm).toInt()
            val y0 = ((mk.y - mapMarkerMm / 2 - g) * pxPerMm).toInt()
            Imgproc.rectangle(flat, Point(x0.toDouble(), y0.toDouble()), Point((x0 + lab - 1).toDouble(), (y0 + lab - 1).toDouble()), Scalar(235.0, 235.0, 235.0), -1)
            val bgr = Mat()
            Imgproc.cvtColor(MarkerDetector.render(mk.id, side), bgr, Imgproc.COLOR_GRAY2BGR)
            val off = (g * pxPerMm).toInt()
            bgr.copyTo(flat.submat(Rect(x0 + off, y0 + off, side, side)))
        }
        if (mapMarkers == null) for ((k, o) in origins.withIndex()) {
            val x0 = (o.x * pxPerMm).toInt()
            val y0 = (o.y * pxPerMm).toInt()
            val lab = ((s + 2 * g) * pxPerMm).toInt()
            Imgproc.rectangle(flat, Point(x0.toDouble(), y0.toDouble()), Point((x0 + lab - 1).toDouble(), (y0 + lab - 1).toDouble()), Scalar(235.0, 235.0, 235.0), -1)
            val side = (s * pxPerMm).toInt()
            val m = MarkerDetector.render(p.markerIds[k], side)
            val bgr = Mat()
            Imgproc.cvtColor(m, bgr, Imgproc.COLOR_GRAY2BGR)
            val off = (g * pxPerMm).toInt()
            bgr.copyTo(flat.submat(Rect(x0 + off, y0 + off, side, side)))
        }
        for ((c, d) in stickers) {
            Imgproc.circle(flat, Point(c.x * pxPerMm, c.y * pxPerMm), (d / 2 * pxPerMm).toInt(), Scalar(70.0, 175.0, 60.0), -1, Imgproc.LINE_AA)
            // handwriting on the sticker
            Imgproc.putText(flat, "S2", Point((c.x - d / 4) * pxPerMm, (c.y + d / 8) * pxPerMm), Imgproc.FONT_HERSHEY_SIMPLEX, d * pxPerMm / 40, Scalar(20.0, 20.0, 20.0), 2)
        }
        extra(flat, pxPerMm)
        // photo: the flat panel seen at an angle on a grey table
        val src = listOf(P(0.0, 0.0), P(pw.toDouble(), 0.0), P(pw.toDouble(), ph.toDouble()), P(0.0, ph.toDouble()))
        val scale = minOf(outW * 0.8 / pw, outH * 0.8 / ph)
        val cx = outW / 2.0
        val cy = outH / 2.0
        val dst = listOf(
            P(cx - pw * scale / 2 * (1 - tilt), cy - ph * scale / 2),
            P(cx + pw * scale / 2 * (1 - tilt), cy - ph * scale / 2 * (1 + tilt / 2)),
            P(cx + pw * scale / 2, cy + ph * scale / 2),
            P(cx - pw * scale / 2, cy + ph * scale / 2 * (1 - tilt / 3)),
        )
        val hm = Homography.fit(src, dst)
        val m = Mat(3, 3, CvType.CV_64F)
        m.put(0, 0, *hm.m)
        val out = Mat(outH, outW, CvType.CV_8UC3, Scalar(120.0, 118.0, 115.0))
        Imgproc.warpPerspective(flat, out, m, Size(outW.toDouble(), outH.toDouble()), Imgproc.INTER_LINEAR, Core.BORDER_TRANSPARENT)
        val noise = Mat(out.size(), out.type())
        Core.randn(noise, 0.0, 4.0)
        Core.add(out, noise, out)
        Imgproc.GaussianBlur(out, out, Size(3.0, 3.0), 0.0)
        val mmToPx = Homography(DoubleArray(9) { i -> if (i == 0 || i == 4) pxPerMm else if (i == 8) 1.0 else 0.0 })
        val panelToImage = Homography(mul(hm.m, mmToPx.m))
        rnd.nextInt()
        return Scene(out, panelToImage)
    }

    private fun mul(a: DoubleArray, b: DoubleArray) = DoubleArray(9) { i ->
        val r = i / 3
        val c = i % 3
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
    }

    /** A close-up: one sticker of [d] mm at [pxPerMm], a scratch line next to it. */
    fun closeUp(d: Double, pxPerMm: Double, size: Int = 2000): Mat {
        val img = Mat(size, size, CvType.CV_8UC3, Scalar(36.0, 36.0, 38.0))
        Imgproc.circle(img, Point(size / 2.0 + 30, size / 2.0 - 20), (d / 2 * pxPerMm).toInt(), Scalar(70.0, 175.0, 60.0), -1, Imgproc.LINE_AA)
        Imgproc.line(img, Point(size / 2.0 + d * pxPerMm, size / 2.0 + 10), Point(size / 2.0 + d * pxPerMm * 2.5, size / 2.0 + 40), Scalar(140.0, 140.0, 140.0), 2)
        return img
    }

    @Suppress("unused")
    fun corners(m: MatOfPoint2f) = m.toArray().map { P(it.x, it.y) }
}
