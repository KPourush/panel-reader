package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Finds the best straight line at any angle across a region, for panels with slanted or partly covered
 * borders and no gutter. Line-for-line port of web/src/detect/tilt.ts, which explains the steps.
 */
internal class TiltCut(val steep: Boolean, val slope: Double, val c: Int, val mid: Int, val score: Double) {
    /** Which side of the line a pixel is on. */
    fun beyond(x: Int, y: Int): Boolean = if (steep) x >= c + slope * (y - mid) else y >= c + slope * (x - mid)
}

/** The grey page and its brightness gradient (Sobel, 4x the central difference). */
class Gradient(val grey: Grey, val gx: ShortArray, val gy: ShortArray)

fun gradient(grey: Grey): Gradient {
    val w = grey.w; val h = grey.h
    val gx = ShortArray(w * h); val gy = ShortArray(w * h)
    for (y in 1 until h - 1) for (x in 1 until w - 1) {
        val i = y * w + x
        val a = grey.at(i - w - 1); val b = grey.at(i - w); val c = grey.at(i - w + 1); val d = grey.at(i - 1)
        val e = grey.at(i + 1); val f = grey.at(i + w - 1); val k = grey.at(i + w); val l = grey.at(i + w + 1)
        gx[i] = (c + 2 * e + l - a - 2 * d - f).toShort()
        gy[i] = (f + 2 * k + l - a - 2 * b - c).toShort()
    }
    return Gradient(grey, gx, gy)
}

private const val STEPS = 100 // slopes -1.00 .. 1.00
private const val SPREAD = 12 // an edge pixel votes for slopes within +-0.12 of its own
private const val NEAR = 0.2 // direction tolerance when checking a line

private class Vote(val s: Int, val c: Int, val n: Int)

internal fun bestTilt(labels: IntArray, edges: ByteArray, gr: Gradient, r: Region, minSide: Int, minRun: Int, need: Double, minSupport: Double, minPart: Double, p: Params): TiltCut? {
    val w = gr.grey.w
    var best: TiltCut? = null
    for (steep in listOf(false, true)) {
        // u runs along the line, v across it.
        val u0 = if (steep) r.y0 else r.x0; val u1 = if (steep) r.y1 else r.x1
        val v0 = if (steep) r.x0 else r.y0; val v1 = if (steep) r.x1 else r.y1
        val su = if (steep) w else 1; val sv = if (steep) 1 else w
        val along = if (steep) gr.gy else gr.gx; val across = if (steep) gr.gx else gr.gy
        val mid = (u0 + u1) shr 1; val nv = v1 - v0 + 1; val least4 = 4 * p.tiltContrast
        // floor((s * (u - mid)) / 100 + 0.5) in whole numbers
        fun shift(s: Int, u: Int) = Math.floorDiv(s * (u - mid) + 50, 100)
        val votes = IntArray((2 * STEPS + 1) * nv)
        for (v in v0..v1) for (u in u0..u1) {
            val i = u * su + v * sv
            if (labels[i] != r.id) continue
            val ga = along[i].toInt(); val gc = across[i].toInt()
            if (abs(gc) < least4 || abs(ga) > abs(gc) * 1.2) continue
            val k = floor(-100.0 * ga / gc + 0.5).toInt()
            for (s in max(-STEPS, k - SPREAD)..min(STEPS, k + SPREAD)) {
                val c = v - v0 - shift(s, u)
                if (c in 0 until nv) votes[(s + STEPS) * nv + c]++
            }
        }
        /** Share of the line that lies on edges running its way, in long pieces; 0 if it can't be a border. */
        fun check(slope: Double, c: Int): Double {
            var len = 0; var sup = 0; var flat = 0; var start = -1; var last = -1; var hits = 0; var runFlat = 0
            fun close() {
                if (start >= 0 && last - start + 1 >= minRun && hits * 10 >= (last - start + 1) * 8) sup += last - start + 1 else flat += runFlat
                start = -1; runFlat = 0
            }
            for (u in u0..u1) {
                val v = floor(c + slope * (u - mid) + 0.5).toInt()
                if (v <= v0 || v >= v1 || labels[u * su + v * sv] != r.id) continue
                len++
                var on = false
                var d = -1
                while (d <= 1 && !on) {
                    val i = u * su + (v + d) * sv; val gc = across[i].toInt()
                    if (abs(gc) >= least4 && abs(-along[i] - slope * gc) <= NEAR * abs(gc)) on = true
                    d++
                }
                if (on) {
                    if (start >= 0 && u - last > p.lineGap + 1) close()
                    if (start < 0) { start = u; hits = 0 }
                    last = u; hits++
                } else if ((edges[u * su + v * sv].toInt() and 12) == 12) { if (start >= 0) runFlat++ else flat++ }
            }
            close()
            if (len < 2 * minSide || sup < minSupport * len) return 0.0
            return min(1.0, sup.toDouble() / (len - flat))
        }
        /** Is the line drawn like a border: white or black nearly all along? Stricter when it only cuts off a corner. */
        fun border(t: TiltCut): Boolean {
            var n = 0; var white = 0; var black = 0; var first = -1; var last = -1
            for (u in u0..u1) {
                val v = floor(t.c + t.slope * (u - mid) + 0.5).toInt()
                if (v <= v0 + 4 || v >= v1 - 4 || labels[u * su + v * sv] != r.id) continue
                n++
                if (first < 0) first = u
                last = u
                var mx = 0; var mn = 255
                for (d in -4..4) {
                    val q = gr.grey.at(u * su + (v + d) * sv)
                    if (q > mx) mx = q
                    if (q < mn) mn = q
                }
                if (mx >= 200) white++
                if (mn <= 40) black++
            }
            val corner = last - first + 1 < 0.9 * (u1 - u0 + 1)
            return (white >= p.tiltWhite * n && t.score >= (if (corner) p.tiltCornerWhite else 0.0)) || (black >= p.tiltBlack * n && t.score >= (if (corner) p.tiltCornerBlack else 0.0))
        }
        // The most-voted lines, one per neighbourhood.
        val top = ArrayList<Vote>()
        val least = minSupport * minSide
        for (s in -STEPS..STEPS) for (c in 0 until nv) {
            val n = votes[(s + STEPS) * nv + c]
            if (n < least || (top.size >= p.tiltTries && n <= top[top.size - 1].n)) continue
            val near = top.indexOfFirst { abs(it.s - s) <= 6 && abs(it.c - c) <= 12 }
            if (near >= 0) { if (n <= top[near].n) continue; top.removeAt(near) }
            var at = top.size
            while (at > 0 && top[at - 1].n < n) at--
            top.add(at, Vote(s, c, n))
            if (top.size > p.tiltTries) top.removeAt(top.size - 1)
        }
        for (t in top) {
            var score = 0.0; var slope = 0.0; var c = 0
            for (ds in -5..5) for (dc in -3..3) {
                val sl = (t.s * 5 + ds) / 500.0; val cc = v0 + t.c + dc
                val q = check(sl, cc)
                if (q > score + 1e-9) { score = q; slope = sl; c = cc }
            }
            val b = best
            if (score < need || (b != null && score <= b.score + 1e-9)) continue
            val cut = TiltCut(steep, slope, c, mid, score)
            if (border(cut) && partsOk(labels, w, r, cut, minSide, minPart)) best = cut
        }
    }
    return best
}

/** Both sides must be big enough to be panels. */
private fun partsOk(labels: IntArray, w: Int, r: Region, t: TiltCut, minSide: Int, minArea: Double): Boolean {
    val n = intArrayOf(0, 0); val x0 = intArrayOf(r.x1, r.x1); val x1 = intArrayOf(r.x0, r.x0); val y0 = intArrayOf(r.y1, r.y1); val y1 = intArrayOf(r.y0, r.y0)
    for (y in r.y0..r.y1) for (x in r.x0..r.x1) {
        if (labels[y * w + x] != r.id) continue
        val k = if (t.beyond(x, y)) 1 else 0
        n[k]++
        if (x < x0[k]) x0[k] = x
        if (x > x1[k]) x1[k] = x
        if (y < y0[k]) y0[k] = y
        if (y > y1[k]) y1[k] = y
    }
    return (0..1).all { n[it] >= minArea && x1[it] - x0[it] >= minSide && y1[it] - y0[it] >= minSide }
}
