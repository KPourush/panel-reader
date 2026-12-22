package io.github.kpourush.panelreader.detect

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Finds the lettering on a page (balloons, captions), so the reader can zoom until it is readable.
 * Port of web/src/detect/text.ts, which explains the steps; keep them in step.
 */

/** A piece of lettering: its box and the height of its capitals, as fractions of the page (height for `letter`). */
data class TextBlock(val x0: Double, val y0: Double, val x1: Double, val y1: Double, val letter: Double)

/** See web/src/detect/types.ts for what each parameter does. */
data class TextParams(
    val meanRadius: Double = 0.009,
    val inkContrast: Int = 28,
    val minLetter: Double = 0.0045,
    val maxLetter: Double = 0.022,
    val maxWide: Double = 8.0,
    val minInk: Double = 0.12,
    val maxInk: Double = 0.85,
    val wordGap: Double = 1.3,
    val sameHeight: Double = 1.6,
    val lineDrift: Double = 0.3,
    val minLineLetters: Int = 2,
    val weakLine: Double = -3.0,
    val sureLine: Double = -1.0,
    val blockHeights: Double = 1.6,
    val leading: Double = 1.2,
    val overlap: Double = 0.4,
    val minBlockLetters: Int = 4,
    val minShortLetters: Int = 2,
    val maxShortLetters: Int = 7,
    val shortLine: Double = -7.0,
    val shortSize: Double = 1.35,
    val usualLetter: Double = 0.0081,
    val shortPlain: Double = 0.75,
    val shortPad: Double = 0.7,
    val shortTone: Int = 225,
    val shortFull: Double = 0.35,
    val shortStrokes: Double = 0.6,
    val shortInk: Int = 60,
    val paper: Int = 215,
    val emptyShare: Double = 0.99,
    val maxTrim: Double = 0.05,
    val maxTrimPage: Double = 0.25,
    val maxStrip: Double = 0.3,
    val stripTaken: Double = 0.8,
)

private class Glyph(val x0: Int, val y0: Int, val x1: Int, val y1: Int, val n: Int) {
    var used = false
    val h get() = y1 - y0 + 1
    val w get() = x1 - x0 + 1
}

private class Line(val x0: Int, val y0: Int, val x1: Int, val y1: Int, val h: Int, val letters: Int, val glyphs: List<Glyph>, val dark: Boolean) {
    var score = 0.0
}

/** Like TextBlock, in px. */
private class Block(var x0: Int, var y0: Int, var x1: Int, var y1: Int, val letter: Int, val dark: Boolean)

fun findText(page: Grey, p: TextParams = TextParams()): List<TextBlock> {
    val w = page.w; val h = page.h
    val mean = localMean(page, max(4, jsRound(p.meanRadius * h)))
    val lines = ArrayList<Line>(); val loose = ArrayList<Line>()
    val all = listOf(true, false).map { glyphs(page, mean, it, p) }
    all.forEachIndexed { k, gl -> findLines(gl, page, k == 0, p, lines, loose) }
    val found = ArrayList(blocks(lines, p, p.sureLine, p.minBlockLetters))
    val sizes = found.map { it.letter }.sorted()
    val usual = if (sizes.isNotEmpty()) sizes[sizes.size shr 1].toDouble() else p.usualLetter * h
    val short = loose.filter { l ->
        l.h <= p.shortSize * usual && usual <= p.shortSize * l.h &&
            found.none { b -> l.x0 < b.x1 && l.x1 >= b.x0 && l.y0 < b.y1 && l.y1 >= b.y0 } && onPlain(page, l, p)
    }
    found += blocks(short, p, Double.NEGATIVE_INFINITY, p.minShortLetters)
    for (b in found) repeat(3) { grow(b, all[if (b.dark) 0 else 1], p) }
    return found.sortedWith(compareBy({ it.y0 }, { it.x0 }))
        .map { TextBlock(it.x0.toDouble() / w, it.y0.toDouble() / h, it.x1.toDouble() / w, it.y1.toDouble() / h, it.letter.toDouble() / h) }
}

/** Mean of the (2r+1)^2 window around each pixel, by sliding sums. */
private fun localMean(page: Grey, r: Int): Grey {
    val w = page.w; val h = page.h
    val out = ByteArray(w * h)
    val col = IntArray(w)
    var rows = 0
    for (y in 0..min(r - 1, h - 1)) { rows++; for (x in 0 until w) col[x] += page.at(y * w + x) }
    for (y in 0 until h) {
        if (y + r < h) { rows++; val o = (y + r) * w; for (x in 0 until w) col[x] += page.at(o + x) }
        if (y - r - 1 >= 0) { rows--; val o = (y - r - 1) * w; for (x in 0 until w) col[x] -= page.at(o + x) }
        var sum = 0; var cols = 0
        for (x in 0 until min(r, w)) { sum += col[x]; cols++ }
        for (x in 0 until w) {
            if (x + r < w) { sum += col[x + r]; cols++ }
            if (x - r - 1 >= 0) { sum -= col[x - r - 1]; cols-- }
            out[y * w + x] = (sum / (cols * rows)).toByte()
        }
    }
    return Grey(w, h, out)
}

/** Connected pieces (8 neighbours) of ink that are about the size of letters. */
private fun glyphs(page: Grey, mean: Grey, dark: Boolean, p: TextParams): List<Glyph> {
    val w = page.w; val h = page.h
    val ink = ByteArray(w * h)
    for (i in ink.indices) {
        val d = mean.at(i) - page.at(i)
        ink[i] = if ((if (dark) d else -d) >= p.inkContrast) 1 else 0
    }
    val minH = p.minLetter * h; val maxH = p.maxLetter * h
    val out = ArrayList<Glyph>()
    var stack = IntArray(4096)
    for (s in ink.indices) {
        if (ink[s] != 1.toByte()) continue
        var top = 0; var n = 0; var x0 = w; var x1 = 0; var y0 = h; var y1 = 0
        stack[top++] = s
        ink[s] = 2
        while (top > 0) {
            val i = stack[--top]; val y = i / w; val x = i - y * w
            n++
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
            if (top + 8 > stack.size) stack = stack.copyOf(stack.size * 2)
            for (yy in max(0, y - 1)..min(h - 1, y + 1)) for (xx in max(0, x - 1)..min(w - 1, x + 1)) {
                val j = yy * w + xx
                if (ink[j] == 1.toByte()) { ink[j] = 2; stack[top++] = j }
            }
        }
        val gh = y1 - y0 + 1; val gw = x1 - x0 + 1
        // Letters of a word may touch, so a piece can be several letters wide.
        if (gh < minH || gh > maxH || gw > p.maxWide * gh || n < p.minInk * gw * gh || (n > p.maxInk * gw * gh && gw > 0.5 * gh)) continue
        out += Glyph(x0, y0, x1, y1, n)
    }
    return out
}

private fun findLines(found: List<Glyph>, page: Grey, dark: Boolean, p: TextParams, lines: MutableList<Line>, loose: MutableList<Line>) {
    val gl = found.sortedWith(compareBy({ it.x0 }, { it.y0 }))
    for (i in gl.indices) {
        if (gl[i].used) continue
        val run = arrayListOf(gl[i])
        gl[i].used = true
        var last = gl[i]
        for (j in i + 1 until gl.size) {
            val c = gl[j]; val lh = last.h; val ch = c.h
            if (c.x0 - last.x1 > p.wordGap * max(lh, ch)) { if (c.x0 - last.x1 > p.wordGap * p.maxLetter * page.h) break; continue }
            if (c.used || ch > p.sameHeight * lh || lh > p.sameHeight * ch) continue
            // Same line: middles close together (lettering may slope a little).
            if (abs(c.y0 + c.y1 - last.y0 - last.y1) > p.lineDrift * (lh + ch)) continue
            run += c
            c.used = true
            last = c
        }
        val letters = run.sumOf { max(1, jsRound(it.w / (0.85 * it.h))) }
        if (letters < p.minLineLetters) continue
        val line = Line(run.minOf { it.x0 }, run.minOf { it.y0 }, run.maxOf { it.x1 }, run.maxOf { it.y1 }, run.map { it.h }.sorted()[run.size shr 1], letters, run, dark)
        line.score = WEIGHTS[0]
        features(page, line, p).forEachIndexed { k, f -> line.score += WEIGHTS[k + 1] * f }
        if (line.score >= p.weakLine) lines += line
        if (letters <= p.maxShortLetters && line.score >= p.shortLine) loose += line
    }
}

/** Is there nothing but plain white or black for a letter's height all around the line? */
private fun onPlain(page: Grey, l: Line, p: TextParams): Boolean {
    val w = page.w; val h = page.h
    val pad = max(2, jsRound(p.shortPad * l.h))
    var n = 0; var plain = 0
    for (y in l.y0 - pad..l.y1 + pad) for (x in l.x0 - pad..l.x1 + pad) {
        if (y >= l.y0 - 1 && y <= l.y1 + 1 && x >= l.x0 - 1 && x <= l.x1 + 1) continue
        n++
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        val v = page.at(y * w + x)
        if (if (l.dark) v >= p.shortTone else v <= 255 - p.shortTone) plain++
    }
    if (plain < p.shortPlain * n) return false
    // Eyes and splinters are solid shapes; a word crosses most rows with at least three strokes.
    var rows = 0
    for (y in l.y0..l.y1) {
        var strokes = 0; var on = false
        for (x in l.x0..l.x1) {
            val v = page.at(y * w + x); val ink = if (l.dark) v < 128 else v >= 128
            if (ink && !on) strokes++
            on = ink
        }
        if (strokes >= 3) rows++
    }
    if (rows < p.shortStrokes * (l.y1 - l.y0 + 1)) return false
    // Every piece needs strokes in full black (or white), not just shading.
    return l.glyphs.all { c ->
        var full = 0
        for (y in c.y0..c.y1) for (x in c.x0..c.x1) { val v = page.at(y * w + x); if (if (l.dark) v <= p.shortInk else v >= 255 - p.shortInk) full++ }
        full >= p.shortFull * c.n
    }
}

/** Takes in single letters and short words just above, below or beside a block that its lines missed. */
private fun grow(b: Block, gl: List<Glyph>, p: TextParams) {
    val lh = b.letter; val dy = p.leading * lh; val dx = p.wordGap * lh
    var x0 = b.x0; var y0 = b.y0; var x1 = b.x1; var y1 = b.y1
    for (c in gl) {
        if (c.h < 0.7 * lh || c.h > 1.35 * lh) continue
        val besides = c.y0 >= b.y0 - 0.3 * lh && c.y1 < b.y1 + 0.3 * lh && c.x1 >= b.x0 - dx && c.x0 <= b.x1 + dx
        val above = 2 * (min(b.x1, c.x1 + 1) - max(b.x0, c.x0)) >= min(b.x1 - b.x0, c.x1 + 1 - c.x0) && c.y1 >= b.y0 - dy && c.y0 <= b.y1 + dy
        if (!besides && !above) continue
        x0 = min(x0, c.x0); y0 = min(y0, c.y0); x1 = max(x1, c.x1 + 1); y1 = max(y1, c.y1 + 1)
    }
    b.x0 = x0; b.y0 = y0; b.x1 = x1; b.y1 = y1
}

/** What tells lettering from art, measured on one line. All values are roughly 0..1. */
private fun features(page: Grey, l: Line, p: TextParams): DoubleArray {
    val w = page.w; val h = page.h
    val hist = IntArray(256); val ring = IntArray(256)
    val pad = max(2, jsRound(0.35 * l.h))
    var n = 0; var m = 0
    for (y in max(0, l.y0 - pad)..min(h - 1, l.y1 + pad)) for (x in max(0, l.x0 - pad)..min(w - 1, l.x1 + pad)) {
        if (y >= l.y0 && y <= l.y1 && x >= l.x0 && x <= l.x1) { hist[page.at(y * w + x)]++; n++ } else { ring[page.at(y * w + x)]++; m++ }
    }
    // The ground is the most common tone on the bright side of dark letters, or the dark side of bright ones.
    var sum = 0L
    for (v in 0..255) sum += v.toLong() * hist[v]
    val avg = (sum / n).toInt()
    var mode = avg; var best = -1
    for (v in (if (l.dark) avg else 0)..(if (l.dark) 255 else avg)) {
        var c = 0
        for (d in max(0, v - 4)..min(255, v + 4)) c += hist[d] + ring[d]
        if (c > best) { best = c; mode = v }
    }
    fun share(a: IntArray, lo: Int, hi: Int): Double { var c = 0; for (v in max(0, lo)..min(255, hi)) c += a[v]; return c.toDouble() }
    val even = share(hist, mode - 12, mode + 12) / n; val around = share(ring, mode - 12, mode + 12) / max(1, m)
    // The letters' own tone: the far 12% of the line.
    var ink = if (l.dark) 0 else 255; var c = 0
    while (ink in 0..255) { c += hist[ink]; if (c >= 0.12 * n) break; ink += if (l.dark) 1 else -1 }
    val contrast = abs(mode - ink) / 255.0
    val solid = (if (l.dark) share(hist, 0, ink + 40) else share(hist, ink - 40, 255)) / n
    var tall = 0.0; var top = 0.0; var foot = 0.0; var wide = 0.0
    val lh = l.h.toDouble()
    // Height, top and foot of each piece against its neighbours'.
    l.glyphs.forEachIndexed { i, a ->
        val near = l.glyphs.subList(max(0, i - 2), min(l.glyphs.size, i + 3))
        tall += min(1.0, abs(a.h - l.h) / lh)
        top += min(1.0, abs(a.y0 - near.map { it.y0 }.sorted()[near.size shr 1]) / lh)
        foot += min(1.0, abs(a.y1 - near.map { it.y1 }.sorted()[near.size shr 1]) / lh)
        wide += min(1.0, a.w / lh / 4)
    }
    val k = l.glyphs.size
    return doubleArrayOf(
        min(1.0, l.letters / 20.0), min(1.0, 1.0 / l.letters), even, around, contrast, solid, tall / k, top / k, foot / k, wide / k,
        if (l.dark) 1.0 else 0.0, lh / h / TextParams().maxLetter, abs(mode / 255.0 - 0.5) * 2,
    )
}

/** Fitted on 225,000 lines from comics, labelled by a text recogniser: bias, then one weight per feature. */
private val WEIGHTS = doubleArrayOf(-5.16, 0.57, -10.28, 1.54, 2.66, 7.16, 1.61, 0.90, -8.88, -10.21, -5.30, 1.15, 0.46, -0.55)

/** Joins lines that belong together. */
private fun blocks(lines: List<Line>, p: TextParams, sureLine: Double, minLetters: Int): List<Block> {
    val root = IntArray(lines.size) { it }
    fun find(a: Int): Int { var i = a; while (root[i] != i) { root[i] = root[root[i]]; i = root[i] }; return i }
    for (i in lines.indices) for (j in 0 until i) {
        val a = lines[i]; val b = lines[j]; val lh = max(a.h, b.h)
        if (a.dark != b.dark) continue
        if (a.h > p.blockHeights * b.h || b.h > p.blockHeights * a.h) continue
        val gy = max(a.y0, b.y0) - min(a.y1, b.y1); val gx = max(a.x0, b.x0) - min(a.x1, b.x1)
        if ((gy <= p.leading * lh && -gx >= p.overlap * min(a.x1 - a.x0, b.x1 - b.x0)) || (gy < 0 && gx <= 1.5 * lh)) root[find(i)] = find(j)
    }
    return lines.indices.groupBy { find(it) }.values.mapNotNull { g ->
        val ls = g.map { lines[it] }
        if (ls.sumOf { it.letters } < minLetters || ls.maxOf { it.score } < sureLine) return@mapNotNull null
        val hs = ls.flatMap { l -> l.glyphs.map { it.h } }.sorted()
        Block(ls.minOf { it.x0 }, ls.minOf { it.y0 }, ls.maxOf { it.x1 } + 1, ls.maxOf { it.y1 } + 1, hs[hs.size shr 1], ls[0].dark)
    }
}

/**
 * Takes the empty paper off the sides of straight panels (gutter left on by a cut, page margins of a splash):
 * rows and columns are dropped while they are one even white or black. A strip beyond a gutter goes too
 * when it belongs to other panels.
 */
fun trimPanels(page: Grey, quads: List<Quad>, p: TextParams = TextParams()): List<Quad> {
    val w = page.w; val h = page.h
    fun empty(start: Int, step: Int, n: Int): Boolean {
        val hist = IntArray(256)
        var i = start
        repeat(n) { hist[page.at(i)]++; i += step }
        var mode = 0; var c = 0
        for (v in 1..255) if (hist[v] > hist[mode]) mode = v
        if (mode < p.paper && mode > 255 - p.paper) return false
        for (v in max(0, mode - 12)..min(255, mode + 12)) c += hist[v]
        return c >= p.emptyShare * n
    }
    val boxes = quads.map { quadBounds(it) }
    return quads.mapIndexed { self, q ->
        if (!isRect(q)) return@mapIndexed q
        val b = boxes[self]
        val l = max(0, jsRound(b.x0 * w)); val t = max(0, jsRound(b.y0 * h)); val r = min(w, jsRound(b.x1 * w)); val d = min(h, jsRound(b.y1 * h))
        val whole = (r - l).toDouble() * (d - t) >= 0.95 * w * h; val most = if (whole) p.maxTrimPage else p.maxTrim
        val mx = min(floor(most * w).toInt(), (r - l) shr 2); val my = min(floor(most * h).toInt(), (d - t) shr 2)
        /** Share of a strip of this panel (px) that lies in other, smaller or equal panels. */
        fun taken(l: Int, t: Int, r: Int, d: Int): Double {
            var best = 0.0
            boxes.forEachIndexed { i, o ->
                if (i == self || (o.x1 - o.x0) * (o.y1 - o.y0) > 2 * (b.x1 - b.x0) * (b.y1 - b.y0)) return@forEachIndexed
                val iw = min(r.toDouble(), o.x1 * w) - max(l.toDouble(), o.x0 * w); val ih = min(d.toDouble(), o.y1 * h) - max(t.toDouble(), o.y0 * h)
                if (iw > 0 && ih > 0) best = max(best, (iw * ih) / ((r - l).toDouble() * (d - t)))
            }
            return best
        }
        var x0 = l; var y0 = t; var x1 = r; var y1 = d
        val sx = floor(p.maxStrip * (r - l)).toInt(); val sy = floor(p.maxStrip * (d - t)).toInt()
        for (k in 1..sx) if (empty(t * w + l + k, w, d - t) && taken(l, t, l + k, d) >= p.stripTaken) x0 = l + k
        for (k in 1..sx) if (empty(t * w + r - 1 - k, w, d - t) && taken(r - k, t, r, d) >= p.stripTaken) x1 = r - k
        for (k in 1..sy) if (empty((t + k) * w + x0, 1, x1 - x0) && taken(x0, t, x1, t + k) >= p.stripTaken) y0 = t + k
        for (k in 1..sy) if (empty((d - 1 - k) * w + x0, 1, x1 - x0) && taken(x0, d - k, x1, d) >= p.stripTaken) y1 = d - k
        val xa = x0; val ya = y0; val xb = x1; val yb = y1
        while (y0 - ya < my && empty(y0 * w + x0, 1, x1 - x0)) y0++
        while (yb - y1 < my && empty((y1 - 1) * w + x0, 1, x1 - x0)) y1--
        while (x0 - xa < mx && empty(y0 * w + x0, w, y1 - y0)) x0++
        while (xb - x1 < mx && empty(y0 * w + x1 - 1, w, y1 - y0)) x1--
        if (x0 == l && y0 == t && x1 == r && y1 == d) return@mapIndexed q
        rectQuad(if (x0 == l) b.x0 else x0.toDouble() / w, if (y0 == t) b.y0 else y0.toDouble() / h, if (x1 == r) b.x1 else x1.toDouble() / w, if (y1 == d) b.y1 else y1.toDouble() / h)
    }
}

/**
 * Shrinks a page smoothly: every source pixel counts, weighted by its distance (triangle filter).
 * Android's own scaling skips pixels below half size, which breaks up thin lines and letters.
 */
fun shrink(src: Grey, w: Int, h: Int): Grey {
    if (w >= src.w && h >= src.h) return src
    val rows = shrinkRows(src, w)
    return turned(shrinkRows(turned(rows), h))
}

private fun turned(a: Grey): Grey {
    val g = ByteArray(a.g.size)
    for (y in 0 until a.h) for (x in 0 until a.w) g[x * a.h + y] = a.g[y * a.w + x]
    return Grey(a.h, a.w, g)
}

private fun shrinkRows(a: Grey, w: Int): Grey {
    if (w >= a.w) return a
    val scale = a.w.toDouble() / w
    val from = IntArray(w); val weights = Array(w) { x ->
        val c = (x + 0.5) * scale
        val lo = max(0, floor(c - scale + 0.5).toInt()); val hi = min(a.w, floor(c + scale + 0.5).toInt())
        from[x] = lo
        val f = DoubleArray(hi - lo) { max(0.0, 1 - abs(lo + it + 0.5 - c) / scale) }
        val sum = f.sum()
        IntArray(f.size) { jsRound(f[it] / sum * 65536) }
    }
    val g = ByteArray(w * a.h)
    for (y in 0 until a.h) for (x in 0 until w) {
        var s = 32768
        val f = weights[x]; val o = y * a.w + from[x]
        for (i in f.indices) s += f[i] * a.at(o + i)
        g[y * w + x] = min(255, s shr 16).toByte()
    }
    return Grey(w, a.h, g)
}

/** Page height the lettering is looked for at: capitals are then about 13 px high. */
const val TEXT_HEIGHT = 1600

class PageInfo(val kind: PageKind, val quads: List<Quad>, val text: List<TextBlock>)

/** `small` is what the panel detector sees, `large` the same page up to TEXT_HEIGHT px high. */
fun analysePage(small: RgbaImage, large: Grey): PageInfo {
    val det = detectRegions(small); val text = findText(large); val grey = toGrey(small, Params().targetLongSide)
    return PageInfo(det.kind, dropRepeats(grey, trimPanels(large, joinQuiet(grey, det.quads, text)), text), text)
}
