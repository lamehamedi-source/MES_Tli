package panelinspect.vision

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opencv.core.Point
import org.opencv.core.Scalar
import org.opencv.imgproc.Imgproc

class VisionTest {
    private val p = VisionParams()
    private val placed = listOf(
        P(120.0, 90.0) to 20.0,
        P(310.0, 200.0) to 20.0,
        P(520.0, 330.0) to 20.0,
        P(450.0, 70.0) to 20.0,
    )

    @Test
    fun homographyRoundTrip() {
        val src = listOf(P(0.0, 0.0), P(10.0, 0.0), P(10.0, 5.0), P(0.0, 5.0), P(5.0, 2.0))
        val h = Homography(doubleArrayOf(1.2, 0.1, 30.0, -0.05, 0.9, 40.0, 0.0004, 0.0002, 1.0))
        val fit = Homography.fit(src, src.map { h.map(it) })
        for (q in src) assertEquals(0.0, fit.map(q).dist(h.map(q)), 1e-6)
        val back = fit.inverse()
        for (q in src) assertEquals(0.0, back.map(fit.map(q)).dist(q), 1e-6)
    }

    @Test
    fun findsMarkersStickersAndMeasuresThePanel() {
        val scene = Synthetic.panel(600.0, 400.0, placed, p)
        val r = OverviewAnalyzer.analyze(scene.image, p, null, 4, 6)
        println("measured ${r.panel?.measuredLengthMm} x ${r.panel?.measuredWidthMm} ± ${r.panel?.uncertaintyMm}; messages ${r.messages}")
        assertEquals(4, r.markers.count { it.id in p.markerIds })
        val panel = assertNotNull(r.panel).let { r.panel!! }
        assertEquals(600.0, panel.measuredLengthMm, 8.0)
        assertEquals(400.0, panel.measuredWidthMm, 8.0)
        assertEquals(4, r.stickers.size)
        for ((c, d) in placed) {
            val s = r.stickers.minBy { it.mm!!.dist(c) }
            assertTrue("sticker at $c found at ${s.mm}", s.mm!!.dist(c) < 4.0)
            assertEquals(d, s.diameterMm!!, 2.5)
        }
        assertEquals("C4", r.stickers.minBy { it.mm!!.dist(P(310.0, 200.0)) }.zone)
        assertEquals("A5", r.stickers.minBy { it.mm!!.dist(P(450.0, 70.0)) }.zone)
    }

    @Test
    fun expectedSizeGivesExactPositions() {
        val scene = Synthetic.panel(600.0, 400.0, placed, p, tilt = 0.2)
        val r = OverviewAnalyzer.analyze(scene.image, p, 600.0 to 400.0, 4, 6)
        for ((c, _) in placed) {
            val s = r.stickers.minBy { it.mm!!.dist(c) }
            assertTrue("sticker at $c found at ${s.mm}", s.mm!!.dist(c) < 2.0)
        }
        assertTrue(r.messages.any { it.startsWith("Measured") && it.contains("expected 600") })
    }

    @Test
    fun ignoresGreenThingsThatAreNotStickers() {
        val scene = Synthetic.panel(600.0, 400.0, placed, p) { flat, k ->
            // a green tape strip and a small green dot
            Imgproc.rectangle(flat, Point(200 * k, 300 * k), Point(320 * k, 312 * k), Scalar(70.0, 175.0, 60.0), -1)
            Imgproc.circle(flat, Point(80 * k, 300 * k), (4 * k).toInt(), Scalar(70.0, 175.0, 60.0), -1)
        }
        val r = OverviewAnalyzer.analyze(scene.image, p, 600.0 to 400.0, 4, 6)
        assertEquals(4, r.stickers.size)
        assertTrue(r.rejectedBlobs >= 1)
    }

    @Test
    fun stickerSizeIsAParameter() {
        val big = placed.map { it.first to 30.0 }
        val scene = Synthetic.panel(600.0, 400.0, big, p)
        assertEquals(0, OverviewAnalyzer.analyze(scene.image, p, 600.0 to 400.0, 4, 6).stickers.size)
        assertEquals(4, OverviewAnalyzer.analyze(scene.image, p.copy(stickerDiameterMm = 30.0), 600.0 to 400.0, 4, 6).stickers.size)
    }

    @Test
    fun noMarkersMeansNoPanelButStickersStillFound() {
        val scene = Synthetic.panel(600.0, 400.0, placed, p.copy(markerIds = listOf(10, 11, 12, 13)))
        val r = OverviewAnalyzer.analyze(scene.image, p, null, 4, 6)
        assertEquals(null, r.panel)
        assertEquals(4, r.stickers.size)
        assertTrue(r.messages.first().startsWith("Corner markers found: 0"))
    }

    @Test
    fun closeUpScaleFromTheSticker() {
        val r = CloseUpAnalyzer.analyze(Synthetic.closeUp(20.0, 10.0), p)
        assertNotNull(r)
        assertEquals(0.1, r!!.mmPerPx, 0.005)
    }

    @Test
    fun outlineAndLabels() {
        val s = Outline.measure(listOf(P(0.0, 0.0), P(100.0, 0.0), P(100.0, 10.0), P(0.0, 10.0)), 0.1)
        assertEquals(10.05, s.lengthMm, 0.01)
        assertEquals(10.0, s.areaMm2, 1e-6)
        assertEquals("2 0.100000 0.200000 0.300000 1.000000", Labels.yoloSeg(2, listOf(P(0.1, 0.2), P(0.3, 1.4))))
        assertEquals("C12", PanelLocator.zone(P(599.0, 250.0), 600.0, 400.0, 4, 12))
    }

    @Test
    fun markerMapLocatesStickers() {
        // a 1200 × 800 mm area with markers every 400 mm along both long edges (as on a tool), panel offset 0
        val map = (0..3).flatMap { i -> listOf(MapMarker(10 + i, 40.0 + i * 373.0, 40.0), MapMarker(20 + i, 40.0 + i * 373.0, 760.0)) }
        val st = listOf(P(200.0, 300.0) to 20.0, P(700.0, 500.0) to 20.0, P(1100.0, 150.0) to 20.0)
        val scene = Synthetic.panel(1200.0, 800.0, st, p, pxPerMm = 1.5, outW = 3000, outH = 2200, mapMarkers = map)
        val r = MapLocator.analyze(scene.image, p, map, 50.0, P(0.0, 0.0), 1200.0 to 800.0, 4, 6)
        println("map: ${r.messages}; ${r.stickers.map { it.mm to it.quality }}")
        assertEquals(8, r.markers.size)
        assertEquals(3, r.stickers.size)
        for ((c, _) in st) {
            val s = r.stickers.minBy { it.mm!!.dist(c) }
            assertTrue("sticker at $c found at ${s.mm}", s.mm!!.dist(c) < 6.0)
        }
        assertEquals("C4", r.stickers.minBy { it.mm!!.dist(P(700.0, 500.0)) }.zone)
    }

    @Test
    fun manualZonesStillFindsStickers() {
        val scene = Synthetic.panel(600.0, 400.0, placed, p)
        val r = MapLocator.stickersOnly(scene.image, p)
        assertEquals(4, r.stickers.size)
        assertTrue(r.stickers.all { it.quality == "none" })
    }
}
