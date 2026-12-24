package panelinspect.vision

import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The panel's freeform surface, in the panel frame (mm): X along the length, Z up from the tool, Y = Z × X.
 *
 * The surface is described around an axis parallel to X, below the panel (at [axisY], [axisZ]): for a position x
 * along the axis and an angle t around it (0 = straight up), the surface is at distance [radius] from the axis.
 * The distances are a smooth grid ([nx] × [nt] values over x [gx0]..[gx1] and t [gt0]..[gt1]) fitted through the scan's
 * points. This holds any panel that the axis sees from below without overhang: flat, single or double curved.
 *
 * The panel itself is the part x [x0]..[x1], t [t0]..[t1] (from the boundary markers). Positions on the panel are
 * measured along the surface from the start corner (x0 and t0, or t1 when [startAtT0] is false): "along" the length
 * and "across" the curve.
 */
@Serializable
data class PanelSurface(
    val axisY: Double,
    val axisZ: Double,
    val gx0: Double,
    val gx1: Double,
    val gt0: Double,
    val gt1: Double,
    val nx: Int,
    val nt: Int,
    val r: List<Double>,
    val x0: Double,
    val x1: Double,
    val t0: Double,
    val t1: Double,
    val startAtT0: Boolean = true,
) {
    @Transient private val ra: DoubleArray = r.toDoubleArray()

    val tStart get() = if (startAtT0) t0 else t1
    val tEnd get() = if (startAtT0) t1 else t0

    fun radius(x: Double, t: Double): Double {
        val gi = ((x - gx0) / (gx1 - gx0) * (nx - 1)).coerceIn(0.0, nx - 1.0)
        val gj = ((t - gt0) / (gt1 - gt0) * (nt - 1)).coerceIn(0.0, nt - 1.0)
        val i = min(floor(gi).toInt(), nx - 2).coerceAtLeast(0)
        val j = min(floor(gj).toInt(), nt - 2).coerceAtLeast(0)
        val fx = gi - i; val fy = gj - j
        return ra[i * nt + j] * (1 - fx) * (1 - fy) + ra[(i + 1) * nt + j] * fx * (1 - fy) +
            ra[i * nt + j + 1] * (1 - fx) * fy + ra[(i + 1) * nt + j + 1] * fx * fy
    }

    fun point(x: Double, t: Double): V3 {
        val rho = radius(x, t)
        return V3(x, axisY + rho * sin(t), axisZ + rho * cos(t))
    }

    /** x, angle and distance from the axis of a point. */
    fun param(p: V3): DoubleArray = doubleArrayOf(p.x, atan2(p.y - axisY, p.z - axisZ), hypot(p.y - axisY, p.z - axisZ))

    /** Outward unit normal (away from the axis side). */
    fun normal(x: Double, t: Double): V3 {
        val hx = (x1 - x0) / 200; val ht = (t1 - t0) / 200
        val du = point(x + hx, t) - point(x - hx, t)
        val dv = point(x, t + ht) - point(x, t - ht)
        var n = du.cross(dv).unit()
        val out = point(x, t) - V3(x, axisY, axisZ)
        if (n.dot(out) < 0) n = n * -1.0
        return n
    }

    fun inside(x: Double, t: Double, marginMm: Double = 0.0): Boolean {
        val rho = radius(x, t)
        val mt = marginMm / max(rho, 1.0)
        return x >= x0 - marginMm && x <= x1 + marginMm && t >= min(t0, t1) - mt && t <= max(t0, t1) + mt
    }

    /** Distance along the curve from the start edge to angle [t], at position [x]. */
    fun acrossMm(x: Double, t: Double, steps: Int = 64): Double {
        var s = 0.0
        var prev = point(x, tStart)
        for (k in 1..steps) {
            val p = point(x, tStart + (t - tStart) * k / steps)
            s += p.dist(prev); prev = p
        }
        return s
    }

    /** Distance along the length from the start end to [x], at angle [t]. */
    fun alongMm(x: Double, t: Double, steps: Int = 64): Double {
        var s = 0.0
        var prev = point(x0, t)
        for (k in 1..steps) {
            val p = point(x0 + (x - x0) * k / steps, t)
            s += p.dist(prev); prev = p
        }
        return if (x < x0) -s else s
    }

    val lengthMm get() = alongMm(x1, (t0 + t1) / 2)
    val widthMm get() = acrossMm((x0 + x1) / 2, tEnd)

    /** Along and across of a point given by x and t. */
    fun surfaceMm(x: Double, t: Double) = P(alongMm(x, t), acrossMm(x, t))

    /** Zone of a point: columns along the length (1 at the start end), rows across the curve (A at the start edge). */
    fun zone(x: Double, t: Double, rows: Int, cols: Int): String {
        val a = alongMm(x, t) / max(alongMm(x1, t), 1e-6)
        val c = acrossMm(x, t) / max(acrossMm(x, tEnd), 1e-6)
        val col = (a * cols).toInt().coerceIn(0, cols - 1) + 1
        val row = (c * rows).toInt().coerceIn(0, rows - 1)
        return PanelLocator.rowLabel(row) + col
    }

    /** The surface point at given fractions of the length and of the width (0..1), from the start corner. */
    fun at(fa: Double, fc: Double): V3 = point(x0 + (x1 - x0) * fa, tStart + (tEnd - tStart) * fc)

    /** First crossing of the ray from [o] along unit [d] with the surface (within the grid), as (x, t); null if none. */
    fun intersect(o: V3, d: V3, maxDist: Double = 20000.0): DoubleArray? {
        fun f(s: Double): Double? {
            val q = param(o + d * s)
            if (q[0] < gx0 || q[0] > gx1 || q[1] < gt0 || q[1] > gt1) return null
            return q[2] - radius(q[0], q[1])
        }
        val step = max((x1 - x0), 100.0) / 400
        var s = 0.0
        var prev: Double? = f(0.0)
        while (s < maxDist) {
            val sn = s + step
            val cur = f(sn)
            if (prev != null && cur != null && prev > 0 && cur <= 0) {
                var a = s; var b = sn
                repeat(40) {
                    val m = (a + b) / 2
                    val fm = f(m) ?: return@repeat
                    if (fm > 0) a = m else b = m
                }
                val q = param(o + d * ((a + b) / 2))
                return doubleArrayOf(q[0], q[1])
            }
            prev = cur; s = sn
        }
        return null
    }

    fun translated(o: V3) = copy(axisY = axisY - o.y, axisZ = axisZ - o.z, gx0 = gx0 - o.x, gx1 = gx1 - o.x, x0 = x0 - o.x, x1 = x1 - o.x)

    /** A triangle mesh of the panel region: [nu] × [nv] vertices, positions and normals, triangle indices. */
    class Mesh(val nu: Int, val nv: Int, val pos: FloatArray, val nrm: FloatArray, val idx: IntArray)

    fun mesh(nu: Int = 61, nv: Int = 41): Mesh {
        val pos = FloatArray(nu * nv * 3)
        val nrm = FloatArray(nu * nv * 3)
        for (i in 0 until nu) for (j in 0 until nv) {
            val x = x0 + (x1 - x0) * i / (nu - 1)
            val t = tStart + (tEnd - tStart) * j / (nv - 1)
            val p = point(x, t); val n = normal(x, t)
            val k = (i * nv + j) * 3
            pos[k] = p.x.toFloat(); pos[k + 1] = p.y.toFloat(); pos[k + 2] = p.z.toFloat()
            nrm[k] = n.x.toFloat(); nrm[k + 1] = n.y.toFloat(); nrm[k + 2] = n.z.toFloat()
        }
        val idx = IntArray((nu - 1) * (nv - 1) * 6)
        var m = 0
        for (i in 0 until nu - 1) for (j in 0 until nv - 1) {
            val a = i * nv + j; val b = (i + 1) * nv + j
            idx[m++] = a; idx[m++] = b; idx[m++] = a + 1
            idx[m++] = a + 1; idx[m++] = b; idx[m++] = b + 1
        }
        return Mesh(nu, nv, pos, nrm, idx)
    }

    companion object {
        /**
         * Fits the surface through [points] (with [weights]) over the panel region, with a smoothness penalty
         * [smooth]. Points far from the fitted surface are dropped (3 rounds). Returns the surface and, per point,
         * whether it was kept.
         */
        fun fit(
            points: List<V3>, weights: List<Double>, axisY: Double, axisZ: Double,
            x0: Double, x1: Double, t0: Double, t1: Double, startAtT0: Boolean,
            nx: Int = 24, nt: Int = 18, smooth: Double = 1.0,
        ): Pair<PanelSurface, BooleanArray> {
            val mx = (x1 - x0) * 0.08; val mt = abs(t1 - t0) * 0.08
            val gx0 = x0 - mx; val gx1 = x1 + mx
            val gt0 = min(t0, t1) - mt; val gt1 = max(t0, t1) + mt
            val n = nx * nt
            val prm = points.map { doubleArrayOf(it.x, atan2(it.y - axisY, it.z - axisZ), hypot(it.y - axisY, it.z - axisZ)) }
            val keep = BooleanArray(points.size) { k -> prm[k][0] in gx0..gx1 && prm[k][1] in gt0..gt1 }
            val rhoStart = prm.filterIndexed { k, _ -> keep[k] }.map { it[2] }.sorted().let { if (it.isEmpty()) 1000.0 else it[it.size / 2] }
            var sol = DoubleArray(n) { rhoStart }
            fun cell(k: Int): Pair<IntArray, DoubleArray> {
                val gi = ((prm[k][0] - gx0) / (gx1 - gx0) * (nx - 1)).coerceIn(0.0, nx - 1.0)
                val gj = ((prm[k][1] - gt0) / (gt1 - gt0) * (nt - 1)).coerceIn(0.0, nt - 1.0)
                val i = min(floor(gi).toInt(), nx - 2); val j = min(floor(gj).toInt(), nt - 2)
                val fx = gi - i; val fy = gj - j
                return intArrayOf(i * nt + j, (i + 1) * nt + j, i * nt + j + 1, (i + 1) * nt + j + 1) to
                    doubleArrayOf((1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy)
            }
            val cells = points.indices.map { if (keep[it]) cell(it) else null }
            for (round in 0 until 4) {
                val w = DoubleArray(points.size) { if (keep[it]) weights[it] else 0.0 }
                val totalW = w.sum().coerceAtLeast(1e-9)
                val lam = smooth * totalW / n * 4
                fun apply(v: DoubleArray): DoubleArray {
                    val out = DoubleArray(n)
                    for (k in points.indices) {
                        if (w[k] == 0.0) continue
                        val (ix, iw) = cells[k]!!
                        var s = 0.0
                        for (a in 0..3) s += iw[a] * v[ix[a]]
                        for (a in 0..3) out[ix[a]] += w[k] * iw[a] * s
                    }
                    // second differences along x and along t
                    for (i in 0 until nx) for (j in 0 until nt) {
                        if (i in 1 until nx - 1) {
                            val d = v[(i - 1) * nt + j] - 2 * v[i * nt + j] + v[(i + 1) * nt + j]
                            out[(i - 1) * nt + j] += lam * d; out[i * nt + j] -= 2 * lam * d; out[(i + 1) * nt + j] += lam * d
                        }
                        if (j in 1 until nt - 1) {
                            val d = v[i * nt + j - 1] - 2 * v[i * nt + j] + v[i * nt + j + 1]
                            out[i * nt + j - 1] += lam * d; out[i * nt + j] -= 2 * lam * d; out[i * nt + j + 1] += lam * d
                        }
                        if (i < nx - 1 && j < nt - 1) {
                            val d = v[i * nt + j] - v[(i + 1) * nt + j] - v[i * nt + j + 1] + v[(i + 1) * nt + j + 1]
                            out[i * nt + j] += lam * d; out[(i + 1) * nt + j] -= lam * d
                            out[i * nt + j + 1] -= lam * d; out[(i + 1) * nt + j + 1] += lam * d
                        }
                        out[i * nt + j] += 1e-6 * lam * v[i * nt + j]
                    }
                    return out
                }
                val b = DoubleArray(n)
                for (k in points.indices) {
                    if (w[k] == 0.0) continue
                    val (ix, iw) = cells[k]!!
                    for (a in 0..3) b[ix[a]] += w[k] * iw[a] * prm[k][2]
                }
                for (i in 0 until n) b[i] += 1e-6 * lam * rhoStart
                // conjugate gradients
                val x = sol.copyOf()
                val ax = apply(x)
                val rr = DoubleArray(n) { b[it] - ax[it] }
                val pp = rr.copyOf()
                var rs = rr.sumOf { it * it }
                val b2 = b.sumOf { it * it }.coerceAtLeast(1e-30)
                for (it in 0 until 2000) {
                    if (rs < 1e-20 * b2) break
                    val ap = apply(pp)
                    val alpha = rs / pp.indices.sumOf { pp[it] * ap[it] }
                    for (i in 0 until n) { x[i] += alpha * pp[i]; rr[i] -= alpha * ap[i] }
                    val rsNew = rr.sumOf { it * it }
                    val beta = rsNew / rs
                    for (i in 0 until n) pp[i] = rr[i] + beta * pp[i]
                    rs = rsNew
                }
                sol = x
                if (round == 3) break
                val s = PanelSurface(axisY, axisZ, gx0, gx1, gt0, gt1, nx, nt, sol.toList(), x0, x1, t0, t1, startAtT0)
                val res = points.indices.filter { keep[it] }.associateWith { abs(prm[it][2] - s.radius(prm[it][0], prm[it][1])) }
                if (res.isEmpty()) break
                val med = res.values.sorted()[res.size / 2]
                val lim = max(3 * 1.4826 * med, 2.0)
                for ((k, e) in res) if (e > lim && weights[k] < 5.0) keep[k] = false
            }
            return PanelSurface(axisY, axisZ, gx0, gx1, gt0, gt1, nx, nt, sol.toList(), x0, x1, t0, t1, startAtT0) to keep
        }
    }
}
