package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Panel detector. Pure: RGBA pixels in, quads out.
 * Line-for-line port of web/src/detect/detector.ts; keep them in step. Both are tested against
 * the same fixtures/ (synthetic pages + expected output).
 */

class Grey(val w: Int, val h: Int, val g: ByteArray) {
    fun at(i: Int): Int = g[i].toInt() and 0xff
}

internal fun jsRound(v: Double): Int = Math.floor(v + 0.5).toInt()

/** Box-filter downscale to grey. Integer maths so it matches the web version exactly. */
fun toGrey(img: RgbaImage, targetLongSide: Int): Grey {
    val W = img.width; val H = img.height; val src = img.data
    val long = max(W, H)
    val s = if (long > targetLongSide) targetLongSide.toDouble() / long else 1.0
    val w = max(1, jsRound(W * s))
    val h = max(1, jsRound(H * s))
    val g = ByteArray(w * h)
    val xs = IntArray(w + 1)
    for (x in 0..w) xs[x] = ((x.toLong() * W) / w).toInt()
    for (y in 0 until h) {
        val sy0 = ((y.toLong() * H) / h).toInt()
        val sy1 = max(sy0 + 1, (((y + 1).toLong() * H) / h).toInt())
        for (x in 0 until w) {
            val sx0 = xs[x]
            val sx1 = max(sx0 + 1, xs[x + 1])
            var sum = 0L
            for (yy in sy0 until sy1) {
                var o = (yy * W + sx0) * 4
                for (xx in sx0 until sx1) {
                    val r = src[o].toInt() and 0xff
                    val gg = src[o + 1].toInt() and 0xff
                    val b = src[o + 2].toInt() and 0xff
                    sum += (299 * r + 587 * gg + 114 * b + 500) / 1000
                    o += 4
                }
            }
            val n = (sy1 - sy0) * (sx1 - sx0)
            g[y * w + x] = ((sum + n / 2) / n).toInt().toByte()
        }
    }
    return Grey(w, h, g)
}

enum class GutterMode { FULL, PARTIAL, NONE }

class Gutter(val level: Int, val agreement: Double, val mode: GutterMode)

/** Gutter colour from the outer border band. See the web version for the three modes. */
fun estimateGutter(grey: Grey, p: Params): Gutter {
    val w = grey.w; val h = grey.h
    val tol = p.gutterTolerance
    val hist = IntArray(256)
    var total = 0
    val b = max(1, min(p.borderBand, min(w, h) / 4))
    for (y in 0 until h) {
        for (x in 0 until w) {
            if (x < b || y < b || x >= w - b || y >= h - b) {
                hist[grey.at(y * w + x)]++
                total++
            }
        }
    }
    if (total == 0) return Gutter(0, 0.0, GutterMode.NONE)
    val level = medianOf(hist, 0, 255)
    // A mid-tone level is only a gutter if the border is really flat; otherwise it is just art.
    val paper = level >= p.paperLevel || level <= 255 - p.paperLevel
    val near = if (paper) tol else p.colorGutterTolerance
    var agree = 0
    for (v in max(0, level - near)..min(255, level + near)) agree += hist[v]
    if (agree.toDouble() / total >= p.minBorderAgreement) return Gutter(level, agree.toDouble() / total, GutterMode.FULL)
    var white = 0; var black = 0
    for (v in p.paperLevel until 256) white += hist[v]
    for (v in 0..255 - p.paperLevel) black += hist[v]
    val useWhite = white >= black
    val frac = (if (useWhite) white else black).toDouble() / total
    if (frac >= p.minPartialAgreement) {
        val lv = if (useWhite) medianOf(hist, p.paperLevel, 255) else medianOf(hist, 0, 255 - p.paperLevel)
        return Gutter(lv, frac, GutterMode.PARTIAL)
    }
    return Gutter(level, agree.toDouble() / total, GutterMode.NONE)
}

private fun medianOf(hist: IntArray, lo: Int, hi: Int): Int {
    var n = 0L
    for (v in lo..hi) n += hist[v]
    var acc = 0L
    for (v in lo..hi) {
        acc += hist[v]
        if (acc * 2 >= n) return v
    }
    return hi
}

/** Binary dilation with a (2r+1)^2 square; outside the image counts as 0. */
fun dilate(m: ByteArray, w: Int, h: Int, r: Int): ByteArray = boxFilter(m, w, h, r, true)

/** Binary erosion with a (2r+1)^2 square; outside the image counts as 1. */
fun erode(m: ByteArray, w: Int, h: Int, r: Int): ByteArray = boxFilter(m, w, h, r, false)

private fun boxFilter(m: ByteArray, w: Int, h: Int, r: Int, isDilate: Boolean): ByteArray {
    val tmp = ByteArray(w * h)
    val out = ByteArray(w * h)
    val pre = IntArray(max(w, h) + 1)
    for (y in 0 until h) {
        pre[0] = 0
        for (x in 0 until w) pre[x + 1] = pre[x] + m[y * w + x]
        for (x in 0 until w) {
            val a = max(0, x - r); val b = min(w - 1, x + r)
            val ones = pre[b + 1] - pre[a]
            tmp[y * w + x] = if (isDilate) (if (ones > 0) 1 else 0) else (if (ones == b - a + 1) 1 else 0)
        }
    }
    for (x in 0 until w) {
        pre[0] = 0
        for (y in 0 until h) pre[y + 1] = pre[y] + tmp[y * w + x]
        for (y in 0 until h) {
            val a = max(0, y - r); val b = min(h - 1, y + r)
            val ones = pre[b + 1] - pre[a]
            out[y * w + x] = if (isDilate) (if (ones > 0) 1 else 0) else (if (ones == b - a + 1) 1 else 0)
        }
    }
    return out
}

/** 4-connected flood fill of gutter (mask==0) pixels from all page-edge pixels. Returns 1 = outside. */
fun floodGutter(content: ByteArray, w: Int, h: Int): ByteArray {
    val outside = ByteArray(w * h)
    val queue = IntArray(w * h)
    var qh = 0; var qt = 0
    fun seed(i: Int) {
        if (content[i].toInt() == 0 && outside[i].toInt() == 0) {
            outside[i] = 1
            queue[qt++] = i
        }
    }
    for (x in 0 until w) {
        seed(x)
        seed((h - 1) * w + x)
    }
    for (y in 0 until h) {
        seed(y * w)
        seed(y * w + w - 1)
    }
    while (qh < qt) {
        val i = queue[qh++]
        val x = i % w; val y = i / w
        if (x > 0) seed(i - 1)
        if (x < w - 1) seed(i + 1)
        if (y > 0) seed(i - w)
        if (y < h - 1) seed(i + w)
    }
    return outside
}

class Blob(val id: Int, var area: Int, var x0: Int, var y0: Int, var x1: Int, var y1: Int)

/** 4-connected components of non-outside pixels. labels[i] = blob id (1-based), 0 = outside. */
fun label(outside: ByteArray, w: Int, h: Int): Pair<IntArray, MutableList<Blob>> {
    val labels = IntArray(w * h)
    val queue = IntArray(w * h)
    val blobs = ArrayList<Blob>()
    var next = 1
    for (start in 0 until w * h) {
        if (outside[start].toInt() == 1 || labels[start] != 0) continue
        val id = next++
        val b = Blob(id, 0, w, h, -1, -1)
        var qh = 0; var qt = 0
        labels[start] = id
        queue[qt++] = start
        while (qh < qt) {
            val i = queue[qh++]
            val x = i % w; val y = i / w
            b.area++
            if (x < b.x0) b.x0 = x
            if (x > b.x1) b.x1 = x
            if (y < b.y0) b.y0 = y
            if (y > b.y1) b.y1 = y
            if (x > 0 && outside[i - 1].toInt() == 0 && labels[i - 1] == 0) { labels[i - 1] = id; queue[qt++] = i - 1 }
            if (x < w - 1 && outside[i + 1].toInt() == 0 && labels[i + 1] == 0) { labels[i + 1] = id; queue[qt++] = i + 1 }
            if (y > 0 && outside[i - w].toInt() == 0 && labels[i - w] == 0) { labels[i - w] = id; queue[qt++] = i - w }
            if (y < h - 1 && outside[i + w].toInt() == 0 && labels[i + w] == 0) { labels[i + w] = id; queue[qt++] = i + w }
        }
        blobs.add(b)
    }
    return labels to blobs
}

/** Recompute area and bounds of a blob by scanning a region of the label map. */
private fun rescan(labels: IntArray, w: Int, b: Blob, rx0: Int, ry0: Int, rx1: Int, ry1: Int) {
    b.area = 0
    b.x0 = rx1 + 1; b.y0 = ry1 + 1; b.x1 = rx0 - 1; b.y1 = ry0 - 1
    for (y in ry0..ry1) {
        for (x in rx0..rx1) {
            if (labels[y * w + x] == b.id) {
                b.area++
                if (x < b.x0) b.x0 = x
                if (x > b.x1) b.x1 = x
                if (y < b.y0) b.y0 = y
                if (y > b.y1) b.y1 = y
            }
        }
    }
}

/**
 * Find the deepest "neck" in an occupancy profile: a position whose occupancy is small
 * compared to the largest occupancy within `win` on both sides. Returns (pos, ratio).
 */
fun findNeck(occ: IntArray, win: Int): Pair<Int, Double> {
    val n = occ.size
    var bestPos = -1
    var bestRatio = Double.POSITIVE_INFINITY
    var runEnd = -1
    for (p in 1 until n - 1) {
        var lmax = 0; var rmax = 0
        for (k in max(0, p - win) until p) if (occ[k] > lmax) lmax = occ[k]
        for (k in p + 1..min(n - 1, p + win)) if (occ[k] > rmax) rmax = occ[k]
        val ref = min(lmax, rmax)
        if (ref <= 0) continue
        val ratio = occ[p].toDouble() / ref
        if (ratio < bestRatio - 1e-12) {
            bestRatio = ratio
            bestPos = p
            runEnd = p
        } else if (abs(ratio - bestRatio) <= 1e-12 && runEnd == p - 1) {
            runEnd = p
        }
    }
    if (bestPos < 0) return -1 to Double.POSITIVE_INFINITY
    return (bestPos + runEnd) / 2 to bestRatio
}

/** Try to cut a blob at a neck (e.g. a speech bubble bridging a gutter). Returns the new blob or null. */
private fun splitBlob(labels: IntArray, w: Int, b: Blob, newId: Int, p: Params, minSide: Double, win: Int): Blob? {
    val bw = b.x1 - b.x0 + 1; val bh = b.y1 - b.y0 + 1
    if (bw < 3 || bh < 3) return null
    val rowOcc = IntArray(bh)
    val colOcc = IntArray(bw)
    for (y in b.y0..b.y1) {
        for (x in b.x0..b.x1) {
            if (labels[y * w + x] == b.id) {
                rowOcc[y - b.y0]++
                colOcc[x - b.x0]++
            }
        }
    }
    val (rp, rr) = findNeck(rowOcc, win)
    val (cp, cr) = findNeck(colOcc, win)
    val horizontal = rr <= cr
    val pos = if (horizontal) rp else cp
    val ratio = if (horizontal) rr else cr
    if (pos < 0 || ratio >= p.splitRatio) return null
    val occ = if (horizontal) rowOcc else colOcc
    var before = 0
    for (k in 0 until pos) before += occ[k]
    val after = b.area - before
    if (before < minSide || after < minSide) return null
    val nb = Blob(newId, 0, 0, 0, 0, 0)
    for (y in b.y0..b.y1) {
        for (x in b.x0..b.x1) {
            val i = y * w + x
            if (labels[i] != b.id) continue
            val k = if (horizontal) y - b.y0 else x - b.x0
            if (k >= pos) labels[i] = newId
        }
    }
    val rx0 = b.x0; val ry0 = b.y0; val rx1 = b.x1; val ry1 = b.y1
    rescan(labels, w, b, rx0, ry0, rx1, ry1)
    rescan(labels, w, nb, rx0, ry0, rx1, ry1)
    return nb
}

private fun boxGap(a: Blob, b: Blob): Int {
    val dx = max(0, max(a.x0, b.x0) - min(a.x1, b.x1) - 1)
    val dy = max(0, max(a.y0, b.y0) - min(a.y1, b.y1) - 1)
    return max(dx, dy)
}

/** Quad around a blob, from the convex hull of its pixel corners. Normalised by w,h. */
private fun blobQuad(labels: IntArray, w: Int, h: Int, b: Region, minCover: Double): Quad? {
    val pts = ArrayList<Pt>()
    for (y in b.y0..b.y1) {
        var xl = -1; var xr = -1
        for (x in b.x0..b.x1) {
            if (labels[y * w + x] == b.id) {
                if (xl < 0) xl = x
                xr = x
            }
        }
        if (xl < 0) continue
        pts.add(Pt(xl.toDouble(), y.toDouble())); pts.add(Pt(xr + 1.0, y.toDouble()))
        pts.add(Pt(xl.toDouble(), y + 1.0)); pts.add(Pt(xr + 1.0, y + 1.0))
    }
    val hull = convexHull(pts)
    val q = if (hull.size >= 4) reduceToQuad(hull) else null
    val poly = if (q != null && q.size == 4) q else listOf(
        Pt(b.x0.toDouble(), b.y0.toDouble()), Pt(b.x1 + 1.0, b.y0.toDouble()),
        Pt(b.x1 + 1.0, b.y1 + 1.0), Pt(b.x0.toDouble(), b.y1 + 1.0),
    )
    val norm = normaliseQuad(poly.map { Pt(clamp01(it.x / w), clamp01(it.y / h)) })
    // An L-shaped or ragged blob can get a quad that cuts through it: null then.
    var own = 0; var inside = 0
    for (y in b.y0..b.y1 step 2) {
        for (x in b.x0..b.x1 step 2) {
            if (labels[y * w + x] != b.id) continue
            own++
            if (insideQuad(norm, (x + 0.5) / w, (y + 0.5) / h)) inside++
        }
    }
    return if (inside >= minCover * own) norm else null
}

fun insideQuad(q: Quad, x: Double, y: Double): Boolean {
    var c = false
    var j = 3
    for (i in 0 until 4) {
        val a = q[i]; val b = q[j]
        if ((a.y > y) != (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c
        j = i
    }
    return c
}

/** Largest pairwise overlap, as a fraction of the smaller quad, sampled on a 100x100 grid. */
fun maxOverlap(quads: List<Quad>): Double {
    val N = 100
    val n = quads.size
    val counts = IntArray(n)
    val pair = IntArray(n * n)
    val hit = IntArray(n)
    for (gy in 0 until N) {
        for (gx in 0 until N) {
            val x = (gx + 0.5) / N; val y = (gy + 0.5) / N
            var hn = 0
            for (i in 0 until n) if (insideQuad(quads[i], x, y)) { counts[i]++; hit[hn++] = i }
            for (a in 0 until hn) for (b in a + 1 until hn) pair[hit[a] * n + hit[b]]++
        }
    }
    var worst = 0.0
    for (i in 0 until n) {
        for (j in i + 1 until n) {
            val m = min(counts[i], counts[j])
            if (m > 0) worst = max(worst, pair[i * n + j].toDouble() / m)
        }
    }
    return worst
}

private fun quadArea(q: Quad): Double {
    var s = 0.0
    for (i in 0 until 4) {
        val a = q[i]; val b = q[(i + 1) % 4]
        s += a.x * b.y - b.x * a.y
    }
    return s / 2
}

private fun clamp01(v: Double): Double = if (v < 0) 0.0 else if (v > 1) 1.0 else v

/** Detect panel regions. Quads come back in detection order; use orderPanels for reading order. */
fun detectRegions(img: RgbaImage, p: Params = Params()): Detection {
    val grey = toGrey(img, p.targetLongSide)
    val w = grey.w; val h = grey.h
    val full = rectQuad(0.0, 0.0, 1.0, 1.0)
    val gut = estimateGutter(grey, p)
    // No usable gutter: the whole page is one region; only border lines can split it.
    fun wholePage(): Detection {
        val parts = splitAll(IntArray(w * h) { 1 }, grey, listOf(Region(1, 0, 0, w - 1, h - 1)), 2, gut.level, p)
        return if (parts.size > 1) Detection(parts, PageKind.PANELS, gut.level) else Detection(listOf(full), PageKind.NO_GUTTER, gut.level)
    }
    if (gut.mode == GutterMode.NONE) return wholePage()

    val content = ByteArray(w * h)
    for (i in 0 until w * h) content[i] = if (abs(grey.at(i) - gut.level) > p.gutterTolerance) 1 else 0
    val closed = if (p.closeRadius > 0) erode(dilate(content, w, h, p.closeRadius), w, h, p.closeRadius) else content
    val outside = floodGutter(closed, w, h)
    val (labels, blobs) = label(outside, w, h)

    val pageArea = w * h
    val minArea = p.minPanelFraction * pageArea
    val win = max(2, jsRound(p.splitWindowFraction * max(w, h)))
    var nextId = blobs.size + 1

    // Cut necks in large blobs.
    val work = blobs.filter { it.area >= 4 * minArea }.toMutableList()
    val done = blobs.filter { it.area < 4 * minArea }.toMutableList()
    var splits = 0
    while (work.isNotEmpty()) {
        val b = work.removeAt(work.size - 1)
        val nb = if (splits < p.maxSplits) splitBlob(labels, w, b, nextId, p, 2 * minArea, win) else null
        if (nb != null) {
            nextId++
            splits++
            work.add(b); work.add(nb)
        } else {
            done.add(b)
        }
    }

    val big = done.filter { it.area >= minArea }.sortedBy { it.id }
    val small = done.filter { it.area < minArea }
    if (big.isEmpty()) return Detection(listOf(full), PageKind.EMPTY, gut.level)

    // Small blobs: merge into a touching panel, otherwise drop.
    val touch = p.touchFraction * max(w, h)
    for (s in small) {
        var target: Blob? = null
        var bestGap = Int.MAX_VALUE
        for (b in big) {
            val gap = boxGap(s, b)
            if (gap <= touch && gap < bestGap) {
                bestGap = gap
                target = b
            }
        }
        if (target == null) continue
        for (y in s.y0..s.y1) {
            for (x in s.x0..s.x1) {
                if (labels[y * w + x] == s.id) labels[y * w + x] = target.id
            }
        }
        target.area += s.area
        target.x0 = min(target.x0, s.x0)
        target.y0 = min(target.y0, s.y0)
        target.x1 = max(target.x1, s.x1)
        target.y1 = max(target.y1, s.y1)
    }

    if (gut.mode == GutterMode.PARTIAL) {
        // On a mixed page the "gutter" may really be white/black areas of the art. Only trust the
        // result if it is several solid, panel-like blobs; otherwise start from the whole page.
        if (big.size < 2) return wholePage()
        val quads = big.map { blobQuad(labels, w, h, it.region(), 0.0)!! }
        for (i in big.indices) {
            val qa = abs(quadArea(quads[i])) * w * h
            if (qa <= 0 || big[i].area / qa < p.minPartialSolidity) return wholePage()
        }
        if (maxOverlap(quads) > p.maxPartialOverlap) return wholePage()
    }
    var quads = splitAll(labels, grey, big.map { it.region() }, nextId, gut.level, p)
    val splash = quads.size == 1 && big.any { it.area > p.splashFraction * pageArea }
    if (quads.size == 1) {
        // A mid-tone "gutter" with one panel in it is more likely flat art reaching the page edge.
        if (!splash && gut.level < p.paperLevel && gut.level > 255 - p.paperLevel) return wholePage()
        val b = quadBounds(quads[0])
        // One small panel on a page usually has a title or caption beside it: show the whole page.
        quads = listOf(if ((b.x1 - b.x0) * (b.y1 - b.y0) < p.minSinglePanel) full else rectQuad(b.x0, b.y0, b.x1, b.y1))
    }
    return Detection(quads, if (splash) PageKind.SPLASH else PageKind.PANELS, gut.level)
}

private fun Blob.region() = Region(id, x0, y0, x1, y1)

/** Split every region along border lines and return one quad per part. */
private fun splitAll(labels: IntArray, grey: Grey, regions: List<Region>, firstId: Int, gutter: Int, p: Params): List<Quad> {
    val w = grey.w; val h = grey.h
    val edges = edgeMap(grey, p)
    val gr = gradient(grey)
    var id = firstId
    val quads = ArrayList<Quad>()
    val ragged = ArrayList<Quad>()
    for (r in regions) {
        val parts = splitByLines(labels, edges, gr, w, h, r, { id++ }, p)
        for (q in parts) {
            val box = rectQuad(q.x0.toDouble() / w, q.y0.toDouble() / h, (q.x1 + 1.0) / w, (q.y1 + 1.0) / h)
            if (parts.size > 1) {
                // Parts were cut along lines, so their boxes fit (tilted ones: their corners).
                if (!isBlank(labels, edges, w, q, p)) quads.add((if (q.tilted) blobQuad(labels, w, h, q, p.minQuadCover) else null) ?: box)
                continue
            }
            // Untouched blobs keep their own shape, unless it is not panel-like.
            val quad = blobQuad(labels, w, h, q, p.minQuadCover)
            if (quad != null && abs(quadArea(quad)) >= p.minQuadFill * quadArea(box)) {
                var own = 0
                for (y in q.y0..q.y1) for (x in q.x0..q.x1) if (labels[y * w + x] == q.id) own++
                if (own >= p.minQuadSolid * abs(quadArea(quad)) * w * h) quads.add(if (abs(quadArea(quad)) >= p.straightFill * quadArea(box)) box else quad)
                else ragged.add(box)
            } else ragged.add(box)
        }
    }
    // Pieces of one borderless panel (art and balloons on white paper) overlap: join them.
    var i = 0
    while (i < ragged.size && gutter >= p.paperLevel) {
        var j = i + 1
        while (j < ragged.size) {
            val a = ragged[i]; val b = ragged[j]
            val ox = min(a[2].x, b[2].x) - max(a[0].x, b[0].x); val oy = min(a[2].y, b[2].y) - max(a[0].y, b[0].y)
            if (ox <= 0 || oy <= 0 || ox * oy < 0.4 * min(quadArea(a), quadArea(b))) { j++; continue }
            ragged[i] = rectQuad(min(a[0].x, b[0].x), min(a[0].y, b[0].y), max(a[2].x, b[2].x), max(a[2].y, b[2].y))
            ragged.removeAt(j)
            j = i + 1
        }
        i++
    }
    val all = quads + ragged
    return all.ifEmpty { listOf(rectQuad(0.0, 0.0, 1.0, 1.0)) }
}

private fun isBlank(labels: IntArray, edges: ByteArray, w: Int, r: Region, p: Params): Boolean {
    var own = 0; var flat = 0
    for (y in r.y0..r.y1) for (x in r.x0..r.x1) {
        if (labels[y * w + x] != r.id) continue
        own++
        if ((edges[y * w + x].toInt() and 12) == 12) flat++
    }
    return flat >= p.blankFraction * own
}

/** Image pixels in, quads in reading order out. */
fun detectPanels(img: RgbaImage, rtl: Boolean = false, p: Params = Params()): List<Quad> =
    orderPanels(detectRegions(img, p).quads, rtl, p.orderSlack)
