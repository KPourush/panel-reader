package io.github.kpourush.panelreader.detect

import kotlin.math.max
import kotlin.math.min

/**
 * Decides how a panel is shown so its lettering can be read: alone, with its lettering enlarged below or beside it,
 * or zoomed in and read downwards. Port of web/src/detect/layout.ts, which explains the rules; keep them in step.
 */

/** Enlarged lettering: page area (normalised) and its place on the screen. */
data class Piece(val from: Box, val to: Box)

/** One stop of the reader: the page area `view` (normalised) at `scale`, its middle at (cx, cy) on the screen. */
data class Stop(val view: Box, val scale: Double, val cx: Double, val cy: Double, val text: List<Piece> = emptyList(), val box: Box? = null)

/** Screen size, the height capitals should have (0 = never enlarge) and the space between things, in one unit. */
data class Screen(val w: Double, val h: Double, val letter: Double, val gap: Double)

private const val NEAR_ENOUGH = 0.85
private val PANEL_SIZES = doubleArrayOf(1.0, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6)
private val LETTER_SIZES = doubleArrayOf(1.4, 1.3, 1.2, 1.1, 1.0, 0.92, 0.85)

/** Gives every piece of lettering to one panel: the smallest one around its middle, otherwise the nearest. */
fun assignText(quads: List<Quad>, blocks: List<TextBlock>): List<List<TextBlock>> {
    val out = quads.map { ArrayList<TextBlock>() }
    val boxes = quads.map { quadBounds(it) }
    for (t in blocks) {
        val x = (t.x0 + t.x1) / 2; val y = (t.y0 + t.y1) / 2
        var best = -1; var cost = Double.POSITIVE_INFINITY
        boxes.forEachIndexed { i, b ->
            val dx = maxOf(b.x0 - x, 0.0, x - b.x1); val dy = maxOf(b.y0 - y, 0.0, y - b.y1)
            val c = if (dx + dy > 0) 10 + dx + dy else if (inQuad(quads[i], x, y)) (b.x1 - b.x0) * (b.y1 - b.y0) else 5.0
            if (c < cost) { cost = c; best = i }
        }
        if (best >= 0) out[best] += t
    }
    return out
}

private fun inQuad(q: Quad, x: Double, y: Double) =
    q.indices.all { i -> val a = q[i]; val b = q[(i + 1) % 4]; (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= -1e-9 }

private class Crop(val r: Box, val letter: Double)

/** Page areas to enlarge, in reading order: the lettering with some balloon around it, without cutting into its neighbours. */
private fun crops(blocks: List<TextBlock>, W: Double, H: Double, rtl: Boolean): List<Crop> {
    // Blocks whose boxes overlap can't be cut apart.
    val rs = ArrayList(blocks.map { Crop(Box(it.x0, it.y0, it.x1, it.y1), it.letter) })
    fun mergeOne(): Boolean {
        for (i in rs.indices) for (j in 0 until i) {
            val a = rs[i].r; val b = rs[j].r
            if (a.x0 >= b.x1 || b.x0 >= a.x1 || a.y0 >= b.y1 || b.y0 >= a.y1) continue
            rs[j] = Crop(Box(min(a.x0, b.x0), min(a.y0, b.y0), max(a.x1, b.x1), max(a.y1, b.y1)), min(rs[i].letter, rs[j].letter))
            rs.removeAt(i)
            return true
        }
        return false
    }
    while (mergeOne()) Unit
    return readingOrder(rs, H / W, rtl).map { c ->
        val r = c.r
        val px = (1.3 * c.letter * H) / W; val py = 0.8 * c.letter
        var l = px; var t = py; var rr = px; var d = py
        for (oc in rs) {
            if (oc === c) continue
            val o = oc.r
            val besides = o.y0 < r.y1 + py && o.y1 > r.y0 - py; val over = o.x0 < r.x1 + px && o.x1 > r.x0 - px
            if (besides && o.x1 <= r.x0) l = min(l, (r.x0 - o.x1) / 2)
            if (besides && o.x0 >= r.x1) rr = min(rr, (o.x0 - r.x1) / 2)
            if (over && o.y1 <= r.y0) t = min(t, (r.y0 - o.y1) / 2)
            if (over && o.y0 >= r.y1) d = min(d, (o.y0 - r.y1) / 2)
        }
        Crop(Box(max(0.0, r.x0 - l), max(0.0, r.y0 - t), min(1.0, r.x1 + rr), min(1.0, r.y1 + d)), c.letter)
    }
}

private fun <T> sortRects(rs: List<T>, rtl: Boolean, box: (T) -> Box): List<T> {
    val quads = rs.map { val r = box(it); rectQuad(r.x0, r.y0, r.x1, r.y1) }
    return orderPanels(quads, rtl).map { q -> rs[quads.indexOfFirst { it === q }] }
}

/** Balloons that (nearly) touch are read together, one group after the other. `ratio` = page height / width. */
private fun readingOrder(rs: List<Crop>, ratio: Double, rtl: Boolean): List<Crop> {
    val groups = ArrayList<List<Crop>>()
    for (c in rs) {
        val near = groups.filter { g ->
            g.any { o ->
                val reach = 2.4 * min(c.letter, o.letter)
                max(c.r.x0, o.r.x0) - min(c.r.x1, o.r.x1) < reach * ratio && max(c.r.y0, o.r.y0) - min(c.r.y1, o.r.y1) < reach
            }
        }
        groups += near.flatten() + c
        groups.removeAll { g -> near.any { it === g } }
    }
    return sortRects(groups, rtl) { g -> Box(g.minOf { it.r.x0 }, g.minOf { it.r.y0 }, g.maxOf { it.r.x1 }, g.maxOf { it.r.y1 }) }
        .flatMap { g -> sortRects(g, rtl) { it.r } }
}

private class Placed(val from: Box, val w: Double, val h: Double)
private class Sheet(val rows: MutableList<List<Placed>> = ArrayList(), var h: Double)

/** Flows items into rows of width w and sheets of height h. Null if one of them is too big. */
private fun flow(items: List<Placed>, w: Double, h: Double, gap: Double): List<Sheet>? {
    val sheets = ArrayList<Sheet>()
    var row = ArrayList<Placed>(); var rowW = 0.0; var rowH = 0.0
    fun close() {
        if (row.isEmpty()) return
        val s = sheets.lastOrNull()?.takeIf { it.h + gap + rowH <= h } ?: Sheet(h = -gap).also { sheets += it }
        s.rows += row
        s.h += gap + rowH
        row = ArrayList(); rowW = 0.0; rowH = 0.0
    }
    for (it in items) {
        if (it.w > w + 0.5 || it.h > h + 0.5) return null
        if (row.isNotEmpty() && rowW + gap + it.w > w) close()
        rowW += (if (row.isNotEmpty()) gap else 0.0) + it.w
        rowH = max(rowH, it.h)
        row += it
    }
    close()
    return sheets
}

private class Plan(val sheets: List<Sheet>, val below: Boolean, val s: Double, val cost: Double)

fun layoutPanel(panel: Box, blocks: List<TextBlock>, W: Double, H: Double, screen: Screen, rtl: Boolean): List<Stop> {
    val (vw, vh, letter, gap) = screen
    val pw = max(1e-6, (panel.x1 - panel.x0) * W); val ph = max(1e-6, (panel.y1 - panel.y0) * H)
    val fit = min(vw / pw, vh / ph)
    val plain = listOf(Stop(panel, fit, vw / 2, vh / 2))
    // Lettering that sticks out of the panel counts as unreadable too: it needs the box to be seen whole.
    val small = blocks.any { b ->
        val e = 0.5 * b.letter; val ex = (e * H) / W
        b.letter * H * fit < NEAR_ENOUGH * letter || b.x0 < panel.x0 - ex || b.x1 > panel.x1 + ex || b.y0 < panel.y0 - e || b.y1 > panel.y1 + e
    }
    if (letter <= 0 || !small) return plain

    val cs = crops(blocks, W, H, rtl)
    // One scale for all: the usual letter gets the wanted size. Very wide pieces shrink to fit.
    val usual = cs.map { it.letter }.sorted()[cs.size shr 1] * H

    /** Panel at k times full size with the lettering below or beside it, at z times the wanted size. */
    fun plan(k: Double, z: Double, below: Boolean): Plan? {
        val s = fit * k
        val aw = if (below) vw - 2 * gap else vw - pw * s - 2 * gap; val ah = if (below) vh - ph * s - 2 * gap else vh - 2 * gap
        if (aw <= 0 || ah <= 0) return null
        val items = cs.map { c ->
            val w = (c.r.x1 - c.r.x0) * W; val h = (c.r.y1 - c.r.y0) * H; val f = minOf((z * letter) / usual, aw / w, ah / h)
            Placed(c.r, w * f, h * f)
        }
        val sheets = flow(items, aw, ah, gap) ?: return null
        // How much smaller than wanted the worst piece is; a piece as wide as the screen can't do better.
        val q = items.minOf { val cw = (it.from.x1 - it.from.x0) * W; it.w / cw / min(letter / usual, (vw - 2 * gap) / cw) }
        return Plan(sheets, below, s, sheets.size - 1 + 2.5 * max(0.0, 0.95 - q) + 0.9 * (1 - k) - 0.2 * (min(q, z) - 1))
    }

    fun stops(l: Plan): List<Stop> {
        val s = l.s
        val tallest = l.sheets.maxOf { it.h }
        val top = if (l.below) max(0.0, (vh - ph * s - tallest - 2 * gap) / 2) else 0.0
        val left = if (l.below) (vw - pw * s) / 2 else 0.0
        val box = if (l.below) Box(0.0, top + ph * s, vw, vh) else Box(pw * s, 0.0, vw, vh)
        return l.sheets.map { p ->
            val text = ArrayList<Piece>()
            var y = if (l.below) box.y0 + gap else (vh - p.h) / 2
            for (row in p.rows) {
                val rw = row.sumOf { it.w } + gap * (row.size - 1); val rh = row.maxOf { it.h }
                var x = (box.x0 + box.x1 - rw) / 2
                for (it in if (rtl) row.reversed() else row) {
                    val y0 = y + (rh - it.h) / 2
                    text += Piece(it.from, Box(x, y0, x + it.w, y0 + it.h))
                    x += it.w + gap
                }
                y += rh + gap
            }
            Stop(panel, s, left + (pw * s) / 2, if (l.below) top + (ph * s) / 2 else vh / 2, text, box)
        }
    }

    var best: Plan? = null
    for (k in PANEL_SIZES) for (z in LETTER_SIZES) for (below in booleanArrayOf(true, false)) {
        val l = plan(k, z, below) ?: continue
        val b = best
        if (b == null || l.cost < b.cost - 1e-9) best = l
    }

    // Zoomed in, the panel is still no wider than the screen: read it downwards.
    val across = min(letter / usual, vw / pw)
    if (across * usual >= NEAR_ENOUGH * letter && ph * across > vh) {
        // Each step starts early enough to show the first piece of lettering the last one cut off.
        val span = vh / across / H
        val out = ArrayList<Stop>()
        var y0 = panel.y0
        while (true) {
            val y1 = y0 + span
            out += Stop(Box(panel.x0, y0, panel.x1, y1), across, vw / 2, vh / 2)
            if (y1 >= panel.y1 - 1e-6) break
            val cut = cs.filter { it.r.y1 > y1 && it.r.y0 > y0 + 0.1 * span }.minOfOrNull { it.r.y0 } ?: Double.POSITIVE_INFINITY
            y0 = minOf(panel.y1 - span, y0 + 0.85 * span, cut)
        }
        if (best == null || out.size - 0.8 < best.cost) return out
    }
    return best?.let { stops(it) } ?: plain
}
