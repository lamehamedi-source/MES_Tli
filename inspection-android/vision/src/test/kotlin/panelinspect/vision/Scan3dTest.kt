package panelinspect.vision

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import kotlin.math.abs

/** The 3D scan on rendered photos of a curved panel (cylinder section, radius 500 mm, 800 mm long) on a tool. */
class Scan3dTest {
    companion object {
        lateinit var scene: Synthetic3d
        lateinit var model: ScanModel
        val stickers = listOf(150.0 to 200.0, 420.0 to 470.0, 650.0 to 700.0, 300.0 to 610.0)
        const val ROWS = 4
        const val COLS = 6
        const val F = Synthetic3d.F

        @BeforeClass @JvmStatic
        fun scan() {
            scene = Synthetic3d()
            // bare panel scanned first (no stickers); focal guess 8 % off
            val photos = scene.walkAround().mapIndexed { k, pose -> ScanPhoto(scene.render(pose, seed = k.toLong()), F * 1.08) }
            val t0 = System.nanoTime()
            model = ScanReconstructor.run(photos, ScanParams(), VisionParams(), ROWS, COLS) { }
            println("Scan of 18 photos: ${"%.1f".format((System.nanoTime() - t0) / 1e9)} s")
            model.messages.forEach { println("  $it") }
        }

        /** Best similarity (scale, rotation, shift) taking [src] onto [dst]. */
        fun align(src: List<V3>, dst: List<V3>): (V3) -> V3 {
            val ms = V3.mean(src); val md = V3.mean(dst)
            val h = Mat.zeros(3, 3, CvType.CV_64F)
            var vs = 0.0
            for (k in src.indices) {
                val a = src[k] - ms; val b = dst[k] - md
                val av = doubleArrayOf(a.x, a.y, a.z); val bv = doubleArrayOf(b.x, b.y, b.z)
                for (i in 0..2) for (j in 0..2) h.put(i, j, h.get(i, j)[0] + bv[i] * av[j])
                vs += a.dot(a)
            }
            val w = Mat(); val u = Mat(); val vt = Mat()
            Core.SVDecomp(h, w, u, vt)
            val um = DoubleArray(9) { u.get(it / 3, it % 3)[0] }; val vtm = DoubleArray(9) { vt.get(it / 3, it % 3)[0] }
            var r = M3.mm(um, vtm)
            val det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6])
            if (det < 0) { for (i in 0..2) um[i * 3 + 2] = -um[i * 3 + 2]; r = M3.mm(um, vtm) }
            val sc = (0..2).sumOf { w.get(it, 0)[0] } / vs
            return { p -> md + M3.mul(r, p - ms) * sc }
        }

        fun truthToModel(m: ScanModel): (V3) -> V3 {
            val ls = scene.labels.filter { m.markers.containsKey(it.id) }
            return align(ls.map { scene.markerCentre(it) }, ls.map { V3.mean(m.markers[it.id]!!) })
        }
    }

    @Test fun symmetricEigenvectors() {
        val a = doubleArrayOf(4.0, 1.0, 0.0, 1.0, 3.0, 0.0, 0.0, 0.0, 1.0)
        val (vals, vecs) = M3.symEig(a)
        assertEquals(1.0, vals[0], 1e-9)
        for ((k, v) in vecs.withIndex()) assertEquals(0.0, (M3.mul(a, v) - v * vals[k]).norm(), 1e-9)
    }

    @Test fun allPhotosPlacedAndFocalFound() {
        assertTrue(model.messages.joinToString("\n"), model.ok)
        assertEquals(18, model.photosPlaced)
        assertTrue("rms ${model.rmsPx}", model.rmsPx < 1.0)
        assertEquals(F, model.focalPx, F * 0.01)
    }

    @Test fun markersInThePanelFrame() {
        // origin at the start corner, X along the length, Z up: the frame of the true scene shifted to the corner
        val o = scene.panelPoint(0.0, 0.0)
        var worst = 0.0
        for (l in scene.labels) {
            val est = V3.mean(model.markers[l.id] ?: continue)
            worst = maxOf(worst, est.dist(scene.markerCentre(l) - o))
        }
        println("markers: worst distance from the true position ${"%.1f".format(worst)} mm")
        assertTrue("worst $worst", worst < 10.0)
    }

    @Test fun panelSizeAlongTheSurface() {
        val s = model.surface!!
        println("length ${"%.1f".format(s.lengthMm)} width ${"%.1f".format(s.widthMm)} (true ${scene.length} × ${"%.1f".format(scene.width)})")
        assertEquals(scene.length, s.lengthMm, 8.0)
        assertEquals(scene.width, s.widthMm, 9.0)
    }

    @Test fun surfaceMatchesTheTrueShape() {
        val s = model.surface!!
        val toModel = truthToModel(model)
        var worst = 0.0; var sum = 0.0; var n = 0
        for (a in 0..10) for (c in 0..10) {
            val q = s.param(toModel(scene.panelPoint(a / 10.0 * scene.length, c / 10.0 * scene.width)))
            val d = abs(q[2] - s.radius(q[0], q[1]))
            worst = maxOf(worst, d); sum += d; n++
        }
        println("surface: mean distance ${"%.2f".format(sum / n)} mm, worst ${"%.2f".format(worst)} mm")
        assertTrue("worst $worst", worst < 4.0)
    }

    @Test fun overviewPhotoPlacesStickersOnTheSurface() {
        val pose = scene.lookAt(V3(400.0, -900.0, 1100.0), V3(400.0, 0.0, 150.0))
        val photo = scene.render(pose, stickers = stickers, seed = 99)
        val (res, st) = ScanLocator.analyze(photo, model, VisionParams(), ROWS, COLS)
        res.messages.forEach { println("  $it") }
        val o = scene.panelPoint(0.0, 0.0)
        val seen = stickers.filter { (sa, ta) ->
            // stickers on the far side of the curve are hidden from this camera
            val p = scene.panelPoint(sa, ta); val n = V3(0.0, p.y, p.z - scene.zc).unit()
            n.dot((pose.centre - p).unit()) > 0.35
        }
        assertEquals(seen.size, st.size)
        for ((sa, ta) in seen) {
            val truth = scene.panelPoint(sa, ta) - o
            val near = st.minBy { it.p.dist(truth) }
            println("sticker ($sa, $ta): along ${"%.1f".format(near.alongMm)} across ${"%.1f".format(near.acrossMm)}, " +
                "3D error ${"%.1f".format(near.p.dist(truth))} mm, zone ${near.zone}, ${near.quality}")
            assertEquals(sa, near.alongMm, 8.0)
            assertEquals(ta, near.acrossMm, 9.0)
            assertTrue(near.p.dist(truth) < 10.0)
            assertEquals(20.0, near.diameterMm, 2.0)
        }
        assertTrue(st.map { it.zone }.toString(), st.any { it.zone == "A2" })
    }

    @Test fun stickersOnTheScanPhotosAreFoundToo() {
        val photos = scene.walkAround(12).mapIndexed { k, pose -> ScanPhoto(scene.render(pose, stickers = stickers, seed = 50L + k), F) }
        val m = ScanReconstructor.run(photos, ScanParams(), VisionParams(), ROWS, COLS)
        m.messages.forEach { println("  $it") }
        assertTrue(m.ok)
        assertEquals(stickers.size, m.stickers.size)
        val toModel = truthToModel(m)
        for ((sa, ta) in stickers) {
            val truth = toModel(scene.panelPoint(sa, ta))
            val near = m.stickers.minBy { it.p.dist(truth) }
            println("scan sticker ($sa, $ta): error ${"%.1f".format(near.p.dist(truth))} mm, seen on ${near.views} photos, ${near.zone}")
            assertTrue(near.p.dist(truth) < 5.0)
        }
        // zones of 133 mm along (columns 1–6) and 218 mm across (rows A–D)
        assertEquals(listOf("A2", "C4", "D5", "C3").sorted(), m.stickers.map { it.zone }.sorted())
    }

    @Test fun markersOnlyStillGivesTheSurface() {
        val photos = scene.walkAround(12).mapIndexed { k, pose -> ScanPhoto(scene.render(pose, seed = 70L + k), F) }
        val m = ScanReconstructor.run(photos, ScanParams(links = "markers", findStickers = false), VisionParams(), ROWS, COLS)
        m.messages.forEach { println("  $it") }
        assertTrue(m.ok)
        assertEquals(scene.length, m.surface!!.lengthMm, 10.0)
    }
}
