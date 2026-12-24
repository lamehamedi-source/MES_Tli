package panelinspect.app

import android.graphics.Bitmap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import panelinspect.vision.CloseUpAnalyzer
import panelinspect.vision.Homography
import panelinspect.vision.MapLocator
import panelinspect.vision.Marker
import panelinspect.vision.OverviewAnalyzer
import panelinspect.vision.OverviewResult
import panelinspect.vision.P
import panelinspect.vision.PanelLocator
import panelinspect.vision.MarkerDetector
import panelinspect.vision.ScanLocator
import panelinspect.vision.ScanModel
import panelinspect.vision.ScanPhoto
import panelinspect.vision.ScanReconstructor
import androidx.exifinterface.media.ExifInterface
import java.io.File

/** Glue between the photos, the image processing and the inspection document. */
object Work {
    /** Expected panel size, from the inspection (QR code or panel type), if any. */
    private fun expected(i: Inspection) = if (i.lengthMm != null && i.widthMm != null && i.dimsSource != "measured") i.lengthMm to i.widthMm else null

    fun analyze(bmp: Bitmap, s: AppSettings, i: Inspection?): OverviewResult {
        val mat = Images.toBgr(bmp)
        try {
            val locating = i?.locating ?: s.locating
            val rows = i?.rows ?: s.defaultRows
            val cols = i?.cols ?: s.defaultCols
            return when (locating) {
                "map" -> {
                    val map = s.markerMaps.firstOrNull { it.name == i?.mapName } ?: s.map()
                    if (map == null) MapLocator.stickersOnly(mat, s.vision())
                    else MapLocator.analyze(mat, s.vision(), map.vision(), map.markerSizeMm, P(map.panelX, map.panelY),
                        (i?.lengthMm ?: 1000.0) to (i?.widthMm ?: 1000.0), rows, cols)
                }
                "manual" -> MapLocator.stickersOnly(mat, s.vision())
                "scan3d" -> i?.scan?.takeIf { it.ok }?.let { ScanLocator.analyze(mat, it, s.vision(), rows, cols).first }
                    ?: MapLocator.stickersOnly(mat, s.vision())
                else -> OverviewAnalyzer.analyze(mat, s.vision(), i?.let { expected(it) }, rows, cols)
            }
        } finally { mat.release() }
    }

    /** Overview photo taken: work copy, analysis, and the record of what was found. */
    fun overview(store: InspectionStore, i: Inspection, original: File): Triple<Overview, OverviewResult, Bitmap> {
        val bmp = Images.decodeUpright(original, i.settings.workImageMaxPx)
        val rel = "overview-${System.currentTimeMillis()}.jpg"
        Images.save(bmp, store.file(i.rootId, rel))
        val r = analyze(bmp, i.settings, i)
        val ov = Overview(
            photo = rel, original = original.name, width = bmp.width, height = bmp.height, locating = i.locating,
            imageToPanel = r.panel?.imageToPanel?.m?.toList(),
            markers = r.markers.map { m -> SeenMarker(m.id, m.corners.flatMap { listOf(it.x, it.y) }) },
            messages = r.messages, takenAt = nowText(), pose = r.pose, focalPx = r.focalPx,
        )
        return Triple(ov, r, bmp)
    }

    /**
     * Adds the overview and its stickers as defects. A sticker within the merge distance of a defect already found
     * (overlapping photos) is not added twice. Returns the inspection and the number merged.
     */
    fun accept(i: Inspection, ov: Overview, r: OverviewResult): Pair<Inspection, Int> {
        var defects = i.defects
        var next = (defects.maxOfOrNull { it.no } ?: 0) + 1
        var merged = 0
        val photo = i.overviews.size
        for (s in r.stickers.filter { it.insidePanel }) {
            val mm = s.mm
            val p3 = s.p3
            val dup = if (p3 != null) defects.any { d -> d.x3 != null && Math.sqrt(sq(d.x3 - p3.x) + sq(d.y3!! - p3.y) + sq(d.z3!! - p3.z)) < i.settings.mergeDistanceMm }
            else mm != null && defects.any { d -> d.xMm != null && Math.hypot(d.xMm - mm.x, d.yMm!! - mm.y) < i.settings.mergeDistanceMm }
            if (dup) { merged++; continue }
            defects = defects + Defect(
                no = next++, photo = photo, nx = s.blob.c.x / r.width, ny = s.blob.c.y / r.height,
                nr = s.blob.major / 2 / r.width, xMm = mm?.x, yMm = mm?.y, quality = s.quality, zone = s.zone,
                diameterMm = s.diameterMm, x3 = p3?.x, y3 = p3?.y, z3 = p3?.z,
            )
        }
        var out = i.copy(overviews = i.overviews + ov, defects = defects)
        val p = r.panel
        if (p != null && i.measuredLengthMm == null) {
            out = out.copy(measuredLengthMm = p.measuredLengthMm, measuredWidthMm = p.measuredWidthMm, measuredUncMm = p.uncertaintyMm)
            if (i.lengthMm == null || i.dimsSource == "measured") out = out.copy(lengthMm = p.measuredLengthMm, widthMm = p.measuredWidthMm, dimsSource = "measured")
        }
        return out to merged
    }

    /** Position of a point of an overview photo (tap to add a defect): mm, zone, quality. */
    fun locate(i: Inspection, photo: Int, nx: Double, ny: Double): Triple<P?, String?, String> {
        val ov = i.overviews.getOrNull(photo) ?: return Triple(null, null, "none")
        val pt = P(nx * ov.width, ny * ov.height)
        val mm: P?
        var quality = "exact"
        when (ov.locating) {
            "corners" -> mm = ov.imageToPanel?.let { Homography(it.toDoubleArray()).map(pt) }
            "map" -> {
                val map = i.settings.markerMaps.firstOrNull { it.name == i.mapName } ?: i.settings.map()
                val markers = ov.markers.map { m -> Marker(m.id, (0 until 4).map { k -> P(m.corners[2 * k], m.corners[2 * k + 1]) }) }
                val h = map?.let { MapLocator.homographyNear(pt, markers, it.vision(), it.markerSizeMm) }
                mm = h?.let { it.first.map(pt) - P(map.panelX, map.panelY) }
                if (h != null && !(h.second.size >= 3 && MapLocator.insideHull(pt, h.second.map { it.center }))) quality = "approximate"
            }
            "scan3d" -> {
                val surface = i.scan?.surface
                val pose = ov.pose; val f = ov.focalPx
                val hit = if (surface != null && pose != null && f != null) ScanLocator.locate(pt, pose, f, ov.width / 2.0, ov.height / 2.0, surface) else null
                return if (hit == null) Triple(null, null, "none")
                else surface!!.param(hit.first).let { q -> Triple(hit.second, surface.zone(q[0], q[1], i.rows, i.cols), "approximate") }
            }
            else -> mm = null
        }
        if (mm == null) return Triple(null, null, "none")
        val zone = if (i.lengthMm != null && i.widthMm != null) PanelLocator.zone(mm, i.lengthMm, i.widthMm, i.rows, i.cols) else null
        return Triple(mm, zone, quality)
    }

    private fun sq(v: Double) = v * v

    /** The 3D point of a tapped photo position, on a scan (null otherwise). */
    fun locate3d(i: Inspection, photo: Int, nx: Double, ny: Double): panelinspect.vision.V3? {
        val ov = i.overviews.getOrNull(photo) ?: return null
        val surface = i.scan?.surface ?: return null
        return ScanLocator.locate(P(nx * ov.width, ny * ov.height), ov.pose ?: return null, ov.focalPx ?: return null,
            ov.width / 2.0, ov.height / 2.0, surface)?.first
    }

    /** A scan photo taken: work copy at the scan size, the scan markers it shows, the camera's 35 mm focal length. */
    fun scanShot(store: InspectionStore, i: Inspection, original: File): ScanShot {
        val bmp = Images.decodeUpright(original, i.settings.scanMaxPx)
        val rel = "scan-${System.currentTimeMillis()}.jpg"
        Images.save(bmp, store.file(i.rootId, rel))
        val mat = Images.toBgr(bmp)
        val ids = try { MarkerDetector.detect(mat).map { it.id } } finally { mat.release() }
        val p = i.settings.scanParams()
        val f35 = runCatching { ExifInterface(original).getAttributeInt(ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM, 0).toDouble() }.getOrDefault(0.0)
        return ScanShot(rel, original.name, bmp.width, bmp.height, ids.filter { it in p.boundaryIds || it in p.toolIds }.sorted(), f35.takeIf { it > 0 })
    }

    /** Builds the 3D panel from the scan photos. */
    fun runScan(store: InspectionStore, i: Inspection, progress: (String) -> Unit): ScanModel {
        val shots = i.scanShots
        val first = shots.first()
        // focal length in pixels: from the camera's 35 mm equivalent (diagonal 43.3 mm), else a usual phone lens (26 mm)
        val f35 = shots.firstNotNullOfOrNull { it.focal35 } ?: 26.0
        val photos = shots.mapNotNull { sh ->
            val bmp = Images.load(store.file(i.rootId, sh.photo)) ?: return@mapNotNull null
            val m = Images.toBgr(bmp)
            ScanPhoto(m, f35 / 43.27 * Math.hypot(first.width.toDouble(), first.height.toDouble()))
        }
        try {
            return ScanReconstructor.run(photos, i.settings.scanParams(), i.settings.vision(), i.rows, i.cols, progress)
        } finally { photos.forEach { it.bgr.release() } }
    }

    /**
     * A finished scan into the inspection: the panel size measured along the surface, and the stickers the scan
     * found as defects (stickers found by an earlier scan and not yet reviewed are replaced).
     */
    fun applyScan(i: Inspection, m: ScanModel): Inspection {
        var out = i.copy(scan = m)
        val s = m.surface ?: return out
        out = out.copy(measuredLengthMm = s.lengthMm, measuredWidthMm = s.widthMm, measuredUncMm = null)
        if (i.lengthMm == null || i.dimsSource == "measured") out = out.copy(lengthMm = s.lengthMm, widthMm = s.widthMm, dimsSource = "measured")
        var defects = i.defects.filterNot { it.source == "scan" && it.status == "pending" }
        var next = (defects.maxOfOrNull { it.no } ?: 0) + 1
        for (st in m.stickers) {
            if (defects.any { d -> d.x3 != null && Math.sqrt(sq(d.x3 - st.p.x) + sq(d.y3!! - st.p.y) + sq(d.z3!! - st.p.z)) < i.settings.mergeDistanceMm }) continue
            val sh = i.scanShots.getOrNull(st.photo) ?: continue
            defects = defects + Defect(
                no = next++, source = "scan", photo = st.photo, scanPhoto = true, nx = st.u / sh.width, ny = st.v / sh.height,
                nr = st.rPx / sh.width, xMm = st.alongMm, yMm = st.acrossMm, quality = st.quality,
                zone = st.zone, diameterMm = st.diameterMm,
                x3 = st.p.x, y3 = st.p.y, z3 = st.p.z,
            )
        }
        return out.copy(defects = defects)
    }

    fun closeUp(store: InspectionStore, i: Inspection, light: String, original: File): CloseUp {
        val bmp = Images.decodeUpright(original, i.settings.workImageMaxPx)
        val rel = "closeup-${System.currentTimeMillis()}.jpg"
        Images.save(bmp, store.file(i.rootId, rel))
        val mat = Images.toBgr(bmp)
        val r = try { CloseUpAnalyzer.analyze(mat, i.settings.vision()) } finally { mat.release() }
        return CloseUp(light, rel, original.name, bmp.width, bmp.height, r?.mmPerPx)
    }

    /** Text written on the sticker, read from the close-up (a suggestion only). */
    fun stickerText(bmp: Bitmap, s: AppSettings): String {
        val mat = Images.toBgr(bmp)
        val r = try { CloseUpAnalyzer.analyze(mat, s.vision()) } finally { mat.release() } ?: return ""
        val rad = (r.sticker.major / 2).toInt()
        val x = (r.sticker.c.x.toInt() - rad).coerceAtLeast(0)
        val y = (r.sticker.c.y.toInt() - rad).coerceAtLeast(0)
        val crop = Bitmap.createBitmap(bmp, x, y, minOf(2 * rad, bmp.width - x), minOf(2 * rad, bmp.height - y))
        return readText(crop).joinToString(" ").trim()
    }

    fun readText(bmp: Bitmap): List<String> = runCatching {
        val res = Tasks.await(TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(InputImage.fromBitmap(bmp, 0)))
        res.textBlocks.flatMap { b -> b.lines.map { it.text } }
    }.getOrDefault(emptyList())

    private val barcodeClient by lazy {
        BarcodeScanning.getClient(BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE, Barcode.FORMAT_DATA_MATRIX, Barcode.FORMAT_CODE_128).build())
    }

    fun readCodes(bmp: Bitmap): List<String> = runCatching {
        Tasks.await(barcodeClient.process(InputImage.fromBitmap(bmp, 0))).mapNotNull { it.rawValue }
    }.getOrDefault(emptyList())

    /** Splits a QR payload into the fields of the setting. A payload without the separator is the panel ID. */
    fun parseQr(raw: String, s: AppSettings): Map<String, String> {
        val parts = if (s.qrSeparator.isNotEmpty() && raw.contains(s.qrSeparator)) raw.split(s.qrSeparator) else listOf(raw)
        return s.qrFields.zip(parts.map { it.trim() }).toMap()
    }
}
