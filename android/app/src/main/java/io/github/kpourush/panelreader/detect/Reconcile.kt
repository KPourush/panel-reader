package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Hand-made panels, brought up to date with a newer detector: a panel that detection now finds too gets the
 * detected edges, everything else stays as the reader made it, in the reader's order.
 * `before` is what detection said when the fix was made. A panel changed on purpose stays changed
 * when detection still says the same thing about it.
 */
fun reconcile(hand: List<Quad>, detected: List<Quad>, before: List<Quad>): List<Quad> {
    val free = detected.toMutableList()
    return hand.map { h ->
        val d = free.maxByOrNull { iou(it, h) }?.takeIf { iou(it, h) >= 0.85 } ?: return@map h
        val deliberate = before.any { near(it, d) }
        val slanted = isRect(d) && abs(signedArea(h)) < 0.9 * boxArea(h)
        if (deliberate || slanted) h else d.also { free.remove(it) }
    }
}

private fun boxArea(q: Quad) = quadBounds(q).let { (it.x1 - it.x0) * (it.y1 - it.y0) }

private fun iou(p: Quad, q: Quad): Double {
    val a = quadBounds(p); val b = quadBounds(q)
    val i = max(0.0, min(a.x1, b.x1) - max(a.x0, b.x0)) * max(0.0, min(a.y1, b.y1) - max(a.y0, b.y0))
    return i / (boxArea(p) + boxArea(q) - i)
}

private fun near(p: Quad, q: Quad) = p.indices.all { abs(p[it].x - q[it].x) < 0.004 && abs(p[it].y - q[it].y) < 0.004 }
