package panelinspect.vision

import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** A point or direction in 3D (millimetres once a scan is scaled). */
@Serializable
data class V3(val x: Double, val y: Double, val z: Double) {
    operator fun plus(o: V3) = V3(x + o.x, y + o.y, z + o.z)
    operator fun minus(o: V3) = V3(x - o.x, y - o.y, z - o.z)
    operator fun times(s: Double) = V3(x * s, y * s, z * s)
    fun dot(o: V3) = x * o.x + y * o.y + z * o.z
    fun cross(o: V3) = V3(y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x)
    fun norm() = sqrt(dot(this))
    fun unit() = this * (1.0 / norm())
    fun dist(o: V3) = (this - o).norm()

    companion object {
        val ZERO = V3(0.0, 0.0, 0.0)
        fun mean(ps: Collection<V3>) = ps.fold(ZERO) { a, b -> a + b } * (1.0 / ps.size)
    }
}

/**
 * A camera pose: a point X in the scan frame is at R·X + t in the camera frame (x right, y down, z forward).
 * [r] is the rotation, row by row.
 */
@Serializable
data class Pose(val r: List<Double>, val t: V3) {
    val rot get() = r.toDoubleArray()
    fun toCam(p: V3) = M3.mul(rot, p) + t
    /** The camera's centre in the scan frame. */
    val centre get() = M3.mulT(rot, t) * -1.0
    /** The direction of a pixel's ray in the scan frame. */
    fun ray(px: P, f: Double, cx: Double, cy: Double) = M3.mulT(rot, V3((px.x - cx) / f, (px.y - cy) / f, 1.0)).unit()
    fun project(p: V3, f: Double, cx: Double, cy: Double): P? {
        val c = toCam(p)
        if (c.z <= 1e-9) return null
        return P(f * c.x / c.z + cx, f * c.y / c.z + cy)
    }

    companion object {
        fun of(r: DoubleArray, t: V3) = Pose(r.toList(), t)
    }
}

/** 3 × 3 matrices stored row by row in a DoubleArray(9). */
object M3 {
    fun eye() = doubleArrayOf(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0)
    fun mul(a: DoubleArray, v: V3) = V3(
        a[0] * v.x + a[1] * v.y + a[2] * v.z,
        a[3] * v.x + a[4] * v.y + a[5] * v.z,
        a[6] * v.x + a[7] * v.y + a[8] * v.z,
    )
    fun mulT(a: DoubleArray, v: V3) = V3(
        a[0] * v.x + a[3] * v.y + a[6] * v.z,
        a[1] * v.x + a[4] * v.y + a[7] * v.z,
        a[2] * v.x + a[5] * v.y + a[8] * v.z,
    )
    fun mm(a: DoubleArray, b: DoubleArray) = DoubleArray(9) { i ->
        val r = i / 3; val c = i % 3
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
    }
    fun t(a: DoubleArray) = DoubleArray(9) { i -> a[(i % 3) * 3 + i / 3] }
    fun rows(x: V3, y: V3, z: V3) = doubleArrayOf(x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z)

    /** Rotation of angle |w| about the axis w (Rodrigues). */
    fun exp(w: V3): DoubleArray {
        val th = w.norm()
        if (th < 1e-12) return doubleArrayOf(1.0, -w.z, w.y, w.z, 1.0, -w.x, -w.y, w.x, 1.0)
        val k = w * (1 / th)
        val c = cos(th); val s = sin(th); val v = 1 - c
        return doubleArrayOf(
            c + k.x * k.x * v, k.x * k.y * v - k.z * s, k.x * k.z * v + k.y * s,
            k.y * k.x * v + k.z * s, c + k.y * k.y * v, k.y * k.z * v - k.x * s,
            k.z * k.x * v - k.y * s, k.z * k.y * v + k.x * s, c + k.z * k.z * v,
        )
    }

    fun inv(m: DoubleArray): DoubleArray? {
        val det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
        if (abs(det) < 1e-300) return null
        val d = 1 / det
        return doubleArrayOf(
            (m[4] * m[8] - m[5] * m[7]) * d, (m[2] * m[7] - m[1] * m[8]) * d, (m[1] * m[5] - m[2] * m[4]) * d,
            (m[5] * m[6] - m[3] * m[8]) * d, (m[0] * m[8] - m[2] * m[6]) * d, (m[2] * m[3] - m[0] * m[5]) * d,
            (m[3] * m[7] - m[4] * m[6]) * d, (m[1] * m[6] - m[0] * m[7]) * d, (m[0] * m[4] - m[1] * m[3]) * d,
        )
    }

    /** Eigenvalues (ascending) and unit eigenvectors of a symmetric matrix (Jacobi). */
    fun symEig(s: DoubleArray): Pair<DoubleArray, List<V3>> {
        val a = s.copyOf()
        val v = eye()
        repeat(50) {
            var p = 0; var q = 1
            var big = abs(a[1])
            if (abs(a[2]) > big) { big = abs(a[2]); p = 0; q = 2 }
            if (abs(a[5]) > big) { big = abs(a[5]); p = 1; q = 2 }
            if (big < 1e-15) return@repeat
            val app = a[p * 3 + p]; val aqq = a[q * 3 + q]; val apq = a[p * 3 + q]
            val th = 0.5 * Math.atan2(2 * apq, aqq - app)
            val c = cos(th); val sn = sin(th)
            val j = eye()
            j[p * 3 + p] = c; j[q * 3 + q] = c; j[p * 3 + q] = sn; j[q * 3 + p] = -sn
            val na = mm(t(j), mm(a, j))
            System.arraycopy(na, 0, a, 0, 9)
            val nv = mm(v, j)
            System.arraycopy(nv, 0, v, 0, 9)
        }
        val idx = (0..2).sortedBy { a[it * 3 + it] }
        return DoubleArray(3) { a[idx[it] * 3 + idx[it]] } to idx.map { V3(v[it], v[3 + it], v[6 + it]).unit() }
    }
}

/** Small dense linear algebra. */
object Lin {
    /** Solves a·x = b by Gaussian elimination with partial pivoting; null when singular. a and b are overwritten. */
    fun solve(a: Array<DoubleArray>, b: DoubleArray): DoubleArray? {
        val n = b.size
        for (c in 0 until n) {
            var piv = c
            for (r in c + 1 until n) if (abs(a[r][c]) > abs(a[piv][c])) piv = r
            if (abs(a[piv][c]) < 1e-14) return null
            if (piv != c) { val t = a[c]; a[c] = a[piv]; a[piv] = t; val tb = b[c]; b[c] = b[piv]; b[piv] = tb }
            val inv = 1 / a[c][c]
            for (r in c + 1 until n) {
                val f = a[r][c] * inv
                if (f == 0.0) continue
                val ar = a[r]; val ac = a[c]
                for (k in c until n) ar[k] -= f * ac[k]
                b[r] -= f * b[c]
            }
        }
        val x = DoubleArray(n)
        for (r in n - 1 downTo 0) {
            var s = b[r]
            for (k in r + 1 until n) s -= a[r][k] * x[k]
            x[r] = s / a[r][r]
        }
        return x
    }

    /** Linear triangulation from normalised image points (x, y) and poses; null when ill-posed. */
    fun triangulate(views: List<Pair<Pose, P>>): V3? {
        val ata = Array(3) { DoubleArray(3) }
        val atb = DoubleArray(3)
        for ((pose, n) in views) {
            val r = pose.rot; val t = pose.t
            val rowsA = arrayOf(
                doubleArrayOf(n.x * r[6] - r[0], n.x * r[7] - r[1], n.x * r[8] - r[2]) to -(n.x * t.z - t.x),
                doubleArrayOf(n.y * r[6] - r[3], n.y * r[7] - r[4], n.y * r[8] - r[5]) to -(n.y * t.z - t.y),
            )
            for ((row, rhs) in rowsA) {
                for (i in 0..2) { for (j in 0..2) ata[i][j] += row[i] * row[j]; atb[i] += row[i] * rhs }
            }
        }
        val x = solve(ata, atb) ?: return null
        return V3(x[0], x[1], x[2])
    }
}
