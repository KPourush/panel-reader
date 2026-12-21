package io.github.kpourush.panelreader.detect

import kotlin.math.abs

/** Port of web/src/detect/geometry.ts; keep them in step. */

private fun cross(o: Pt, a: Pt, b: Pt) = (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

/** Andrew's monotone chain. Returns the hull without collinear points. */
fun convexHull(points: List<Pt>): List<Pt> {
    val pts = points.sortedWith { a, b -> sign((a.x - b.x).let { if (it != 0.0) it else a.y - b.y }) }
    if (pts.size < 3) return pts
    val lower = ArrayList<Pt>()
    for (p in pts) {
        while (lower.size >= 2 && cross(lower[lower.size - 2], lower[lower.size - 1], p) <= 0) lower.removeAt(lower.size - 1)
        lower.add(p)
    }
    val upper = ArrayList<Pt>()
    for (i in pts.indices.reversed()) {
        val p = pts[i]
        while (upper.size >= 2 && cross(upper[upper.size - 2], upper[upper.size - 1], p) <= 0) upper.removeAt(upper.size - 1)
        upper.add(p)
    }
    lower.removeAt(lower.size - 1)
    upper.removeAt(upper.size - 1)
    return lower + upper
}

internal fun sign(d: Double): Int = if (d < 0) -1 else if (d > 0) 1 else 0

/** Signed area; positive when the polygon is clockwise on screen (y pointing down). */
fun signedArea(poly: List<Pt>): Double {
    var s = 0.0
    for (i in poly.indices) {
        val a = poly[i]
        val b = poly[(i + 1) % poly.size]
        s += a.x * b.y - b.x * a.y
    }
    return s / 2
}

/**
 * Shrink a convex polygon to an enclosing quad by repeatedly removing the edge
 * whose removal adds the least area. Greedy approximation of the minimum-area enclosing quad.
 */
fun reduceToQuad(hull: List<Pt>): List<Pt>? {
    val poly = ArrayList(hull)
    if (poly.size < 3) return null
    while (poly.size > 4) {
        val n = poly.size
        var best = -1
        var bestArea = Double.POSITIVE_INFINITY
        var bestPt = Pt(0.0, 0.0)
        for (i in 0 until n) {
            val a = poly[(i - 1 + n) % n]
            val b = poly[i]
            val c = poly[(i + 1) % n]
            val d = poly[(i + 2) % n]
            val ux = b.x - a.x; val uy = b.y - a.y
            val vx = c.x - d.x; val vy = c.y - d.y
            val den = ux * vy - uy * vx
            if (abs(den) < 1e-12) continue
            val wx = c.x - b.x; val wy = c.y - b.y
            val t = (wx * vy - wy * vx) / den
            val s = (wx * uy - wy * ux) / den
            if (t < -1e-9 || s < -1e-9) continue
            val px = b.x + t * ux; val py = b.y + t * uy
            val area = abs((c.x - b.x) * (py - b.y) - (c.y - b.y) * (px - b.x)) / 2
            if (area < bestArea) {
                bestArea = area
                best = i
                bestPt = Pt(px, py)
            }
        }
        if (best < 0) return null
        if (best == n - 1) {
            poly.removeAt(n - 1)
            poly[0] = bestPt
        } else {
            poly.removeAt(best)
            poly[best] = bestPt
        }
    }
    return poly
}

/** Make a quad clockwise on screen, starting at the corner with the smallest x+y. */
fun normaliseQuad(poly: List<Pt>): Quad {
    var p = ArrayList(poly.take(4))
    while (p.size < 4) p.add(p[p.size - 1])
    if (signedArea(p) < 0) p.reverse()
    var start = 0
    for (i in 1 until 4) {
        if (p[i].x + p[i].y < p[start].x + p[start].y - 1e-12) start = i
    }
    p = ArrayList(p.subList(start, 4) + p.subList(0, start))
    return listOf(p[0], p[1], p[2], p[3])
}

fun rectQuad(x0: Double, y0: Double, x1: Double, y1: Double): Quad =
    listOf(Pt(x0, y0), Pt(x1, y0), Pt(x1, y1), Pt(x0, y1))

data class Box(val x0: Double, val y0: Double, val x1: Double, val y1: Double)

fun quadBounds(q: List<Pt>): Box {
    var x0 = Double.POSITIVE_INFINITY; var y0 = Double.POSITIVE_INFINITY
    var x1 = Double.NEGATIVE_INFINITY; var y1 = Double.NEGATIVE_INFINITY
    for (p in q) {
        if (p.x < x0) x0 = p.x
        if (p.y < y0) y0 = p.y
        if (p.x > x1) x1 = p.x
        if (p.y > y1) y1 = p.y
    }
    return Box(x0, y0, x1, y1)
}

/** Quad around the convex hull of all corners of several quads (used to merge panels). */
fun mergeQuads(quads: List<List<Pt>>): Quad {
    val all = quads.flatten()
    val hull = convexHull(all)
    val q = reduceToQuad(hull)
    if (q == null || q.size < 4) {
        val b = quadBounds(all)
        return rectQuad(b.x0, b.y0, b.x1, b.y1)
    }
    return normaliseQuad(q)
}
