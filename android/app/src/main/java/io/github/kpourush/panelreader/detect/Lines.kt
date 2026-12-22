package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Splits regions whose panels touch or overlap, using the panels' straight border lines.
 * Line-for-line port of web/src/detect/lines.ts; keep them in step.
 */

/** A region of the label map: all pixels with this id, inside the box (inclusive bounds). */
class Region(val id: Int, var x0: Int, var y0: Int, var x1: Int, var y1: Int, val tilted: Boolean = false) {
    fun copy(id: Int = this.id, tilted: Boolean = this.tilted) = Region(id, x0, y0, x1, y1, tilted)
}

/**
 * Edge support per pixel. bit 1: on a vertical line, bit 2: on a horizontal line,
 * bit 4 / 8: flat black or white across the vertical / horizontal direction (says nothing either way).
 */
fun edgeMap(grey: Grey, p: Params): ByteArray {
    val w = grey.w; val h = grey.h
    val out = ByteArray(w * h)
    val minRun = max(8, jsRound(p.lineRunFraction * max(w, h)))
    markLines(grey, w, h, 1, w, minRun, p, out, 1, 4)
    markLines(grey, h, w, w, 1, minRun, p, out, 2, 8)
    return out
}

private fun ByteArray.mark(i: Int, bit: Int) { this[i] = (this[i].toInt() or bit).toByte() }

/** One direction. `a` runs across the line, `b` along it; sa / sb are their index steps. */
private fun markLines(g: Grey, na: Int, nb: Int, sa: Int, sb: Int, minRun: Int, p: Params, out: ByteArray, bit: Int, flatBit: Int) {
    val reach = p.lineReach; val flat = 4
    for (a in 0 until na) {
        val lo = max(0, a - 1); val hi = min(na - 1, a + 1)
        var start = -1; var last = -1; var hits = 0
        for (b in 0..nb) {
            val on = b < nb && abs(g.at(hi * sa + b * sb) - g.at(lo * sa + b * sb)) >= p.lineContrast
            if (on) {
                if (start < 0) { start = b; hits = 0 }
                last = b
                hits++
            } else if (start >= 0 && (b == nb || b - last > p.lineGap)) {
                if (last - start + 1 >= minRun && hits * 10 >= (last - start + 1) * 8) {
                    for (k in max(0, a - reach)..min(na - 1, a + reach)) for (c in start..last) out.mark(k * sa + c * sb, bit)
                }
                start = -1
            }
        }
    }
    for (b in 0 until nb) {
        for (a in 0 until na) {
            var mn = 255; var mx = 0
            for (k in max(0, a - flat)..min(na - 1, a + flat)) {
                val v = g.at(k * sa + b * sb)
                if (v < mn) mn = v
                if (v > mx) mx = v
            }
            if (mx <= 48 || mn >= 224) out.mark(a * sa + b * sb, flatBit)
        }
    }
}

private class Cut(val vertical: Boolean, val pos: Int, val score: Double)

/** Best line across the region, or null. */
private fun bestCut(labels: IntArray, edges: ByteArray, w: Int, r: Region, minSide: Int, need: Double, minSupport: Double): Cut? {
    val bw = r.x1 - r.x0 + 1; val bh = r.y1 - r.y0 + 1
    val vLen = IntArray(bw); val vSup = IntArray(bw); val vFlat = IntArray(bw)
    val hLen = IntArray(bh); val hSup = IntArray(bh); val hFlat = IntArray(bh)
    for (y in 0 until bh) {
        for (x in 0 until bw) {
            val i = (y + r.y0) * w + x + r.x0
            if (labels[i] != r.id) continue
            val e = edges[i].toInt()
            vLen[x]++; hLen[y]++
            if (e and 1 != 0) vSup[x]++ else if (e and 4 != 0) vFlat[x]++
            if (e and 2 != 0) hSup[y]++ else if (e and 8 != 0) hFlat[y]++
        }
    }
    var best: Cut? = null
    fun scan(len: IntArray, sup: IntArray, flat: IntArray, n: Int, vertical: Boolean) {
        var top = 0.0; var first = -1; var lastPos = -1
        for (k in minSide until n - minSide) {
            if (len[k] < minSide) continue
            if (sup[k] < minSupport * len[k]) continue
            val score = sup[k].toDouble() / (len[k] - flat[k])
            if (score > top + 1e-9) { top = score; first = k; lastPos = k }
            else if (abs(score - top) <= 1e-9 && lastPos == k - 1) lastPos = k
        }
        val b = best
        if (first >= 0 && top >= need && (b == null || top > b.score + 1e-9)) best = Cut(vertical, (first + lastPos) / 2, top)
    }
    scan(hLen, hSup, hFlat, bh, false)
    scan(vLen, vSup, vFlat, bw, true)
    return best
}

internal class Seg(val pos: Int, val a: Int, val b: Int)

/** Straight segments inside a region, longest first, near-duplicates removed. */
internal fun segments(labels: IntArray?, edges: ByteArray, w: Int, r: Region, vertical: Boolean, minLen: Int, maxLines: Int, p: Params): List<Seg> {
    val bit = if (vertical) 1 else 2
    val a0 = if (vertical) r.x0 else r.y0; val a1 = if (vertical) r.x1 else r.y1
    val b0 = if (vertical) r.y0 else r.x0; val b1 = if (vertical) r.y1 else r.x1
    val all = ArrayList<Seg>()
    for (a in a0..a1) {
        var start = -1; var last = -1
        for (b in b0..b1 + 1) {
            val i = if (vertical) b * w + a else a * w + b
            val on = b <= b1 && (labels == null || labels[i] == r.id) && (edges[i].toInt() and bit) != 0
            if (on) { if (start < 0) start = b; last = b }
            else if (start >= 0 && (b > b1 || b - last > minLen / 4.0)) {
                if (last - start + 1 >= minLen) all.add(Seg(a, start, last))
                start = -1
            }
        }
    }
    all.sortWith(compareBy<Seg>({ -(it.b - it.a) }, { it.pos }, { it.a }))
    val keep = ArrayList<Seg>()
    for (s in all) {
        if (keep.size >= maxLines) break
        if (keep.none { k -> abs(k.pos - s.pos) <= 2 * p.lineReach + 1 && s.a >= k.a - 6 && s.b <= k.b + 6 }) keep.add(s)
    }
    return keep.sortedWith(compareBy<Seg>({ it.pos }, { it.a }))
}

/** Best-supported rectangle inside the region with border lines (or the region's own edge) on all four sides; size breaks near-ties. */
private fun bestInset(labels: IntArray, edges: ByteArray, w: Int, r: Region, pageArea: Int, minSide: Int, need: Double, p: Params): Region? {
    val bw = r.x1 - r.x0 + 1; val bh = r.y1 - r.y0 + 1
    val vs = segments(labels, edges, w, r, true, minSide, p.maxInsetLines, p); val hs = segments(labels, edges, w, r, false, minSide, p.maxInsetLines, p)
    if (vs.isEmpty() || hs.isEmpty()) return null
    val xs = listOf(r.x0) + vs.map { it.pos } + r.x1; val ys = listOf(r.y0) + hs.map { it.pos } + r.y1
    var best: Region? = null; var bestRank = 0.0
    for (i in xs.indices) for (j in i + 1 until xs.size) {
        val rw = xs[j] - xs[i] + 1
        if (rw < minSide) continue
        for (k in ys.indices) for (l in k + 1 until ys.size) {
            val rh = ys[l] - ys[k] + 1; val area = rw * rh
            if (rh < minSide || area < p.minInsetFraction * pageArea || area > p.maxInsetShare * bw * bh) continue
            var outer = 0
            if (xs[i] <= r.x0 + 3) outer++
            if (xs[j] >= r.x1 - 3) outer++
            if (ys[k] <= r.y0 + 3) outer++
            if (ys[l] >= r.y1 - 3) outer++
            if (outer > 2) continue
            val left = sideScore(edges, w, r, true, xs[i], ys[k], ys[l]); val right = sideScore(edges, w, r, true, xs[j], ys[k], ys[l])
            if (left < need || right < need) continue
            val top = sideScore(edges, w, r, false, ys[k], xs[i], xs[j]); val bottom = sideScore(edges, w, r, false, ys[l], xs[i], xs[j])
            if (top < need || bottom < need) continue
            val rank = left + right + top + bottom + p.insetSizeWeight * area / pageArea
            if (rank <= bestRank + 1e-9) continue
            var own = 0
            for (y in ys[k]..ys[l]) for (x in xs[i]..xs[j]) if (labels[y * w + x] == r.id) own++
            if (own < 0.8 * area) continue
            bestRank = rank
            best = Region(0, xs[i], ys[k], xs[j], ys[l])
        }
    }
    return best
}

/** Share of a side that lies on a line (or on flat black/white, which counts half). The region's own edge counts fully. */
internal fun sideScore(edges: ByteArray, w: Int, r: Region, vertical: Boolean, pos: Int, a: Int, b: Int): Double {
    if (if (vertical) pos <= r.x0 + 3 || pos >= r.x1 - 3 else pos <= r.y0 + 3 || pos >= r.y1 - 3) return 1.0
    var sup = 0
    for (k in a..b) {
        val e = edges[if (vertical) k * w + pos else pos * w + k].toInt()
        if (e and (if (vertical) 1 else 2) != 0) sup += 2 else if (e and (if (vertical) 4 else 8) != 0) sup += 1
    }
    return sup.toDouble() / (2 * (b - a + 1))
}

/** Tight bounds of the region's pixels; false if there are none. */
private fun tighten(labels: IntArray, w: Int, r: Region): Boolean {
    var x0 = r.x1 + 1; var y0 = r.y1 + 1; var x1 = r.x0 - 1; var y1 = r.y0 - 1
    for (y in r.y0..r.y1) for (x in r.x0..r.x1) {
        if (labels[y * w + x] != r.id) continue
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
    }
    r.x0 = x0; r.y0 = y0; r.x1 = x1; r.y1 = y1
    return x1 >= x0
}

/** Split one region. Pixels get new ids in `labels`; returns the parts. */
fun splitByLines(labels: IntArray, edges: ByteArray, gr: Gradient, w: Int, h: Int, start: Region, nextId: () -> Int, p: Params): List<Region> {
    val long = max(w, h)
    val minSide = jsRound(p.minCutSide * long); val minInset = jsRound(p.minInsetSide * long)
    val minRun = max(8, jsRound(p.lineRunFraction * long))
    val done = ArrayList<Region>()
    val work = arrayListOf(start)
    var steps = 0
    while (work.isNotEmpty()) {
        val r = work.removeAt(work.size - 1)
        if (!tighten(labels, w, r)) continue
        if (steps++ >= p.maxLineSplits) { done.add(r); continue }
        // A small region is probably one panel already: ask for a cleaner line there.
        val share = ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)).toDouble() / (w * h)
        val page = share >= p.splashFraction
        val need = if (page) p.cutScorePage else if (share >= p.largeRegion) p.cutScore else p.cutScoreSmall
        val cut = bestCut(labels, edges, w, r, minSide, need, if (page) p.cutMinSupportPage else p.cutMinSupport)
        if (cut != null) {
            val id = nextId()
            for (y in r.y0..r.y1) for (x in r.x0..r.x1) {
                val i = y * w + x
                if (labels[i] == r.id && (if (cut.vertical) x - r.x0 else y - r.y0) >= cut.pos) labels[i] = id
            }
            work.add(r.copy()); work.add(r.copy(id))
            continue
        }
        val ins = if (share >= p.minInsetRegion) bestInset(labels, edges, w, r, w * h, minInset, if (page) p.insetScorePage else p.insetScore, p) else null
        if (ins != null) {
            val id = nextId()
            for (y in ins.y0..ins.y1) for (x in ins.x0..ins.x1) if (labels[y * w + x] == r.id) labels[y * w + x] = id
            work.add(r.copy()); work.add(ins.copy(id))
            continue
        }
        val tilt = if (share >= p.minTiltRegion) bestTilt(
            labels, edges, gr, r, minSide, minRun, if (page) p.tiltScorePage else if (share >= p.largeRegion) p.tiltScore else p.tiltScoreSmall,
            if (page) p.tiltMinSupportPage else p.tiltMinSupport, max(p.minTiltPart, (if (page) 0.0 else p.minTiltShare) * share) * w * h, p,
        ) else null
        if (tilt != null) {
            val id = nextId()
            for (y in r.y0..r.y1) for (x in r.x0..r.x1) if (labels[y * w + x] == r.id && tilt.beyond(x, y)) labels[y * w + x] = id
            work.add(r.copy(tilted = true)); work.add(r.copy(id, true))
            continue
        }
        done.add(r)
    }
    return done
}
