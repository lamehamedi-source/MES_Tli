package panelinspect.vision

import org.opencv.core.Mat
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** Overview photo: markers, panel fit, stickers with their position, size and zone. */
object OverviewAnalyzer {
    fun analyze(
        bgr: Mat,
        p: VisionParams,
        expectedMm: Pair<Double, Double>?,
        rows: Int,
        cols: Int,
    ): OverviewResult {
        val msgs = ArrayList<String>()
        val markers = MarkerDetector.detect(bgr)
        val found = p.markerIds.count { id -> markers.any { it.id == id } }
        if (found < 4) msgs += "Corner markers found: $found of 4"
        val panel = PanelLocator.fit(markers, p, expectedMm)
        val rejected = IntArray(1)
        val blobs = StickerDetector.detect(bgr, p.stickerColor, p.minStickerPx, rejected)
        val stickers = ArrayList<Sticker>()
        for (b in blobs) {
            if (panel == null) { stickers += Sticker(b, null, null, null, true); continue }
            val mm = panel.imageToPanel.map(b.c)
            val d = diameterMm(b, panel.imageToPanel)
            val okSize = abs(d - p.stickerDiameterMm) <= p.stickerDiameterMm * p.stickerTolerance
            if (!okSize) { rejected[0]++; continue }
            val m = p.insideMarginMm
            val inside = mm.x >= -m && mm.y >= -m && mm.x <= panel.lengthMm + m && mm.y <= panel.widthMm + m
            val zone = if (inside) PanelLocator.zone(mm, panel.lengthMm, panel.widthMm, rows, cols) else null
            stickers += Sticker(b, mm, d, zone, inside)
        }
        // number stickers in reading order: by zone row, then x
        stickers.sortWith(compareBy({ it.mm?.y?.let { y -> (y / 50).toInt() } ?: 0 }, { it.mm?.x ?: it.blob.c.x }))
        if (panel != null) {
            val dl = panel.measuredLengthMm - panel.lengthMm
            val dw = panel.measuredWidthMm - panel.widthMm
            if (expectedMm != null) msgs += "Measured %.0f × %.0f mm (expected %.0f × %.0f, difference %+.0f / %+.0f)".format(
                panel.measuredLengthMm, panel.measuredWidthMm, panel.lengthMm, panel.widthMm, dl, dw)
            else msgs += "Measured %.0f × %.0f mm (± %.0f)".format(panel.measuredLengthMm, panel.measuredWidthMm, panel.uncertaintyMm)
        }
        if (stickers.any { !it.insidePanel }) msgs += "${stickers.count { !it.insidePanel }} sticker(s) outside the panel"
        return OverviewResult(bgr.cols(), bgr.rows(), markers, panel, stickers, rejected[0], msgs)
    }

    /** Sticker diameter on the panel: both ellipse axes mapped to millimetres, averaged. */
    fun diameterMm(b: Blob, toPanel: Homography): Double {
        val t = b.angleDeg * PI / 180
        val ax = P(cos(t), sin(t))
        val ay = P(-sin(t), cos(t))
        fun mapped(dir: P, len: Double): Double {
            val p1 = toPanel.map(P(b.c.x + dir.x * len / 2, b.c.y + dir.y * len / 2))
            val p2 = toPanel.map(P(b.c.x - dir.x * len / 2, b.c.y - dir.y * len / 2))
            return p1.dist(p2)
        }
        return (mapped(ax, b.axisA) + mapped(ay, b.axisB)) / 2
    }
}

/** Close-up photo: the sticker nearest the centre gives the scale. */
object CloseUpAnalyzer {
    fun analyze(bgr: Mat, p: VisionParams): CloseUpResult? {
        val blobs = StickerDetector.detect(bgr, p.stickerColor, maxOf(p.minStickerPx, bgr.cols() / 60.0))
        val c = P(bgr.cols() / 2.0, bgr.rows() / 2.0)
        val diag = Math.hypot(bgr.cols().toDouble(), bgr.rows().toDouble())
        val best = blobs.maxByOrNull { it.major / diag - it.c.dist(c) / diag } ?: return null
        // the longer axis is the sticker's true diameter when seen at an angle
        return CloseUpResult(best, p.stickerDiameterMm / best.major)
    }
}

/** Size of a defect outline drawn on a photo, from points in pixels and the scale. */
object Outline {
    data class Size(val lengthMm: Double, val widthMm: Double, val areaMm2: Double)

    fun measure(pointsPx: List<P>, mmPerPx: Double): Size {
        if (pointsPx.size < 2) return Size(0.0, 0.0, 0.0)
        var len = 0.0
        for (i in pointsPx.indices) for (j in i + 1 until pointsPx.size) len = maxOf(len, pointsPx[i].dist(pointsPx[j]))
        var a = 0.0
        for (i in pointsPx.indices) {
            val q = pointsPx[i]
            val r = pointsPx[(i + 1) % pointsPx.size]
            a += q.x * r.y - r.x * q.y
        }
        val area = abs(a) / 2 * mmPerPx * mmPerPx
        val l = len * mmPerPx
        return Size(l, if (l > 0) area / l else 0.0, area)
    }
}

/** Training labels in the YOLO segmentation format: class, then the outline as x y pairs from 0 to 1. */
object Labels {
    fun yoloSeg(classIndex: Int, normalised: List<P>): String =
        buildString {
            append(classIndex)
            for (q in normalised) append(String.format(java.util.Locale.ROOT, " %.6f %.6f", q.x.coerceIn(0.0, 1.0), q.y.coerceIn(0.0, 1.0)))
        }
}
