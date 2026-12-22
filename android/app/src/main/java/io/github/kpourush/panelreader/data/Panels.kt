package io.github.kpourush.panelreader.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import io.github.kpourush.panelreader.detect.DETECTOR_VERSION
import io.github.kpourush.panelreader.detect.Grey
import io.github.kpourush.panelreader.detect.PageInfo
import io.github.kpourush.panelreader.detect.PageKind
import io.github.kpourush.panelreader.detect.Pt
import io.github.kpourush.panelreader.detect.Quad
import io.github.kpourush.panelreader.detect.RgbaImage
import io.github.kpourush.panelreader.detect.TEXT_HEIGHT
import io.github.kpourush.panelreader.detect.TextBlock
import io.github.kpourush.panelreader.detect.analysePage
import io.github.kpourush.panelreader.detect.orderPanels
import io.github.kpourush.panelreader.detect.reconcile
import io.github.kpourush.panelreader.detect.rectQuad
import io.github.kpourush.panelreader.detect.shrink
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

fun quadsToJson(qs: List<Quad>): String = JSONArray().apply {
    for (q in qs) put(JSONArray().apply { for (p in q) put(JSONArray().put(p.x).put(p.y)) })
}.toString()

fun quadsFromJson(s: String): List<Quad> {
    val a = JSONArray(s)
    return (0 until a.length()).map { i ->
        val q = a.getJSONArray(i)
        (0 until 4).map { k -> Pt(q.getJSONArray(k).getDouble(0), q.getJSONArray(k).getDouble(1)) }
    }
}

fun textToJson(ts: List<TextBlock>): String = JSONArray().apply {
    for (t in ts) put(JSONArray().put(t.x0).put(t.y0).put(t.x1).put(t.y1).put(t.letter))
}.toString()

fun textFromJson(s: String): List<TextBlock> {
    val a = JSONArray(s)
    return (0 until a.length()).map { i -> val t = a.getJSONArray(i); TextBlock(t.getDouble(0), t.getDouble(1), t.getDouble(2), t.getDouble(3), t.getDouble(4)) }
}

/** Where a page's panels came from. */
enum class Source { OVERRIDE, CACHED, DETECTED, FAILED }

class PagePanels(val quads: List<Quad>, val text: List<TextBlock>, val kind: PageKind?, val source: Source, val error: String? = null)

/** Decode with a power-of-two sample so the long side stays at most `maxLong`. */
fun decodePage(bytes: ByteArray, maxLong: Int): Bitmap? = decode(bytes) { w, h ->
    var sample = 1
    while (max(w, h) / sample > maxLong) sample *= 2
    sample
}

private fun decode(bytes: ByteArray, sample: (Int, Int) -> Int): Bitmap? {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
    if (o.outWidth <= 0) return null
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample(o.outWidth, o.outHeight) })
}

private fun analyse(bytes: ByteArray): PageInfo {
    // Lettering needs the page about TEXT_HEIGHT high, so never decode it smaller than that.
    val bmp = decode(bytes) { _, h -> var n = 1; while (h / (n * 2) >= TEXT_HEIGHT) n *= 2; n } ?: throw IllegalStateException("page image can't be decoded")
    val w = bmp.width; val h = bmp.height
    val g = ByteArray(w * h); val row = IntArray(w)
    for (y in 0 until h) {
        bmp.getPixels(row, 0, w, 0, y, w, 1)
        for (x in 0 until w) { val c = row[x]; g[y * w + x] = ((299 * (c shr 16 and 255) + 587 * (c shr 8 and 255) + 114 * (c and 255) + 500) / 1000).toByte() }
    }
    bmp.recycle()
    val page = Grey(w, h, g)
    fun scaled(s: Double) = shrink(page, (w * min(1.0, s)).roundToInt().coerceAtLeast(1), (h * min(1.0, s)).roundToInt().coerceAtLeast(1))
    val small = scaled(1000.0 / max(w, h))
    val rgba = ByteArray(small.g.size * 4) { i -> if (i % 4 == 3) -1 else small.g[i / 4] }
    return analysePage(RgbaImage(small.w, small.h, rgba), scaled(TEXT_HEIGHT.toDouble() / h))
}

/** The page as the detector wants it: at most 1000 px on the long side, RGBA bytes. */
fun detectorImage(page: Bitmap): RgbaImage {
    val long = max(page.width, page.height)
    val bmp = if (long > 1000) {
        val s = 1000.0 / long
        Bitmap.createScaledBitmap(page, (page.width * s).roundToInt().coerceAtLeast(1), (page.height * s).roundToInt().coerceAtLeast(1), true)
    } else page
    val px = IntArray(bmp.width * bmp.height)
    bmp.getPixels(px, 0, bmp.width, 0, 0, bmp.width, bmp.height)
    val data = ByteArray(px.size * 4)
    for (i in px.indices) {
        val c = px[i]
        data[i * 4] = (c shr 16).toByte(); data[i * 4 + 1] = (c shr 8).toByte(); data[i * 4 + 2] = c.toByte(); data[i * 4 + 3] = -1
    }
    return RgbaImage(bmp.width, bmp.height, data)
}

/** Panel lookup: hand-made fix, then cached detection, then detect now. */
class Panels(private val dao: LibraryDao) {
    private val lock = Mutex()

    suspend fun get(comic: Comic, page: Int, rtl: Boolean, read: (Int) -> ByteArray): PagePanels {
        val fix = dao.override(comic.id, page) ?: return detected(comic, page, rtl, read)
        val hand = quadsFromJson(fix.quads)
        val before = dao.detection(comic.id, page)?.let { quadsFromJson(it.quads) } ?: emptyList()
        val now = detected(comic, page, rtl, read)
        if (fix.version == DETECTOR_VERSION || now.source == Source.FAILED) return PagePanels(hand, now.text, null, Source.OVERRIDE)
        // The detector is newer than this fix: take its edges for the panels both agree on.
        val quads = if (now.kind == PageKind.PANELS || now.kind == PageKind.SPLASH) reconcile(hand, now.quads, before) else hand
        save(comic.id, page, quads)
        return PagePanels(quads, now.text, null, Source.OVERRIDE)
    }

    private suspend fun detected(comic: Comic, page: Int, rtl: Boolean, read: (Int) -> ByteArray): PagePanels = lock.withLock {
        val cached = dao.detection(comic.id, page)
        if (cached != null && cached.version == DETECTOR_VERSION) {
            return PagePanels(orderPanels(quadsFromJson(cached.quads), rtl), textFromJson(cached.text), PageKind.of(cached.kind), Source.CACHED)
        }
        try {
            val det = withContext(Dispatchers.Default) { analyse(read(page)) }
            dao.put(DetectionRow(comic.id, page, DETECTOR_VERSION, det.kind.id, quadsToJson(det.quads), textToJson(det.text)))
            PagePanels(orderPanels(det.quads, rtl), det.text, det.kind, Source.DETECTED)
        } catch (e: Exception) {
            PagePanels(listOf(rectQuad(0.0, 0.0, 1.0, 1.0)), emptyList(), null, Source.FAILED, e.message ?: e.javaClass.simpleName)
        }
    }

    suspend fun save(comicId: String, page: Int, quads: List<Quad>) = dao.put(OverrideRow(comicId, page, quadsToJson(quads), DETECTOR_VERSION))
    suspend fun reset(comicId: String, page: Int) = dao.resetOverride(comicId, page)
}
