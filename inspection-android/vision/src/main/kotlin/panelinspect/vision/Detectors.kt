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
            out += Marker(ids.get(i, 0)[0].toInt(), pts)
            m.release()
        }
        gray.release(); ids.release()
        return out
    }

    /** A printable marker image (black square of [sidePx], no margin). */
    fun render(id: Int, sidePx: Int): Mat {
        val img = Mat()
        Objdetect.generateImageMarker(Objdetect.getPredefinedDictionary(Objdetect.DICT_4X4_50), id, sidePx, img, 1)
        return img
    }
}

internal fun Point.p() = P(x, y)
