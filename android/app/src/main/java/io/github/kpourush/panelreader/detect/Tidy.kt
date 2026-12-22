package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Clears up stops that show nothing new: quiet ends cut off a panel, empty paper, false insets, doubles and halves.
 * Port of web/src/detect/tidy.ts, which explains the rules; keep them in step.
 */

private const val QUIET = 0.06
private const val DOTS = 0.6
private const val PLAIN = 0.97
private const val INSIDE = 0.8
private const val REPEATS = 0.3
private const val REPEATS_TILTED = 0.5
private const val DOUBLE = 0.7
private const val FRAMED = 0.8
private const val DIVIDED = 0.6
private const val HINTED = 0.45
private const val FREE = 0.25
private const val SCRAP = 0.06
private const val SLIVER = 0.09
private const val WHOLE = 0.8
private const val CELLS = 40

private fun size(b: Box) = max(0.0, b.x1 - b.x0) * max(0.0, b.y1 - b.y0)
private fun shared(a: Box, b: Box) = size(Box(max(a.x0, b.x0), max(a.y0, b.y0), min(a.x1, b.x1), min(a.y1, b.y1)))
private fun around(a: Box, b: Box) = Box(min(a.x0, b.x0), min(a.y0, b.y0), max(a.x1, b.x1), max(a.y1, b.y1))
private fun toQuad(b: Box) = rectQuad(b.x0, b.y0, b.x1, b.y1)
private fun <T> List<T>.without(i: Int) = filterIndexed { k, _ -> k != i }

private class Look(val detail: Double, val tone: Int, val plain: Double) {
    val blank get() = plain >= PLAIN && (tone <= 40 || tone >= 215)
}

private fun mode(hist: IntArray): Int { var m = 0; for (v in 1..255) if (hist[v] > hist[m]) m = v; return m }

/** How much is drawn inside a box, its most common tone and the share of it that has that tone. */
private fun look(page: Grey, b: Box): Look {
    val w = page.w; val h = page.h; val m = 6
    val hist = IntArray(256)
    var n = 0; var drawn = 0
    for (y in jsRound(b.y0 * h) + m until jsRound(b.y1 * h) - m) for (x in jsRound(b.x0 * w) + m until jsRound(b.x1 * w) - m) {
        val i = y * w + x
        n++
        hist[page.at(i)]++
        if (abs(page.at(i + 1) - page.at(i - 1)) + abs(page.at(i + w) - page.at(i - w)) > 40) drawn++
    }
    if (n == 0) return Look(0.0, 255, 1.0)
    val tone = mode(hist)
    val c = (max(0, tone - 12)..min(255, tone + 12)).sumOf { hist[it] }
    return Look(drawn.toDouble() / n, tone, c.toDouble() / n)
}

/** Is there a gutter or a border line along this upright cut that stands out from the quiet side? A balloon may cover some of it. */
private fun divided(page: Grey, x: Double, y0: Double, y1: Double, tone: Int): Boolean {
    val w = page.w; val h = page.h
    val a = jsRound(y0 * h) + 4; val b = jsRound(y1 * h) - 4; val mid = jsRound(x * w); val reach = jsRound(0.012 * w)
    return (max(0, mid - reach)..min(w - 1, mid + reach)).any { k ->
        val hist = IntArray(256)
        var thin = 0
        for (y in a until b) {
            val i = y * w + k; val v = page.at(i)
            hist[v]++
            // Clearly darker, or clearly brighter, than both sides.
            if (k < 4 || k >= w - 4) continue
            val l = v - page.at(i - 4); val r = v - page.at(i + 4)
            if (min(l, r) > 40 || max(l, r) < -40) thin++
        }
        if (thin >= 0.8 * max(1, b - a)) return@any true
        val line = mode(hist)
        val c = (max(0, line - 16)..min(255, line + 16)).sumOf { hist[it] }
        line !in 41..214 && c.toDouble() / max(1, b - a) >= 0.8 && abs(line - tone) > 24
    }
}

fun joinQuiet(page: Grey, quads: List<Quad>, text: List<TextBlock>): List<Quad> {
    val out = ArrayList(quads)
    fun near(a: Double, b: Double, d: Double) = abs(a - b) <= d
    var i = 0
    while (i < out.size && out.size > 1) {
        if (!isRect(out[i]) || assignText(out, text)[i].isNotEmpty()) { i++; continue }
        val a = quadBounds(out[i]); val l = look(page, a)
        if (l.detail > QUIET) { i++; continue }
        if (l.blank) { out.removeAt(i); i = 0; continue }
        val best = out.indices.indexOfFirst { j ->
            if (j == i || !isRect(out[j])) return@indexOfFirst false
            val b = quadBounds(out[j])
            near(a.y0, b.y0, 0.02) && near(a.y1, b.y1, 0.02) && (near(a.x1, b.x0, 0.004) || near(b.x1, a.x0, 0.004)) && !divided(page, max(a.x0, b.x0), a.y0, a.y1, l.tone)
        }
        if (best < 0) { i++; continue }
        out[best] = toQuad(around(a, quadBounds(out[best])))
        out.removeAt(i)
        i = 0
    }
    return out
}

/** Share of each side of a box that is border, weakest first. The page edge counts as border. */
private fun borders(page: Grey, b: Box): List<Double> {
    val w = page.w; val h = page.h
    val x0 = jsRound(b.x0 * w); val x1 = min(w - 1, jsRound(b.x1 * w)); val y0 = jsRound(b.y0 * h); val y1 = min(h - 1, jsRound(b.y1 * h))
    fun side(vertical: Boolean, pos: Int, from: Int, to: Int): Double {
        val step = if (vertical) 1 else w
        if (pos < 5 || pos > (if (vertical) w else h) - 6) return 1.0
        return (pos - 4..pos + 4).maxOf { k ->
            val n = (from..to).count { t -> val i = if (vertical) t * w + k else k * w + t; abs(page.at(i + step) - page.at(i - step)) >= 24 }
            n.toDouble() / (to - from + 1)
        }
    }
    return listOf(side(true, x0, y0, y1), side(true, x1, y0, y1), side(false, y0, x0, x1), side(false, y1, x0, x1)).sorted()
}

/** What is left of panel i outside its insets and with its own lettering; null if that is next to nothing. */
private fun freePart(quads: List<Quad>, i: Int, own: List<TextBlock>): Quad? {
    val b = quadBounds(quads[i]); val area = signedArea(quads[i]); val n = CELLS
    val over = quads.filterIndexed { j, q -> j != i && signedArea(q) < area && shared(b, quadBounds(q)) > 0 }
    if (over.isEmpty()) return quads[i]
    fun px(k: Double) = b.x0 + ((b.x1 - b.x0) * k) / n
    fun py(k: Double) = b.y0 + ((b.y1 - b.y0) * k) / n
    val free = IntArray(n * n) { c -> if (over.any { insideQuad(it, px(c % n + 0.5), py(c / n + 0.5)) }) 0 else 1 }
    if (own.isEmpty() && free.sum() < FREE * n * n) return null
    var x0 = 0; var y0 = 0; var x1 = n; var y1 = n
    fun row(y: Int) = (x0 until x1).sumOf { free[y * n + it] } < FREE * (x1 - x0)
    fun col(x: Int) = (y0 until y1).sumOf { free[it * n + x] } < FREE * (y1 - y0)
    var again = true
    while (again) {
        again = false
        if (y1 - y0 > 1 && row(y0)) { y0++; again = true }
        if (y1 - y0 > 1 && row(y1 - 1)) { y1--; again = true }
        if (x1 - x0 > 1 && col(x0)) { x0++; again = true }
        if (x1 - x0 > 1 && col(x1 - 1)) { x1--; again = true }
    }
    var r = Box(px(x0.toDouble()), py(y0.toDouble()), px(x1.toDouble()), py(y1.toDouble()))
    for (t in own) r = around(r, Box(t.x0, t.y0, t.x1, t.y1))
    r = Box(max(b.x0, r.x0), max(b.y0, r.y0), min(b.x1, r.x1), min(b.y1, r.y1))
    if (size(r) >= 0.9 * size(b)) return quads[i]
    return if (own.isEmpty() && min(r.x1 - r.x0, r.y1 - r.y0) < SLIVER) null else toQuad(r)
}

/** One change for the better, or null. */
private fun step(page: Grey, quads: List<Quad>, text: List<TextBlock>): List<Quad>? {
    if (quads.size < 2) return null
    val own = assignText(quads, text); val boxes = quads.map { quadBounds(it) }
    for (i in quads.indices) {
        val a = boxes[i]; val silent = own[i].isEmpty(); val straight = isRect(quads[i])
        if (silent && straight) {
            val l = look(page, a)
            if (l.blank || (l.detail <= QUIET && size(a) < SCRAP && borders(page, a)[1] < HINTED)) return quads.without(i)
        }
        var p = -1; var over = 0.0
        boxes.forEachIndexed { j, b ->
            if (j == i || size(b) < size(a) || (size(b) == size(a) && j > i)) return@forEachIndexed
            val o = shared(a, b) / size(a)
            if (o > over) { over = o; p = j }
        }
        if (over < REPEATS) continue
        val b = boxes[p]
        val (weakest, second) = if (straight) borders(page, a) else listOf(0.0, 1.0)
        val level = straight && isRect(quads[p])
        if (over >= INSIDE && level) {
            if (size(a) >= DOUBLE * size(b)) return quads.without(if (own[p].isEmpty() && weakest >= FRAMED) p else i)
            val sides = listOf(a.x0 - b.x0, a.y0 - b.y0, b.x1 - a.x1, b.y1 - a.y1).count { it <= 0.02 }
            if (weakest < (if (silent) FRAMED else if (sides >= 3) DIVIDED else 0.0) || second < HINTED || (silent && look(page, a).detail > DOTS)) return quads.without(i)
        } else if (silent && weakest < FRAMED && (level || over >= REPEATS_TILTED)) {
            val u = around(a, b)
            val swallows = boxes.withIndex().any { (k, c) -> k != i && k != p && shared(c, u) - max(shared(c, a), shared(c, b)) > 0.3 * size(c) }
            if (!swallows && (size(u) < WHOLE || size(u) < 1.15 * size(b))) return quads.mapIndexed { k, q -> if (k == p) toQuad(u) else q }.without(i)
        }
    }
    return null
}

fun dropRepeats(page: Grey, quads: List<Quad>, text: List<TextBlock>): List<Quad> {
    fun settle(start: List<Quad>): List<Quad> { var qs = start; while (true) qs = step(page, qs, text) ?: return qs }
    var out = settle(quads)
    var i = 0
    while (i < out.size) {
        if (!isRect(out[i])) { i++; continue }
        val part = freePart(out, i, assignText(out, text)[i])
        if (part == null) out = out.without(i) else { out = out.mapIndexed { k, q -> if (k == i) part else q }; i++ }
    }
    return settle(out)
}
