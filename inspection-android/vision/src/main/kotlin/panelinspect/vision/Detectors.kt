package panelinspect.vision

import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.MatOfInt
import org.opencv.core.MatOfPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import org.opencv.objdetect.ArucoDetector
import org.opencv.objdetect.DetectorParameters
import org.opencv.objdetect.Objdetect
import kotlin.math.PI

/** Finds the green round stickers: colour mask, clean-up, then blobs whose outline is a filled ellipse. */
object StickerDetector {
    fun mask(bgr: Mat, range: HsvRange): Mat {
        val hsv = Mat()
        Imgproc.cvtColor(bgr, hsv, Imgproc.COLOR_BGR2HSV)
        val mask = Mat()
        Core.inRange(hsv, Scalar(range.hMin.toDouble(), range.sMin.toDouble(), range.vMin.toDouble()),
            Scalar(range.hMax.toDouble(), 255.0, 255.0), mask)
        hsv.release()
        val k = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(5.0, 5.0))
        Imgproc.morphologyEx(mask, mask, Imgproc.MORPH_OPEN, k)
        // closing fills writing on the sticker so the blob stays solid
        val k2 = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(15.0, 15.0))
        Imgproc.morphologyEx(mask, mask, Imgproc.MORPH_CLOSE, k2)
        return mask
    }

    /** Round green blobs; the counter gets the number of green blobs that were not round. */
    fun detect(bgr: Mat, range: HsvRange, minDiameterPx: Double, rejected: IntArray? = null): List<Blob> {
        val mask = mask(bgr, range)
        // holes (writing) inside a sticker are filled by drawing the outer contours filled
        val contours = ArrayList<MatOfPoint>()
        Imgproc.findContours(mask, contours, Mat(), Imgproc.RETR_EXTERNAL, Imgproc.CHAIN_APPROX_NONE)
        mask.release()
        val minArea = PI * minDiameterPx * minDiameterPx / 4
        val out = ArrayList<Blob>()
        for (c in contours) {
            val area = Imgproc.contourArea(c)
            if (area < minArea || c.total() < 6) { c.release(); continue }
            val e = Imgproc.fitEllipse(MatOfPoint2f(*c.toArray()))
            val a = e.size.width
            val b = e.size.height
            val ellArea = PI * a * b / 4
            val hull = MatOfInt()
            Imgproc.convexHull(c, hull)
            val pts = c.toArray()
            val hullPts = MatOfPoint(*hull.toArray().map { pts[it] }.toTypedArray())
            val solidity = area / maxOf(1.0, Imgproc.contourArea(hullPts))
            val fill = area / maxOf(1.0, ellArea)
            val ratio = minOf(a, b) / maxOf(a, b)
            if (fill in 0.85..1.15 && solidity >= 0.9 && ratio >= 0.35) {
                out += Blob(P(e.center.x, e.center.y), a, b, e.angle, area)
            } else rejected?.let { it[0]++ }
            c.release(); hull.release(); hullPts.release()
        }
        return out
    }
}

/** Finds the printed corner markers (ArUco 4×4 dictionary). */
object MarkerDetector {
    fun detect(bgr: Mat): List<Marker> {
        val gray = Mat()
        if (bgr.channels() == 1) bgr.copyTo(gray) else Imgproc.cvtColor(bgr, gray, Imgproc.COLOR_BGR2GRAY)
        val params = DetectorParameters()
        params._cornerRefinementMethod = Objdetect.CORNER_REFINE_SUBPIX
        val detector = ArucoDetector(Objdetect.getPredefinedDictionary(Objdetect.DICT_4X4_50), params)
        val corners = ArrayList<Mat>()
        val ids = Mat()
        detector.detectMarkers(gray, corners, ids)
        val out = ArrayList<Marker>()
        for (i in corners.indices) {
            val m = corners[i]
            val pts = (0 until 4).map { j -> m.get(0, j).let { P(it[0], it[1]) } }
            out += Marker(ids.get(i, 0)[0].toInt(), refineEdges(gray, pts))
            m.release()
        }
        gray.release(); ids.release()
        return out
    }

    /**
     * Sharper corners: each edge of the black square is found where the brightness is halfway between the black
     * border and the white margin, at several places along it; a line is fitted, and the corners are where the
     * lines meet. Unlike corner refinement, this is not pulled inwards by blur. Kept as found if the contrast is low.
     */
    fun refineEdges(gray: Mat, c: List<P>): List<P> {
        val side = (0 until 4).map { c[it].dist(c[(it + 1) % 4]) }.average()
        if (side < 12) return c
        val reach = minOf(3.0, side / 14)
        val centre = P(c.sumOf { it.x } / 4, c.sumOf { it.y } / 4)
        fun px(x: Double, y: Double): Double? {
            val x0 = Math.floor(x).toInt(); val y0 = Math.floor(y).toInt()
            if (x0 < 0 || y0 < 0 || x0 + 1 >= gray.cols() || y0 + 1 >= gray.rows()) return null
            val fx = x - x0; val fy = y - y0
            return gray.get(y0, x0)[0] * (1 - fx) * (1 - fy) + gray.get(y0, x0 + 1)[0] * fx * (1 - fy) +
                gray.get(y0 + 1, x0)[0] * (1 - fx) * fy + gray.get(y0 + 1, x0 + 1)[0] * fx * fy
        }
        val lines = ArrayList<Pair<P, P>>() // point and unit direction
        for (k in 0..3) {
            val a = c[k]; val b = c[(k + 1) % 4]
            val len = a.dist(b)
            val d = P((b.x - a.x) / len, (b.y - a.y) / len)
            var nrm = P(-d.y, d.x)
            val mid = P((a.x + b.x) / 2, (a.y + b.y) / 2)
            if ((mid.x - centre.x) * nrm.x + (mid.y - centre.y) * nrm.y < 0) nrm = P(-nrm.x, -nrm.y)
            val found = ArrayList<P>()
            for (s in 1..9) {
                val q = P(a.x + d.x * len * (0.15 + 0.07 * s), a.y + d.y * len * (0.15 + 0.07 * s))
                val steps = (2 * reach / 0.25).toInt()
                val prof = (0..steps).map { j -> val o = -reach + j * 0.25; px(q.x + nrm.x * o, q.y + nrm.y * o) }
                if (prof.any { it == null }) continue
                val v = prof.map { it!! }
                val dark = v.take(3).average(); val light = v.takeLast(3).average()
                if (light - dark < 40) continue
                val half = (dark + light) / 2
                val j = (0 until steps).firstOrNull { v[it] <= half && v[it + 1] > half } ?: continue
                val off = -reach + (j + (half - v[j]) / (v[j + 1] - v[j])) * 0.25
                found += P(q.x + nrm.x * off, q.y + nrm.y * off)
            }
            if (found.size < 5) return c
            val m = P(found.sumOf { it.x } / found.size, found.sumOf { it.y } / found.size)
            var sxx = 0.0; var sxy = 0.0; var syy = 0.0
            for (f in found) { val dx = f.x - m.x; val dy = f.y - m.y; sxx += dx * dx; sxy += dx * dy; syy += dy * dy }
            val ang = 0.5 * Math.atan2(2 * sxy, sxx - syy)
            lines += m to P(Math.cos(ang), Math.sin(ang))
        }
        val out = (0..3).map { k ->
            // corner k is where the edge before it (k-1 → k) meets the edge after it (k → k+1)
            val (p1, d1) = lines[(k + 3) % 4]; val (p2, d2) = lines[k]
            val den = d1.x * d2.y - d1.y * d2.x
            if (Math.abs(den) < 1e-6) return c
            val t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / den
            P(p1.x + d1.x * t, p1.y + d1.y * t)
        }
        return if (out.indices.all { out[it].dist(c[it]) < 2.0 }) out else c
    }

    /** A printable marker image (black square of [sidePx], no margin). */
    fun render(id: Int, sidePx: Int): Mat {
        val img = Mat()
        Objdetect.generateImageMarker(Objdetect.getPredefinedDictionary(Objdetect.DICT_4X4_50), id, sidePx, img, 1)
        return img
    }
}

internal fun Point.p() = P(x, y)
