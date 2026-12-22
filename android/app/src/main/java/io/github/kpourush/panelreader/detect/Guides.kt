package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Editor help: border lines to snap to, and panels to suggest. Android only; pure, normalised coordinates. */

/** A straight border line at `pos`, running from `a` to `b` along the other axis. */
data class Guide(val pos: Double, val a: Double, val b: Double)

class Guides(val xs: List<Guide>, val ys: List<Guide>, val suggestions: List<Quad>) {
    companion object { val NONE = Guides(emptyList(), emptyList(), emptyList()) }
}

private const val MAX_LINES = 60
private const val MAX_SUGGESTIONS = 8

fun findGuides(img: RgbaImage, p: Params = Params()): Guides {
    val grey = toGrey(img, p.targetLongSide)
    val w = grey.w; val h = grey.h
    val edges = edgeMap(grey, p)
    val page = Region(1, 0, 0, w - 1, h - 1)
    val minLen = jsRound(0.08 * max(w, h))
    fun lines(vertical: Boolean): List<Guide> {
        val bit = if (vertical) 1 else 2
        val across = if (vertical) w else h; val along = (if (vertical) h else w).toDouble()
        return segments(null, edges, w, page, vertical, minLen, MAX_LINES, p).map { s ->
            // The map marks a few pixels around each line: take the middle of that band.
            fun solid(pos: Int): Boolean {
                if (pos !in 0 until across) return false
                val n = (s.a..s.b).count { (edges[if (vertical) it * w + pos else pos * w + it].toInt() and bit) != 0 }
                return n >= 0.8 * (s.b - s.a + 1)
            }
            var lo = s.pos; var hi = s.pos
            while (s.pos - lo < 8 && solid(lo - 1)) lo--
            while (hi - s.pos < 8 && solid(hi + 1)) hi++
            Guide((lo + hi + 1) / 2.0 / across, s.a / along, (s.b + 1) / along)
        }
    }
    return Guides(lines(true), lines(false), suggest(img, p))
}

/** Panels the normal detection was not sure enough about. */
private fun suggest(img: RgbaImage, p: Params): List<Quad> {
    val normal = detectRegions(img, p).quads
    val loose = detectRegions(img, p.copy(cutScorePage = 0.5, cutScore = 0.55, cutScoreSmall = 0.7, cutMinSupport = 0.4, cutMinSupportPage = 0.4, insetScore = 0.7, insetScorePage = 0.7, minInsetRegion = 0.1, tiltScore = 0.5, tiltScoreSmall = 0.7, tiltMinSupport = 0.4, minTiltRegion = 0.1)).quads
    val out = ArrayList<Quad>()
    for (q in loose + normal) if (out.none { same(it, q) }) out.add(q)
    return out
}

private fun area(b: Box) = max(0.0, b.x1 - b.x0) * max(0.0, b.y1 - b.y0)

/** Nearly the same panel. */
fun same(p: Quad, q: Quad): Boolean {
    val a = quadBounds(p); val b = quadBounds(q)
    val i = area(Box(max(a.x0, b.x0), max(a.y0, b.y0), min(a.x1, b.x1), min(a.y1, b.y1)))
    return i > 0.6 * (area(a) + area(b) - i)
}

/** Suggestions worth showing next to these panels: not there yet, and not just several of them together. */
fun openSuggestions(all: List<Quad>, quads: List<Quad>): List<Quad> =
    all.filter { s -> area(quadBounds(s)) < 0.9 && quads.none { same(it, s) } && covered(s, quads.filter { area(quadBounds(it)) < area(quadBounds(s)) }) < 0.8 }.take(MAX_SUGGESTIONS)

/** Share of q that lies inside at least one of the others. */
fun covered(q: Quad, others: List<Quad>): Double {
    val b = quadBounds(q); val n = 40
    var own = 0; var hit = 0
    for (i in 0 until n) for (j in 0 until n) {
        val x = b.x0 + (b.x1 - b.x0) * (i + 0.5) / n; val y = b.y0 + (b.y1 - b.y0) * (j + 0.5) / n
        if (!insideQuad(q, x, y)) continue
        own++
        if (others.any { insideQuad(it, x, y) }) hit++
    }
    return if (own == 0) 1.0 else hit.toDouble() / own
}

/** Add a panel. A bigger panel that is now completely split up into smaller ones goes away. */
fun addPanel(quads: List<Quad>, new: Quad): List<Quad> {
    val all = quads + listOf(new)
    return all.filter { q ->
        val size = area(quadBounds(q))
        q === new || covered(q, all.filter { it !== q && area(quadBounds(it)) < size }) < 0.85
    }
}

/**
 * Nearest line to `v` within `reach`, or null. Only lines that run alongside the dragged edge (from..to) count.
 * `extra` are positions that always count, such as the page edges and other panels.
 */
fun snap(v: Double, from: Double, to: Double, lines: List<Guide>, extra: List<Double>, reach: Double): Double? {
    val need = 0.25 * abs(to - from)
    val near = lines.filter { min(it.b, max(from, to)) - max(it.a, min(from, to)) >= need }.map { it.pos } + extra
    return near.filter { abs(it - v) <= reach }.minByOrNull { abs(it - v) }
}

/** The panel around a tapped empty spot: a suggestion, or the space left between the other panels, cut at long lines. */
fun panelAt(x: Double, y: Double, g: Guides, quads: List<Quad>): Quad {
    g.suggestions.filter { insideQuad(it, x, y) }.minByOrNull { area(quadBounds(it)) }?.takeIf { area(quadBounds(it)) < 0.8 }?.let { return it }
    var x0 = 0.0; var y0 = 0.0; var x1 = 1.0; var y1 = 1.0
    val boxes = quads.map { quadBounds(it) }
    for (b in boxes) if (x in b.x0..b.x1) { if (b.y1 <= y) y0 = max(y0, b.y1) else if (b.y0 >= y) y1 = min(y1, b.y0) }
    for (b in boxes) if (y in b.y0..b.y1) { if (b.x1 <= x) x0 = max(x0, b.x1) else if (b.x0 >= x) x1 = min(x1, b.x0) }
    fun long(l: Guide, a: Double, b: Double) = min(l.b, b) - max(l.a, a) >= 0.7 * (b - a)
    val ys = g.ys.filter { long(it, x0, x1) }.map { it.pos }
    y0 = max(y0, ys.filter { it < y - 0.03 }.maxOrNull() ?: 0.0); y1 = min(y1, ys.filter { it > y + 0.03 }.minOrNull() ?: 1.0)
    val xs = g.xs.filter { long(it, y0, y1) }.map { it.pos }
    x0 = max(x0, xs.filter { it < x - 0.03 }.maxOrNull() ?: 0.0); x1 = min(x1, xs.filter { it > x + 0.03 }.minOrNull() ?: 1.0)
    return rectQuad(x0, y0, x1, y1)
}

fun isRect(q: Quad): Boolean {
    val e = 1e-6
    return abs(q[0].y - q[1].y) < e && abs(q[2].y - q[3].y) < e && abs(q[0].x - q[3].x) < e && abs(q[1].x - q[2].x) < e
}
