package panelinspect.vision

import kotlinx.serialization.Serializable
import org.opencv.calib3d.Calib3d
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfDMatch
import org.opencv.core.MatOfDouble
import org.opencv.core.MatOfKeyPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.MatOfPoint3f
import org.opencv.core.Point
import org.opencv.core.Point3
import org.opencv.features2d.BFMatcher
import org.opencv.features2d.SIFT
import org.opencv.imgproc.Imgproc
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Settings of the 3D scan. Boundary markers are stuck on the panel along its edges, the label's outer edge on
 * the panel edge, numbered from the start corner; tool markers are on the tool or fixture. [links]: what links the
 * photos: "both" (markers and SIFT points), "markers" or "sift". The markers always give the scale (printed size).
 */
data class ScanParams(
    val boundaryIds: Set<Int> = (0..19).toSet(),
    val toolIds: Set<Int> = (20..49).toSet(),
    val markerSizeMm: Double = 50.0,
    val labelMarginMm: Double = 5.0,
    val links: String = "both",
    val siftFeatures: Int = 2000,
    val refineFocal: Boolean = true,
    val findStickers: Boolean = true,
    val mergeMm: Double = 20.0,
    val gridX: Int = 24,
    val gridT: Int = 18,
    val smoothing: Double = 1.0,
)

/** A scan photo, upright, and a first guess of its focal length in pixels. */
class ScanPhoto(val bgr: Mat, val focalPx: Double)

/** A sticker found in the scan or in an overview photo, placed on the 3D surface. */
@Serializable
data class Sticker3(
    val p: V3,
    val alongMm: Double,
    val acrossMm: Double,
    val zone: String,
    val diameterMm: Double,
    val views: Int,
    val quality: String,
    val photo: Int,
    val u: Double,
    val v: Double,
    val rPx: Double,
)

/**
 * The result of a 3D scan, in the panel frame (mm; origin at the start corner, X along the length, Z up).
 * [poses] are per photo (null: not placed); [focalPx] is for photos of [width] × [height].
 */
@Serializable
data class ScanModel(
    val width: Int,
    val height: Int,
    val focalPx: Double,
    val poses: List<Pose?>,
    val markers: Map<Int, List<V3>>,
    val points: List<V3>,
    val surface: PanelSurface?,
    val rmsPx: Double,
    val stickers: List<Sticker3>,
    val messages: List<String>,
) {
    val ok get() = surface != null
    val photosPlaced get() = poses.count { it != null }
}

object ScanReconstructor {
    private class Feat(val pts: List<P>, val desc: Mat?, val markers: List<Marker>, val nSift: Int)

    private class Track(val obs: MutableList<IntArray>, val markerKey: Int) // obs: (image, local index)

    fun run(
        photos: List<ScanPhoto>, p: ScanParams, vp: VisionParams, rows: Int, cols: Int,
        progress: (String) -> Unit = {},
    ): ScanModel {
        val msgs = ArrayList<String>()
        fun fail(m: String) = ScanModel(photos.firstOrNull()?.bgr?.cols() ?: 0, photos.firstOrNull()?.bgr?.rows() ?: 0,
            photos.firstOrNull()?.focalPx ?: 0.0, photos.map { null }, emptyMap(), emptyList(), null, 0.0, emptyList(), msgs + m)
        if (photos.size < 2) return fail("At least 2 photos are needed; 8 or more are recommended.")
        val w = photos[0].bgr.cols(); val h = photos[0].bgr.rows()
        val cx = w / 2.0; val cy = h / 2.0
        val useSift = p.links != "markers"
        val markersLink = p.links != "sift"
        val allIds = p.boundaryIds + p.toolIds
        // 1. features
        val feats = photos.mapIndexed { i, ph ->
            progress("Reading photo ${i + 1} of ${photos.size}")
            if (ph.bgr.cols() != w || ph.bgr.rows() != h) {
                msgs += "Photo ${i + 1} has another size: left out."
                Feat(emptyList(), null, emptyList(), 0)
            } else {
                val gray = Mat()
                Imgproc.cvtColor(ph.bgr, gray, Imgproc.COLOR_BGR2GRAY)
                val markers = MarkerDetector.detect(gray).filter { it.id in allIds }.groupBy { it.id }.filter { it.value.size == 1 }.map { it.value[0] }
                var pts = emptyList<P>()
                var desc: Mat? = null
                if (useSift) {
                    val sift = SIFT.create(p.siftFeatures)
                    val kps = MatOfKeyPoint()
                    val d = Mat()
                    sift.detectAndCompute(gray, Mat(), kps, d)
                    pts = kps.toArray().map { P(it.pt.x, it.pt.y) }
                    desc = d
                    kps.release()
                }
                gray.release()
                Feat(pts + markers.flatMap { it.corners }, desc, markers, pts.size)
            }
        }
        // 2. pairs to match
        val n = photos.size
        val ids = feats.map { f -> f.markers.map { it.id }.toSet() }
        val pairs = ArrayList<Pair<Int, Int>>()
        for (i in 0 until n) for (j in i + 1 until n) {
            if (n <= 16 || j - i <= 5 || ids[i].intersect(ids[j]).isNotEmpty()) pairs += i to j
        }
        // 3. union-find over all features
        val offset = IntArray(n + 1)
        for (i in 0 until n) offset[i + 1] = offset[i] + feats[i].pts.size
        val parent = IntArray(offset[n]) { it }
        fun find(a: Int): Int { var x = a; while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x] }; return x }
        fun union(a: Int, b: Int) { val ra = find(a); val rb = find(b); if (ra != rb) parent[max(ra, rb)] = min(ra, rb) }
        val thr = max(1.0, 0.0012 * max(w, h))
        val matcher = BFMatcher.create(Core.NORM_L2, false)
        val pairStrength = HashMap<Pair<Int, Int>, Int>()
        for ((k, pr) in pairs.withIndex()) {
            val (i, j) = pr
            if (k % 10 == 0) progress("Matching photos: ${k + 1} of ${pairs.size} pairs")
            val a = feats[i]; val b = feats[j]
            val cand = ArrayList<IntArray>()
            if (useSift && a.desc != null && b.desc != null && a.nSift >= 8 && b.nSift >= 8) {
                val knn = ArrayList<MatOfDMatch>()
                matcher.knnMatch(a.desc, b.desc, knn, 2)
                val used = HashSet<Int>()
                for (m in knn) {
                    val arr = m.toArray()
                    if (arr.size == 2 && arr[0].distance < 0.75 * arr[1].distance && used.add(arr[0].trainIdx)) cand += intArrayOf(arr[0].queryIdx, arr[0].trainIdx)
                    m.release()
                }
            }
            val markerPairs = ArrayList<IntArray>()
            for ((mi, ma) in a.markers.withIndex()) {
                val mj = b.markers.indexOfFirst { it.id == ma.id }
                if (mj >= 0) for (c in 0..3) markerPairs += intArrayOf(a.nSift + mi * 4 + c, b.nSift + mj * 4 + c)
            }
            var good = cand
            if (cand.size + markerPairs.size >= 12 && cand.isNotEmpty()) {
                val all = cand + markerPairs
                val m1 = MatOfPoint2f(*all.map { Point(a.pts[it[0]].x, a.pts[it[0]].y) }.toTypedArray())
                val m2 = MatOfPoint2f(*all.map { Point(b.pts[it[1]].x, b.pts[it[1]].y) }.toTypedArray())
                val mask = Mat()
                val fm = Calib3d.findFundamentalMat(m1, m2, Calib3d.FM_RANSAC, thr, 0.999, mask)
                good = if (fm.empty() || mask.rows() < all.size) ArrayList() else ArrayList(cand.indices.filter { mask.get(it, 0)[0] != 0.0 }.map { cand[it] })
                m1.release(); m2.release(); mask.release(); fm.release()
            } else if (cand.size < 12) good = ArrayList()
            if (good.size < 12) good = ArrayList()
            for (g in good) union(offset[i] + g[0], offset[j] + g[1])
            pairStrength[pr] = good.size + if (markersLink) markerPairs.size else 0
        }
        // marker corners with the same number and corner are the same point
        val markerNode = HashMap<Int, Int>()
        val nodeMarkerKey = HashMap<Int, Int>()
        for (i in 0 until n) for ((mi, m) in feats[i].markers.withIndex()) for (c in 0..3) {
            val node = offset[i] + feats[i].nSift + mi * 4 + c
            val key = m.id * 4 + c
            nodeMarkerKey[node] = key
            markerNode[key]?.let { union(it, node) } ?: run { markerNode[key] = node }
        }
        // 4. tracks
        val groups = HashMap<Int, MutableList<Int>>()
        for (node in 0 until offset[n]) groups.getOrPut(find(node)) { ArrayList() } += node
        val tracks = ArrayList<Track>()
        val imgOf = IntArray(offset[n]); for (i in 0 until n) for (q in offset[i] until offset[i + 1]) imgOf[q] = i
        for (g in groups.values) {
            if (g.size < 2) continue
            val byImg = g.groupBy { imgOf[it] }
            val obs = byImg.filter { it.value.size == 1 }.map { (img, nodes) -> intArrayOf(img, nodes[0] - offset[img]) }.toMutableList()
            if (obs.size < 2) continue
            val mk = g.firstNotNullOfOrNull { nodeMarkerKey[it] } ?: -1
            tracks += Track(obs, mk)
        }
        val inBa = BooleanArray(tracks.size) { tracks[it].markerKey < 0 || markersLink }
        val trackOf = Array(n) { HashMap<Int, Int>() }
        for ((ti, t) in tracks.withIndex()) for (o in t.obs) trackOf[o[0]][o[1]] = ti
        msgs += "Photos: $n; points followed across photos: ${tracks.count { it.markerKey < 0 }}; marker corners: ${tracks.count { it.markerKey >= 0 }}."
        // 5. first pair
        var f = photos[0].focalPx
        val k = Mat(3, 3, CvType.CV_64F)
        fun setK() { k.put(0, 0, f, 0.0, cx, 0.0, f, cy, 0.0, 0.0, 1.0) }
        setK()
        val poses = arrayOfNulls<Pose>(n)
        val pts3 = arrayOfNulls<V3>(tracks.size)
        fun norm(img: Int, idx: Int): P { val q = feats[img].pts[idx]; return P((q.x - cx) / f, (q.y - cy) / f) }
        fun triangulate(ti: Int, minAngleDeg: Double = 1.5): V3? {
            val views = tracks[ti].obs.filter { poses[it[0]] != null }.map { poses[it[0]]!! to norm(it[0], it[1]) }
            if (views.size < 2) return null
            val x = Lin.triangulate(views) ?: return null
            var maxAng = 0.0
            val rays = views.map { (x - it.first.centre).unit() }
            for (a in rays.indices) for (b in a + 1 until rays.size) maxAng = max(maxAng, Math.toDegrees(acos(rays[a].dot(rays[b]).coerceIn(-1.0, 1.0))))
            if (maxAng < minAngleDeg) return null
            for (o in tracks[ti].obs) {
                val pose = poses[o[0]] ?: continue
                val pr = pose.project(x, f, cx, cy) ?: return null
                if (pr.dist(feats[o[0]].pts[o[1]]) > 4 * thr) return null
            }
            return x
        }
        val candidates = pairStrength.entries.sortedByDescending { it.value }.take(8)
        var best: Triple<Pair<Int, Int>, Pose, Double>? = null
        for ((pr, strength) in candidates) {
            if (strength < 16) continue
            val (i, j) = pr
            val common = trackOf[i].filter { (_, ti) -> inBa[ti] && tracks[ti].obs.any { it[0] == j } }
            if (common.size < 12) continue
            val ia = common.keys.toList()
            val jb = ia.map { li -> tracks[trackOf[i][li]!!].obs.first { it[0] == j }[1] }
            val p1 = Mat(ia.size, 2, CvType.CV_64F); val p2 = Mat(ia.size, 2, CvType.CV_64F)
            for (q in ia.indices) {
                val a = feats[i].pts[ia[q]]; val b = feats[j].pts[jb[q]]
                p1.put(q, 0, a.x, a.y); p2.put(q, 0, b.x, b.y)
            }
            val mask = Mat()
            val e = Calib3d.findEssentialMat(p1, p2, k, Calib3d.RANSAC, 0.999, thr, 1000, mask)
            if (e.empty() || e.rows() != 3) continue
            val r = Mat(); val t = Mat()
            val good = Calib3d.recoverPose(e, p1, p2, k, r, t, mask)
            if (good < 10) continue
            val rot = DoubleArray(9) { r.get(it / 3, it % 3)[0] }
            val tv = V3(t.get(0, 0)[0], t.get(1, 0)[0], t.get(2, 0)[0])
            val pose = Pose.of(rot, tv)
            // median triangulation angle as baseline check
            val angles = ia.indices.mapNotNull { q ->
                val v1 = norm(i, ia[q]); val v2 = norm(j, jb[q])
                val x = Lin.triangulate(listOf(Pose.of(M3.eye(), V3.ZERO) to v1, pose to v2)) ?: return@mapNotNull null
                val r1 = x.unit(); val r2 = (x - pose.centre).unit()
                Math.toDegrees(acos(r1.dot(r2).coerceIn(-1.0, 1.0)))
            }.sorted()
            val med = if (angles.isEmpty()) 0.0 else angles[angles.size / 2]
            val score = good * min(1.0, med / 4.0)
            if (best == null || score > best.third) best = Triple(pr, pose, score)
            p1.release(); p2.release(); mask.release(); e.release(); r.release(); t.release()
        }
        if (best == null) return fail("No two photos share enough points or markers: take photos closer together (about 70 % overlap).")
        val (i0, j0) = best.first
        poses[i0] = Pose.of(M3.eye(), V3.ZERO)
        poses[j0] = best.second
        fun triangulateAll() {
            for (ti in tracks.indices) if (pts3[ti] == null && (inBa[ti])) pts3[ti] = triangulate(ti)
        }
        fun obsList(): List<Obs> {
            val list = ArrayList<Obs>()
            for ((ti, t) in tracks.withIndex()) {
                if (pts3[ti] == null || !inBa[ti]) continue
                for (o in t.obs) if (poses[o[0]] != null) {
                    val q = feats[o[0]].pts[o[1]]
                    list += Obs(o[0], ti, q.x, q.y, if (t.markerKey >= 0) 3.0 else 1.0)
                }
            }
            return list
        }
        fun adjust(iterations: Int, focal: Boolean) {
            val ba = BundleAdjuster(poses, pts3, obsList(), f, cx, cy, focal, i0, huberPx = thr * 2)
            ba.run(iterations)
            if (ba.f > 0.2 * w && ba.f < 5.0 * w) f = ba.f
            setK()
            // drop points that do not fit
            for ((ti, t) in tracks.withIndex()) {
                val x = pts3[ti] ?: continue
                var bad = false
                for (o in t.obs) {
                    val pose = poses[o[0]] ?: continue
                    val pr = pose.project(x, f, cx, cy)
                    if (pr == null || pr.dist(feats[o[0]].pts[o[1]]) > 4 * thr) { bad = true; break }
                }
                if (bad) pts3[ti] = null
            }
        }
        triangulateAll()
        adjust(15, false)
        // 6. add the other photos one by one
        val failed = HashSet<Int>()
        while (true) {
            var bestImg = -1; var bestCount = 0
            for (img in 0 until n) {
                if (poses[img] != null || img in failed) continue
                val c = trackOf[img].count { (_, ti) -> pts3[ti] != null }
                if (c > bestCount) { bestCount = c; bestImg = img }
            }
            if (bestImg < 0 || bestCount < 8) break
            progress("Placing photo ${poses.count { it != null } + 1} of $n")
            val corr = trackOf[bestImg].filter { (_, ti) -> pts3[ti] != null }.toList()
            val obj = MatOfPoint3f(*corr.map { (_, ti) -> pts3[ti]!!.let { Point3(it.x, it.y, it.z) } }.toTypedArray())
            val img2 = MatOfPoint2f(*corr.map { (li, _) -> feats[bestImg].pts[li].let { Point(it.x, it.y) } }.toTypedArray())
            val rvec = Mat(); val tvec = Mat(); val inl = Mat()
            val ok = Calib3d.solvePnPRansac(obj, img2, k, MatOfDouble(), rvec, tvec, false, 300, (3 * thr).toFloat(), 0.999, inl, Calib3d.SOLVEPNP_EPNP)
            if (!ok || inl.rows() < 8) { failed += bestImg; continue }
            val rot = M3.exp(V3(rvec.get(0, 0)[0], rvec.get(1, 0)[0], rvec.get(2, 0)[0]))
            poses[bestImg] = Pose.of(rot, V3(tvec.get(0, 0)[0], tvec.get(1, 0)[0], tvec.get(2, 0)[0]))
            obj.release(); img2.release(); rvec.release(); tvec.release(); inl.release()
            triangulateAll()
            val placed = poses.count { it != null }
            adjust(if (placed % 4 == 0) 15 else 6, p.refineFocal && placed >= 4)
        }
        // 7. final adjustment
        progress("Adjusting all photos and points")
        for (ti in tracks.indices) if (inBa[ti] && pts3[ti] == null) pts3[ti] = triangulate(ti)
        adjust(30, p.refineFocal && poses.count { it != null } >= 4)
        for (ti in tracks.indices) if (inBa[ti] && pts3[ti] == null) pts3[ti] = triangulate(ti)
        val finalBa = BundleAdjuster(poses, pts3, obsList(), f, cx, cy, p.refineFocal && poses.count { it != null } >= 4, i0, huberPx = thr * 2)
        finalBa.run(30)
        f = finalBa.f
        val rms = finalBa.rmsPx()
        // markers not used to link the photos are placed now
        for (ti in tracks.indices) if (!inBa[ti]) pts3[ti] = triangulate(ti, 1.0)
        val placed = poses.count { it != null }
        msgs += "Photos placed: $placed of $n; reprojection error ${"%.2f".format(rms)} px; focal ${"%.0f".format(f)} px."
        if (placed < n) msgs += "${n - placed} photo(s) could not be placed: they share too little with the others."
        // 8. scale from the printed marker size
        val markerCorners = HashMap<Int, Array<V3?>>()
        for ((ti, t) in tracks.withIndex()) if (t.markerKey >= 0 && pts3[ti] != null) {
            markerCorners.getOrPut(t.markerKey / 4) { arrayOfNulls(4) }[t.markerKey % 4] = pts3[ti]
        }
        val full = markerCorners.filter { e -> e.value.all { it != null } }.mapValues { e -> e.value.map { it!! } }
        val edges = full.values.flatMap { c -> (0..3).map { c[it].dist(c[(it + 1) % 4]) } }.sorted()
        if (edges.isEmpty()) return fail("No marker was seen in 2 or more placed photos: the size cannot be measured.")
        val scale = p.markerSizeMm / edges[edges.size / 2]
        val spread = edges.map { abs(it * scale - p.markerSizeMm) }.sorted()[edges.size / 2]
        msgs += "Scale from ${full.size} markers; marker sides agree within ${"%.1f".format(spread)} mm."
        // 9. panel frame
        val boundary = full.filterKeys { it in p.boundaryIds }
        val tool = full.filterKeys { it in p.toolIds }
        if (boundary.size < 2) return fail("Fewer than 2 boundary markers were placed: the panel outline is unknown.")
        val camCentre = V3.mean(poses.filterNotNull().map { it.centre })
        fun markerNormal(c: List<V3>) = (c[2] - c[0]).cross(c[3] - c[1]).unit()
        val allCentres = full.values.map { V3.mean(it) }
        val mc = V3.mean(allCentres)
        var up = run {
            val src = if (tool.isNotEmpty()) tool else boundary
            val nm = V3.mean(src.values.map { c -> markerNormal(c).let { if (it.dot(camCentre - V3.mean(c)) < 0) it * -1.0 else it } })
            nm.unit()
        }
        if (up.dot(camCentre - mc) < 0) up = up * -1.0
        val bCentres = boundary.mapValues { V3.mean(it.value) }
        // the length runs along the first edge: boundary labels are numbered 0, 1, 2 … from the start corner along
        // it; the direction comes from the lowest numbers that lie on one line
        val ordered = bCentres.keys.sorted().map { bCentres[it]!! }
        val firstId = bCentres.keys.min()
        fun flat(v: V3) = v - up * v.dot(up)
        var run = ordered.take(2)
        for (m in 3..minOf(5, ordered.size)) {
            val cand = ordered.take(m)
            val dir = flat(cand.last() - cand.first()).unit()
            val off = cand.maxOf { q -> val d = flat(q - cand.first()); (d - dir * d.dot(dir)).norm() }
            if (off < 0.05 * flat(cand.last() - cand.first()).norm()) run = cand else break
        }
        val xAxis = flat(run.last() - run.first()).unit()
        val yAxis = up.cross(xAxis).unit()
        val rf = M3.rows(xAxis, yAxis, up)
        val o0 = bCentres[firstId]!!
        fun toFrame(q: V3) = M3.mul(rf, (q - o0) * scale)
        val framePoses = poses.map { pz ->
            pz?.let { Pose.of(M3.mm(it.rot, M3.t(rf)), (M3.mul(it.rot, o0) + it.t) * scale) }
        }
        val frameMarkers = full.mapValues { e -> e.value.map { toFrame(it) } }
        // 10. surface
        progress("Fitting the panel surface")
        val bCorners = frameMarkers.filterKeys { it in p.boundaryIds }.values.flatten()
        val ys = bCorners.map { it.y }; val zs = bCorners.map { it.z }
        val width = max(ys.max() - ys.min(), 200.0)
        val axisY = (ys.max() + ys.min()) / 2
        val axisZ = zs.min() - 0.5 * width
        fun th(q: V3) = Math.atan2(q.y - axisY, q.z - axisZ)
        fun rho(q: V3) = Math.hypot(q.y - axisY, q.z - axisZ)
        val g = p.labelMarginMm
        val rx0 = bCorners.minOf { it.x } - g; val rx1 = bCorners.maxOf { it.x } + g
        val cMin = bCorners.minOf { th(it) }; val cMax = bCorners.maxOf { th(it) }
        val firstFrame = V3.mean(frameMarkers[firstId]!!)
        val startAtT0 = abs(th(firstFrame) - cMin) <= abs(th(firstFrame) - cMax)
        // only points inside the panel outline: the tool around it is not part of the panel
        val siftPts = tracks.indices.filter { tracks[it].markerKey < 0 && pts3[it] != null }.map { toFrame(pts3[it]!!) }
            .filter { q -> q.x in rx0..rx1 && th(q) in cMin..cMax }
        val fitPts = siftPts + bCorners
        val fitW = siftPts.map { 1.0 } + bCorners.map { 5.0 }
        val (fitted, keep) = PanelSurface.fit(fitPts, fitW, axisY, axisZ, rx0, rx1, cMin, cMax, startAtT0, p.gridX, p.gridT, p.smoothing)
        // the panel edge is the labels' outer edge: the label margin beyond the marker corners, along the surface
        fun beyond(from: Double, dir: Double): Double {
            val xm = (rx0 + rx1) / 2
            var t = from; var arc = 0.0; var prev = fitted.point(xm, t)
            val dt = 0.0002 * dir
            while (arc < g && abs(t - from) < 0.5) { t += dt; val q = fitted.point(xm, t); arc += q.dist(prev); prev = q }
            return t
        }
        val surf0 = fitted.copy(t0 = beyond(cMin, -1.0), t1 = beyond(cMax, 1.0))
        val origin = surf0.point(rx0, surf0.tStart)
        val surface = surf0.translated(origin)
        val kept = fitPts.indices.filter { keep[it] && it < siftPts.size }.map { fitPts[it] - origin }
        val finalPoses = framePoses.map { pz -> pz?.let { Pose.of(it.rot, it.t + M3.mul(it.rot, origin)) } }
        val finalMarkers = frameMarkers.mapValues { e -> e.value.map { it - origin } }
        msgs += "Surface from ${kept.size} points and ${boundary.size} boundary markers; panel " +
            "${"%.0f".format(surface.lengthMm)} × ${"%.0f".format(surface.widthMm)} mm along the surface."
        // 11. stickers seen in the scan photos
        val stickers = if (!p.findStickers) emptyList() else {
            progress("Looking for stickers")
            val found = ArrayList<Sticker3>()
            for (img in 0 until n) {
                val pose = finalPoses[img] ?: continue
                found += ScanLocator.stickersInPhoto(photos[img].bgr, img, pose, f, surface, kept, vp, rows, cols)
            }
            ScanLocator.merge(found, p.mergeMm)
        }
        if (p.findStickers) msgs += "Stickers found on the scan photos: ${stickers.size}."
        for (fe in feats) fe.desc?.release()
        k.release()
        return ScanModel(w, h, f, finalPoses, finalMarkers, sample(kept, 4000), surface, rms, stickers, msgs)
    }

    private fun sample(ps: List<V3>, max: Int): List<V3> =
        if (ps.size <= max) ps else ps.indices.filter { it % ((ps.size + max - 1) / max) == 0 }.map { ps[it] }
}

/** Places photos and stickers on a finished scan. */
object ScanLocator {
    /** The pose of a photo from the scan's markers it shows; null if fewer than one marker. Returns pose and count. */
    fun pose(markers: List<Marker>, model: ScanModel, f: Double, cx: Double, cy: Double): Pair<Pose, Int>? {
        val use = markers.filter { model.markers.containsKey(it.id) }
        if (use.isEmpty()) return null
        val obj = MatOfPoint3f(*use.flatMap { m -> model.markers[m.id]!!.map { Point3(it.x, it.y, it.z) } }.toTypedArray())
        val img = MatOfPoint2f(*use.flatMap { m -> m.corners.map { Point(it.x, it.y) } }.toTypedArray())
        val k = Mat(3, 3, CvType.CV_64F)
        k.put(0, 0, f, 0.0, cx, 0.0, f, cy, 0.0, 0.0, 1.0)
        val rvec = Mat(); val tvec = Mat()
        val ok = if (use.size >= 3) Calib3d.solvePnPRansac(obj, img, k, MatOfDouble(), rvec, tvec, false, 200, 4f, 0.999, Mat(), Calib3d.SOLVEPNP_SQPNP)
        else Calib3d.solvePnP(obj, img, k, MatOfDouble(), rvec, tvec, false, Calib3d.SOLVEPNP_SQPNP)
        if (!ok) return null
        // refine with all points
        Calib3d.solvePnP(obj, img, k, MatOfDouble(), rvec, tvec, true, Calib3d.SOLVEPNP_ITERATIVE)
        val pose = Pose.of(M3.exp(V3(rvec.get(0, 0)[0], rvec.get(1, 0)[0], rvec.get(2, 0)[0])), V3(tvec.get(0, 0)[0], tvec.get(1, 0)[0], tvec.get(2, 0)[0]))
        obj.release(); img.release(); k.release(); rvec.release(); tvec.release()
        return pose to use.size
    }

    /** Green stickers of one placed photo, put on the surface. */
    fun stickersInPhoto(
        bgr: Mat, photo: Int, pose: Pose, f: Double, surface: PanelSurface, support: List<V3>,
        vp: VisionParams, rows: Int, cols: Int, fewMarkers: Boolean = false,
    ): List<Sticker3> {
        val cx = bgr.cols() / 2.0; val cy = bgr.rows() / 2.0
        val out = ArrayList<Sticker3>()
        for (b in StickerDetector.detect(bgr, vp.stickerColor, vp.minStickerPx)) {
            val ray = pose.ray(b.c, f, cx, cy)
            val hit = surface.intersect(pose.centre, ray) ?: continue
            if (!surface.inside(hit[0], hit[1], 10.0)) continue
            val p3 = surface.point(hit[0], hit[1])
            val depth = pose.toCam(p3).z
            val dia = b.major * depth / f
            if (abs(dia - vp.stickerDiameterMm) > vp.stickerDiameterMm * vp.stickerTolerance * 1.5) continue
            val near = support.count { it.dist(p3) < 60.0 }
            val quality = if (near >= 3 && !fewMarkers) "exact" else "approximate"
            val s = surface.surfaceMm(hit[0], hit[1])
            out += Sticker3(p3, s.x, s.y, surface.zone(hit[0], hit[1], rows, cols), dia, 1, quality, photo, b.c.x, b.c.y, b.major / 2)
        }
        return out
    }

    /** A point of a placed photo, put on the surface: (point, along/across, x and t); null if the ray misses. */
    fun locate(px: P, pose: Pose, f: Double, cx: Double, cy: Double, surface: PanelSurface): Pair<V3, P>? {
        val hit = surface.intersect(pose.centre, pose.ray(px, f, cx, cy)) ?: return null
        return surface.point(hit[0], hit[1]) to surface.surfaceMm(hit[0], hit[1])
    }

    /** One sticker per cluster of sightings closer than [mergeMm]; the photo where it looks biggest is kept. */
    fun merge(all: List<Sticker3>, mergeMm: Double): List<Sticker3> {
        val left = all.toMutableList()
        val out = ArrayList<Sticker3>()
        while (left.isNotEmpty()) {
            val a = left.removeAt(0)
            val group = mutableListOf(a)
            var grew = true
            while (grew) {
                grew = false
                val it = left.iterator()
                while (it.hasNext()) {
                    val b = it.next()
                    if (group.any { g -> g.p.dist(b.p) < mergeMm }) { group += b; it.remove(); grew = true }
                }
            }
            val best = group.maxBy { it.rPx }
            val c = V3.mean(group.map { it.p })
            val q = if (group.any { it.quality == "exact" }) "exact" else "approximate"
            out += best.copy(p = c, views = group.size, quality = q, diameterMm = group.map { it.diameterMm }.average(),
                alongMm = group.map { it.alongMm }.average(), acrossMm = group.map { it.acrossMm }.average())
        }
        return out.sortedWith(compareBy({ it.alongMm }, { it.acrossMm }))
    }

    /** An overview photo on a finished scan: placed from its markers, stickers put on the surface. */
    fun analyze(bgr: Mat, model: ScanModel, vp: VisionParams, rows: Int, cols: Int): Pair<OverviewResult, List<Sticker3>> {
        val surface = model.surface
        val markers = MarkerDetector.detect(bgr)
        val f = model.focalPx * max(bgr.cols(), bgr.rows()) / max(model.width, model.height)
        val msgs = ArrayList<String>()
        if (surface == null) return OverviewResult(bgr.cols(), bgr.rows(), markers, null, emptyList(), 0, listOf("The 3D scan is not finished.")) to emptyList()
        val placed = pose(markers, model, f, bgr.cols() / 2.0, bgr.rows() / 2.0)
        if (placed == null) {
            msgs += "No scan marker in this photo: it cannot be placed on the panel. Include 2 or more markers."
            val blobs = StickerDetector.detect(bgr, vp.stickerColor, vp.minStickerPx)
            return OverviewResult(bgr.cols(), bgr.rows(), markers, null, blobs.map { Sticker(it, null, null, null, true) }, 0, msgs) to emptyList()
        }
        val (pose, count) = placed
        msgs += "Scan markers seen: $count" + if (count < 2) " (2 or more give better positions)" else ""
        val st = stickersInPhoto(bgr, -1, pose, f, surface, model.points, vp, rows, cols, fewMarkers = count < 2)
        val byBlob = st.associateBy { P(it.u, it.v) }
        val blobs = StickerDetector.detect(bgr, vp.stickerColor, vp.minStickerPx)
        val stickers = blobs.map { b ->
            val s = byBlob[b.c]
            if (s != null) Sticker(b, P(s.alongMm, s.acrossMm), s.diameterMm, s.zone, true, s.quality, s.p)
            else Sticker(b, null, null, null, false)
        }.filter { it.mm != null }
        msgs += "Stickers on the panel: ${stickers.size}"
        return OverviewResult(bgr.cols(), bgr.rows(), markers, null, stickers, blobs.size - stickers.size, msgs, pose, f) to st
    }
}
