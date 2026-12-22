package panelinspect.vision

import kotlin.math.max

/**
 * Fits the panel from its 4 corner markers. Panel axes: x along the length (top-left to top-right marker),
 * y along the width (top-left to bottom-left marker), millimetres, origin at the top-left corner.
 */
object PanelLocator {
    /**
     * [expectedMm] (length, width) from the QR code or the panel types, when known: the fit then uses it, and the
     * measured size is still returned for the check. Null when the 4 markers are not all found.
     */
    fun fit(markers: List<Marker>, p: VisionParams, expectedMm: Pair<Double, Double>?): PanelFit? {
        val byRole = p.markerIds.map { id -> markers.firstOrNull { it.id == id } ?: return null }
        val all = byRole.flatMap { it.corners }
        val centre = P(all.sumOf { it.x } / all.size, all.sumOf { it.y } / all.size)
        // the outer black corner of each marker is the one farthest from the panel centre
        val outer = byRole.map { m -> m.corners.maxBy { it.dist(centre) } }
        val coarse = Homography.fit(outer, listOf(P(0.0, 0.0), P(1.0, 0.0), P(1.0, 1.0), P(0.0, 1.0)))
        // each marker corner's place in its square, whatever way the label was stuck on
        val corners = byRole.map { m ->
            val uv = m.corners.map { coarse.map(it) }
            val cu = uv.sumOf { it.x } / 4
            val cv = uv.sumOf { it.y } / 4
            m.corners.indices.map { i -> Pair(m.corners[i], Pair(uv[i].x > cu, uv[i].y > cv)) }
        }
        val s = p.markerSizeMm
        val g = p.markerMarginMm
        fun panelPoints(w: Double, h: Double): List<P> {
            val origins = listOf(P(g, g), P(w - g - s, g), P(w - g - s, h - g - s), P(g, h - g - s))
            return corners.indices.flatMap { k ->
                corners[k].map { (_, side) -> P(origins[k].x + if (side.first) s else 0.0, origins[k].y + if (side.second) s else 0.0) }
            }
        }
        val imagePts = corners.flatMap { c -> c.map { it.first } }
        fun rms(w: Double, h: Double): Double {
            val pp = panelPoints(w, h)
            val hm = Homography.fit(pp, imagePts)
            return Math.sqrt(pp.indices.sumOf { val q = hm.map(pp[it]); val d = q.dist(imagePts[it]); d * d } / pp.size)
        }
        // first guess from the marker sizes seen in the coarse (unit-square) frame
        val uSide = byRole.map { m -> m.corners.map { coarse.map(it) }.let { q -> (q.maxOf { it.x } - q.minOf { it.x }) } }.average()
        val vSide = byRole.map { m -> m.corners.map { coarse.map(it) }.let { q -> (q.maxOf { it.y } - q.minOf { it.y }) } }.average()
        // the outer black corners sit g inside the panel's corners, so the unit square spans length - 2g
        var w = s / uSide + 2 * g
        var h = s / vSide + 2 * g
        var best = rms(w, h)
        var step = max(w, h) * 0.05
        repeat(200) {
            var improved = false
            for ((dw, dh) in listOf(step to 0.0, -step to 0.0, 0.0 to step, 0.0 to -step)) {
                val e = rms(w + dw, h + dh)
                if (e < best) { best = e; w += dw; h += dh; improved = true }
            }
            if (!improved) step /= 2
            if (step < 0.01) return@repeat
        }
        val (lw, lh) = expectedMm ?: (w to h)
        val pp = panelPoints(lw, lh)
        val toImage = Homography.fit(pp, imagePts)
        val rmsUsed = Math.sqrt(pp.indices.sumOf { val d = toImage.map(pp[it]).dist(imagePts[it]); d * d } / pp.size)
        val sidePx = byRole.map { it.sidePx }.average()
        val unc = max(w, h) * (max(best, 0.3) * 0.5 / sidePx)
        val panelCorners = listOf(P(0.0, 0.0), P(lw, 0.0), P(lw, lh), P(0.0, lh)).map { toImage.map(it) }
        return PanelFit(panelCorners, lw, lh, w, h, unc, rmsUsed, toImage.inverse(), toImage)
    }

    /** Zone label: a row letter (A at the top) and a column number (1 at the left). */
    fun zone(mm: P, lengthMm: Double, widthMm: Double, rows: Int, cols: Int): String {
        val c = (mm.x / (lengthMm / cols)).toInt().coerceIn(0, cols - 1)
        val r = (mm.y / (widthMm / rows)).toInt().coerceIn(0, rows - 1)
        return "${rowLabel(r)}${c + 1}"
    }

    fun rowLabel(r: Int): String = if (r < 26) ('A' + r).toString() else rowLabel(r / 26 - 1) + ('A' + r % 26)
}
