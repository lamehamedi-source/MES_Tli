package panelinspect.vision

import kotlin.math.abs
import kotlin.math.sqrt

/** A 3×3 plane-to-plane mapping (row-major), fitted by least squares from point pairs. */
class Homography(val m: DoubleArray) {
    fun map(p: P): P {
        val w = m[6] * p.x + m[7] * p.y + m[8]
        return P((m[0] * p.x + m[1] * p.y + m[2]) / w, (m[3] * p.x + m[4] * p.y + m[5]) / w)
    }

    fun inverse(): Homography {
        val a = m
        val c00 = a[4] * a[8] - a[5] * a[7]
        val c01 = a[5] * a[6] - a[3] * a[8]
        val c02 = a[3] * a[7] - a[4] * a[6]
        val det = a[0] * c00 + a[1] * c01 + a[2] * c02
        require(abs(det) > 1e-15) { "singular homography" }
        val inv = doubleArrayOf(
            c00, a[2] * a[7] - a[1] * a[8], a[1] * a[5] - a[2] * a[4],
            c01, a[0] * a[8] - a[2] * a[6], a[2] * a[3] - a[0] * a[5],
            c02, a[1] * a[6] - a[0] * a[7], a[0] * a[4] - a[1] * a[3],
        )
        return Homography(DoubleArray(9) { inv[it] / det })
    }

    companion object {
        /** Least-squares fit of src → dst (4 or more pairs), with point normalisation for stability. */
        fun fit(src: List<P>, dst: List<P>): Homography {
            require(src.size == dst.size && src.size >= 4)
            val (ns, ts) = normalise(src)
            val (nd, td) = normalise(dst)
            // unknowns h0..h7 with h8 = 1; two equations per pair; normal equations
            val ata = Array(8) { DoubleArray(8) }
            val atb = DoubleArray(8)
            for (i in ns.indices) {
                val (x, y) = ns[i]
                val (u, v) = nd[i]
                val r1 = doubleArrayOf(x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y)
                val r2 = doubleArrayOf(0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y)
                for ((r, b) in listOf(r1 to u, r2 to v)) {
                    for (j in 0 until 8) {
                        atb[j] += r[j] * b
                        for (k in 0 until 8) ata[j][k] += r[j] * r[k]
                    }
                }
            }
            val h = solve(ata, atb)
            val hn = Homography(doubleArrayOf(h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0))
            // denormalise: H = Td^-1 · Hn · Ts
            return Homography(mul(mul(td.inverse().m, hn.m), ts.m)).scaled()
        }

        private fun normalise(pts: List<P>): Pair<List<P>, Homography> {
            val cx = pts.sumOf { it.x } / pts.size
            val cy = pts.sumOf { it.y } / pts.size
            val d = pts.sumOf { Math.hypot(it.x - cx, it.y - cy) } / pts.size
            val s = if (d > 1e-12) sqrt(2.0) / d else 1.0
            val t = Homography(doubleArrayOf(s, 0.0, -s * cx, 0.0, s, -s * cy, 0.0, 0.0, 1.0))
            return pts.map { t.map(it) } to t
        }

        private fun mul(a: DoubleArray, b: DoubleArray) = DoubleArray(9) { i ->
            val r = i / 3
            val c = i % 3
            a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
        }

        private fun Homography.scaled() = Homography(DoubleArray(9) { m[it] / m[8] })

        private fun solve(a: Array<DoubleArray>, b: DoubleArray): DoubleArray {
            val n = b.size
            val m = Array(n) { i -> a[i].copyOf() + b[i] }
            for (col in 0 until n) {
                var piv = col
                for (r in col + 1 until n) if (abs(m[r][col]) > abs(m[piv][col])) piv = r
                val t = m[col]; m[col] = m[piv]; m[piv] = t
                require(abs(m[col][col]) > 1e-12) { "degenerate points" }
                for (r in 0 until n) {
                    if (r == col) continue
                    val f = m[r][col] / m[col][col]
                    for (c in col..n) m[r][c] -= f * m[col][c]
                }
            }
            return DoubleArray(n) { m[it][n] / m[it][it] }
        }
    }
}
