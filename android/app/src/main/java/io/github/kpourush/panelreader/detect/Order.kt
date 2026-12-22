package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Port of web/src/detect/order.ts; keep them in step. */

private class Item(val i: Int, val x0: Double, val y0: Double, val x1: Double, val y1: Double)

/**
 * Reading order by recursive XY-cut on the panel bounding boxes.
 * Rows first (widest horizontal gap), then columns within a row.
 * Boxes are shrunk by `slack` of their size first so slanted gutters still count as gaps.
 */
fun orderPanels(quads: List<Quad>, rtl: Boolean, slack: Double = Params().orderSlack): List<Quad> {
    val items = quads.mapIndexed { i, q -> quadBounds(q).let { Item(i, it.x0, it.y0, it.x1, it.y1) } }
    val out = ArrayList<Int>()
    cut(items, rtl, slack, out)
    return out.map { quads[it] }
}

private fun cut(items: List<Item>, rtl: Boolean, slack: Double, out: MutableList<Int>) {
    if (items.isEmpty()) return
    if (items.size == 1) {
        out.add(items[0].i)
        return
    }
    val h = findGap(items, false, slack)
    if (h != null) {
        val (a, b) = partition(items, false, slack, h)
        cut(a, rtl, slack, out)
        cut(b, rtl, slack, out)
        return
    }
    val v = findGap(items, true, slack)
    if (v != null) {
        val (a, b) = partition(items, true, slack, v)
        if (rtl) {
            cut(b, rtl, slack, out)
            cut(a, rtl, slack, out)
        } else {
            cut(a, rtl, slack, out)
            cut(b, rtl, slack, out)
        }
        return
    }
    // An inset overlaps the panel it sits on: read the panel underneath first.
    val base = items.firstOrNull { a ->
        items.any { b -> b !== a && area(b) < area(a) && overlap(a, b) >= 0.8 * area(b) } && items.all { b -> area(b) <= area(a) }
    }
    if (base != null) {
        out.add(base.i)
        cut(items.filter { it !== base }, rtl, slack, out)
        return
    }
    // No clean cut: top-to-bottom by centre, then by x.
    val sorted = items.sortedWith { p, q ->
        val dy = (p.y0 + p.y1) / 2 - (q.y0 + q.y1) / 2
        if (abs(dy) > 1e-9) return@sortedWith sign(dy)
        val dx = (p.x0 + p.x1) / 2 - (q.x0 + q.x1) / 2
        sign(if (rtl) -dx else dx)
    }
    for (s in sorted) out.add(s.i)
}

private fun area(b: Item): Double = (b.x1 - b.x0) * (b.y1 - b.y0)

private fun overlap(a: Item, b: Item): Double =
    max(0.0, min(a.x1, b.x1) - max(a.x0, b.x0)) * max(0.0, min(a.y1, b.y1) - max(a.y0, b.y0))

private fun shrunk(it: Item, vertical: Boolean, slack: Double): DoubleArray {
    val a = if (vertical) it.x0 else it.y0
    val b = if (vertical) it.x1 else it.y1
    val s = (b - a) * slack
    return doubleArrayOf(a + s, b - s)
}

/** Position of the widest gap along y (vertical=false) or x (vertical=true), or null. */
private fun findGap(items: List<Item>, vertical: Boolean, slack: Double): Double? {
    val iv = items.map { shrunk(it, vertical, slack) }
        .sortedWith { p, q -> sign((p[0] - q[0]).let { if (it != 0.0) it else p[1] - q[1] }) }
    var end = iv[0][1]
    var bestW = 0.0
    var bestPos: Double? = null
    for (k in 1 until iv.size) {
        val s = iv[k][0]; val e = iv[k][1]
        if (s > end) {
            val w = s - end
            if (w > bestW) {
                bestW = w
                bestPos = (s + end) / 2
            }
        }
        if (e > end) end = e
    }
    return bestPos
}

private fun partition(items: List<Item>, vertical: Boolean, slack: Double, pos: Double): Pair<List<Item>, List<Item>> {
    val a = ArrayList<Item>()
    val b = ArrayList<Item>()
    for (it in items) {
        val se = shrunk(it, vertical, slack)
        if ((se[0] + se[1]) / 2 < pos) a.add(it) else b.add(it)
    }
    return a to b
}
