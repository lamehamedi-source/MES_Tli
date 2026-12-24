package panelinspect.vision

import kotlin.math.sqrt

/** One image measurement of a 3D point: camera index, point index, pixel position and weight. */
class Obs(val cam: Int, val pt: Int, val u: Double, val v: Double, val w: Double = 1.0)

/**
 * Bundle adjustment: refines the camera poses, the 3D points and (optionally) the shared focal length together,
 * by Levenberg–Marquardt on the reprojection errors, with a Huber loss against wrong matches. The point blocks are
 * eliminated (Schur complement), so the system solved has the size of the cameras only.
 * Camera [fixedCam] is held fixed (it sets the frame); the scale is held by the damping.
 */
class BundleAdjuster(
    val poses: Array<Pose?>,
    val points: Array<V3?>,
    val obs: List<Obs>,
    var f: Double,
    val cx: Double,
    val cy: Double,
    val refineFocal: Boolean,
    val fixedCam: Int,
    val huberPx: Double = 2.0,
) {
    private val camIdx = IntArray(poses.size) { -1 }
    private val nc: Int
    private val dim: Int

    init {
        var k = 0
        val used = obs.map { it.cam }.toSet()
        for (i in poses.indices) if (i != fixedCam && poses[i] != null && i in used) camIdx[i] = k++
        nc = k
        dim = nc * 6 + if (refineFocal) 1 else 0
    }

    private fun active(o: Obs) = poses[o.cam] != null && points[o.pt] != null

    fun cost(): Double {
        var c = 0.0
        for (o in obs) if (active(o)) c += robust(residual(o, poses[o.cam]!!, points[o.pt]!!, f), o.w)
        return c
    }

    fun rmsPx(): Double {
        var s = 0.0; var n = 0
        for (o in obs) if (active(o)) {
            val r = residual(o, poses[o.cam]!!, points[o.pt]!!, f) ?: continue
            s += r[0] * r[0] + r[1] * r[1]; n++
        }
        return if (n == 0) 0.0 else sqrt(s / n)
    }

    fun error(o: Obs): Double {
        val r = residual(o, poses[o.cam] ?: return Double.MAX_VALUE, points[o.pt] ?: return Double.MAX_VALUE, f)
            ?: return Double.MAX_VALUE
        return sqrt(r[0] * r[0] + r[1] * r[1])
    }

    private fun residual(o: Obs, pose: Pose, x: V3, f: Double): DoubleArray? {
        val c = pose.toCam(x)
        if (c.z <= 1e-9) return null
        return doubleArrayOf(f * c.x / c.z + cx - o.u, f * c.y / c.z + cy - o.v)
    }

    private fun robust(r: DoubleArray?, w: Double): Double {
        if (r == null) return 1e4 * w
        val e = sqrt(r[0] * r[0] + r[1] * r[1])
        return w * if (e <= huberPx) 0.5 * e * e else huberPx * (e - 0.5 * huberPx)
    }

    /** Runs up to [iterations] steps; returns the final cost. */
    fun run(iterations: Int = 20): Double {
        var lambda = 1e-3
        var cost = cost()
        val np = points.size
        for (it in 0 until iterations) {
            // accumulate the normal equations
            val u = Array(dim) { DoubleArray(dim) }
            val gc = DoubleArray(dim)
            val vBlocks = arrayOfNulls<DoubleArray>(np)
            val gp = arrayOfNulls<DoubleArray>(np)
            // per point: list of (camera row offset or -1 for fixed, 6x3 block W) and focal 1x3
            val wBlocks = arrayOfNulls<MutableMap<Int, DoubleArray>>(np)
            val wf = arrayOfNulls<DoubleArray>(np)
            for (o in obs) {
                if (!active(o)) continue
                val pose = poses[o.cam]!!
                val x = points[o.pt]!!
                val r = pose.rot
                val q = M3.mul(r, x)
                val c = q + pose.t
                if (c.z <= 1e-9) continue
                val iz = 1 / c.z
                val ru = f * c.x * iz + cx - o.u
                val rv = f * c.y * iz + cy - o.v
                val e = sqrt(ru * ru + rv * rv)
                val hw = o.w * if (e <= huberPx) 1.0 else huberPx / e
                // d(proj)/d(cam point)
                val a00 = f * iz; val a02 = -f * c.x * iz * iz
                val a11 = f * iz; val a12 = -f * c.y * iz * iz
                // camera block: d c/d omega = -[q]x, d c / d t = I
                // -[q]x = [[0, q.z, -q.y], [-q.z, 0, q.x], [q.y, -q.x, 0]]
                val jc = Array(2) { DoubleArray(6) }
                val dcdw = arrayOf(doubleArrayOf(0.0, q.z, -q.y), doubleArrayOf(-q.z, 0.0, q.x), doubleArrayOf(q.y, -q.x, 0.0))
                for (k in 0..2) {
                    jc[0][k] = a00 * dcdw[0][k] + a02 * dcdw[2][k]
                    jc[1][k] = a11 * dcdw[1][k] + a12 * dcdw[2][k]
                }
                jc[0][3] = a00; jc[0][4] = 0.0; jc[0][5] = a02
                jc[1][3] = 0.0; jc[1][4] = a11; jc[1][5] = a12
                // point block: d c / d X = R
                val jp = Array(2) { DoubleArray(3) }
                for (k in 0..2) {
                    jp[0][k] = a00 * r[k] + a02 * r[6 + k]
                    jp[1][k] = a11 * r[3 + k] + a12 * r[6 + k]
                }
                val jfv = doubleArrayOf(c.x * iz, c.y * iz)
                val res = doubleArrayOf(ru, rv)
                val ci = camIdx[o.cam]
                val off = if (ci >= 0) ci * 6 else -1
                val fo = if (refineFocal) nc * 6 else -1
                // U
                if (off >= 0) for (a in 0..5) {
                    for (b in 0..5) u[off + a][off + b] += hw * (jc[0][a] * jc[0][b] + jc[1][a] * jc[1][b])
                    gc[off + a] -= hw * (jc[0][a] * res[0] + jc[1][a] * res[1])
                }
                if (fo >= 0) {
                    u[fo][fo] += hw * (jfv[0] * jfv[0] + jfv[1] * jfv[1])
                    gc[fo] -= hw * (jfv[0] * res[0] + jfv[1] * res[1])
                    if (off >= 0) for (a in 0..5) {
                        val v = hw * (jc[0][a] * jfv[0] + jc[1][a] * jfv[1])
                        u[off + a][fo] += v; u[fo][off + a] += v
                    }
                }
                // V, gp
                val vb = vBlocks[o.pt] ?: DoubleArray(9).also { vBlocks[o.pt] = it }
                val g = gp[o.pt] ?: DoubleArray(3).also { gp[o.pt] = it }
                for (a in 0..2) {
                    for (b in 0..2) vb[a * 3 + b] += hw * (jp[0][a] * jp[0][b] + jp[1][a] * jp[1][b])
                    g[a] -= hw * (jp[0][a] * res[0] + jp[1][a] * res[1])
                }
                // W
                if (off >= 0) {
                    val m = wBlocks[o.pt] ?: HashMap<Int, DoubleArray>().also { wBlocks[o.pt] = it }
                    val wb = m.getOrPut(off) { DoubleArray(18) }
                    for (a in 0..5) for (b in 0..2) wb[a * 3 + b] += hw * (jc[0][a] * jp[0][b] + jc[1][a] * jp[1][b])
                }
                if (fo >= 0) {
                    val wfb = wf[o.pt] ?: DoubleArray(3).also { wf[o.pt] = it }
                    for (b in 0..2) wfb[b] += hw * (jfv[0] * jp[0][b] + jfv[1] * jp[1][b])
                }
            }
            // try steps with increasing damping until the cost goes down
            var accepted = false
            var tries = 0
            while (!accepted && tries < 8) {
                tries++
                val s = Array(dim) { i -> DoubleArray(dim) { j -> u[i][j] } }
                for (i in 0 until dim) s[i][i] += lambda * maxOf(u[i][i], 1e-9)
                val rhs = gc.copyOf()
                val vInv = arrayOfNulls<DoubleArray>(np)
                for (j in 0 until np) {
                    val vb = vBlocks[j] ?: continue
                    val d = vb.copyOf()
                    for (k in 0..2) d[k * 4] += lambda * maxOf(vb[k * 4], 1e-9)
                    val inv = M3.inv(d) ?: continue
                    vInv[j] = inv
                    // the rows of W for this point: camera blocks and focal
                    val rowsW = ArrayList<Pair<Int, DoubleArray>>()
                    wBlocks[j]?.forEach { (off, wb) -> for (a in 0..5) rowsW += (off + a) to doubleArrayOf(wb[a * 3], wb[a * 3 + 1], wb[a * 3 + 2]) }
                    wf[j]?.let { rowsW += (nc * 6) to it }
                    // W V^-1
                    val wv = rowsW.map { (row, w) ->
                        row to doubleArrayOf(
                            w[0] * inv[0] + w[1] * inv[3] + w[2] * inv[6],
                            w[0] * inv[1] + w[1] * inv[4] + w[2] * inv[7],
                            w[0] * inv[2] + w[1] * inv[5] + w[2] * inv[8],
                        )
                    }
                    val g = gp[j]!!
                    for ((ra, a) in wv) {
                        rhs[ra] -= a[0] * g[0] + a[1] * g[1] + a[2] * g[2]
                        for ((rb, b) in rowsW) s[ra][rb] -= a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
                    }
                }
                val dc = if (dim > 0) Lin.solve(s, rhs) else DoubleArray(0)
                if (dc == null) { lambda *= 10; continue }
                // back-substitute the points
                val newPoints = points.copyOf()
                for (j in 0 until np) {
                    val inv = vInv[j] ?: continue
                    val g = gp[j]!!.copyOf()
                    wBlocks[j]?.forEach { (off, wb) -> for (b in 0..2) { var sum = 0.0; for (a in 0..5) sum += wb[a * 3 + b] * dc[off + a]; g[b] -= sum } }
                    wf[j]?.let { w -> for (b in 0..2) g[b] -= w[b] * dc[nc * 6] }
                    val d = V3(inv[0] * g[0] + inv[1] * g[1] + inv[2] * g[2], inv[3] * g[0] + inv[4] * g[1] + inv[5] * g[2], inv[6] * g[0] + inv[7] * g[1] + inv[8] * g[2])
                    newPoints[j] = points[j]!! + d
                }
                val newPoses = poses.copyOf()
                for (i in poses.indices) {
                    val ci = camIdx[i]
                    if (ci < 0) continue
                    val p = poses[i]!!
                    val o = ci * 6
                    val rot = M3.mm(M3.exp(V3(dc[o], dc[o + 1], dc[o + 2])), p.rot)
                    newPoses[i] = Pose.of(rot, p.t + V3(dc[o + 3], dc[o + 4], dc[o + 5]))
                }
                val newF = if (refineFocal) f + dc[nc * 6] else f
                val oldPoses = poses.copyOf(); val oldPoints = points.copyOf(); val oldF = f
                System.arraycopy(newPoses, 0, poses, 0, poses.size)
                System.arraycopy(newPoints, 0, points, 0, np)
                f = newF
                val nCost = cost()
                if (nCost < cost && newF > 0) {
                    accepted = true
                    val gain = (cost - nCost) / maxOf(cost, 1e-12)
                    cost = nCost
                    lambda = maxOf(lambda / 3, 1e-7)
                    if (gain < 1e-7) return cost
                } else {
                    System.arraycopy(oldPoses, 0, poses, 0, poses.size)
                    System.arraycopy(oldPoints, 0, points, 0, np)
                    f = oldF
                    lambda *= 10
                }
            }
            if (!accepted) break
        }
        return cost
    }
}
