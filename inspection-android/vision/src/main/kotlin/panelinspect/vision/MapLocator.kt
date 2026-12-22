package panelinspect.vision

import org.opencv.core.Mat

/**
 * Locates stickers from a marker map: each sticker is placed from the (up to 4) visible markers nearest to it in the
 * photo. Positions are in the map's millimetres, then moved to the panel by [panelOffset] (the panel's top-left
 * corner on the map).
 */
object MapLocator {
    data class Located(val mm: P, val diameterMm: Double, val markersUsed: Int, val inside: Boolean)

    fun homographyNear(point: P, markers: List<Marker>, map: List<MapMarker>, sizeMm: Double): Pair<Homography, List<Marker>>? {
        val known = markers.filter { m -> map.any { it.id == m.id } }
        if (known.isEmpty()) return null
        val near = known.sortedBy { it.center.dist(point) }.take(4)
        val h = sizeMm / 2
        val mm = near.flatMap { m ->
            val k = map.first { it.id == m.id }
            listOf(P(k.x - h, k.y - h), P(k.x + h, k.y - h), P(k.x + h, k.y + h), P(k.x - h, k.y + h))
        }
        return Homography.fit(near.flatMap { it.corners }, mm) to near
    }

    fun locate(b: Blob, markers: List<Marker>, map: List<MapMarker>, sizeMm: Double, panelOffset: P): Located? {
        val (hm, near) = homographyNear(b.c, markers, map, sizeMm) ?: return null
        val mm = hm.map(b.c) - panelOffset
        val inside = near.size >= 3 && insideHull(b.c, near.map { it.center })
        return Located(mm, OverviewAnalyzer.diameterMm(b, hm), near.size, inside)
    }

    /** Overview photo located with a marker map. [panelMm]: panel length and width, for the zones. */
    fun analyze(
        bgr: Mat, p: VisionParams, map: List<MapMarker>, sizeMm: Double, panelOffset: P,
        panelMm: Pair<Double, Double>, rows: Int, cols: Int,
    ): OverviewResult {
        val msgs = ArrayList<String>()
        val markers = MarkerDetector.detect(bgr).filter { m -> map.any { it.id == m.id } }
        msgs += "Map markers seen: ${markers.size}" + if (markers.isEmpty()) " (no positions)" else ""
        val rejected = IntArray(1)
        val stickers = ArrayList<Sticker>()
        for (b in StickerDetector.detect(bgr, p.stickerColor, p.minStickerPx, rejected)) {
            val l = locate(b, markers, map, sizeMm, panelOffset)
            if (l == null) { stickers += Sticker(b, null, null, null, true); continue }
            if (kotlin.math.abs(l.diameterMm - p.stickerDiameterMm) > p.stickerDiameterMm * p.stickerTolerance) { rejected[0]++; continue }
            val (w, h) = panelMm
            val m = p.insideMarginMm
            val inside = l.mm.x >= -m && l.mm.y >= -m && l.mm.x <= w + m && l.mm.y <= h + m
            val zone = if (inside) PanelLocator.zone(l.mm, w, h, rows, cols) else null
            stickers += Sticker(b, l.mm, l.diameterMm, zone, inside, if (l.inside) "exact" else "approximate")
        }
        stickers.sortWith(compareBy({ it.mm?.y?.let { y -> (y / 50).toInt() } ?: 0 }, { it.mm?.x ?: it.blob.c.x }))
        if (stickers.any { it.quality == "approximate" }) msgs += "${stickers.count { it.quality == "approximate" }} position(s) approximate (outside the markers)"
        if (stickers.any { !it.insidePanel }) msgs += "${stickers.count { !it.insidePanel }} sticker(s) outside the panel"
        return OverviewResult(bgr.cols(), bgr.rows(), markers, null, stickers, rejected[0], msgs)
    }

    /** Stickers only, no positions (zones chosen by the inspector). */
    fun stickersOnly(bgr: Mat, p: VisionParams): OverviewResult {
        val rejected = IntArray(1)
        val st = StickerDetector.detect(bgr, p.stickerColor, p.minStickerPx, rejected)
            .sortedWith(compareBy({ (it.c.y / (bgr.rows() / 8.0)).toInt() }, { it.c.x }))
            .map { Sticker(it, null, null, null, true) }
        return OverviewResult(bgr.cols(), bgr.rows(), emptyList(), null, st, rejected[0], listOf("Zones are chosen by the inspector"))
    }

    fun insideHull(q: P, pts: List<P>): Boolean {
        if (pts.size < 3) return false
        val c = P(pts.sumOf { it.x } / pts.size, pts.sumOf { it.y } / pts.size)
        val ring = pts.sortedBy { Math.atan2(it.y - c.y, it.x - c.x) }
        var sign = 0
        for (i in ring.indices) {
            val a = ring[i]
            val b = ring[(i + 1) % ring.size]
            val cr = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)
            val s = if (cr > 0) 1 else if (cr < 0) -1 else 0
            if (s != 0) { if (sign == 0) sign = s else if (s != sign) return false }
        }
        return true
    }
}
