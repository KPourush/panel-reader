package io.github.kpourush.panelreader.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import io.github.kpourush.panelreader.detect.DETECTOR_VERSION
import io.github.kpourush.panelreader.detect.PageKind
import io.github.kpourush.panelreader.detect.Pt
import io.github.kpourush.panelreader.detect.Quad
import io.github.kpourush.panelreader.detect.RgbaImage
import io.github.kpourush.panelreader.detect.detectRegions
import io.github.kpourush.panelreader.detect.orderPanels
import io.github.kpourush.panelreader.detect.rectQuad
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import kotlin.math.max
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

/** Where a page's panels came from. */
enum class Source { OVERRIDE, CACHED, DETECTED, FAILED }

class PagePanels(val quads: List<Quad>, val kind: PageKind?, val source: Source, val error: String? = null)

/** Decode with a power-of-two sample so the long side stays at or above `minLong` (and under `maxLong`). */
fun decodePage(bytes: ByteArray, maxLong: Int): Bitmap? {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
    if (o.outWidth <= 0) return null
    var sample = 1
    while (max(o.outWidth, o.outHeight) / sample > maxLong) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
}

/** Panel lookup: hand-made fix, then cached detection, then detect now. */
class Panels(private val dao: LibraryDao) {
    private val lock = Mutex()

    suspend fun get(comic: Comic, page: Int, rtl: Boolean, read: (Int) -> ByteArray): PagePanels {
        dao.override(comic.id, page)?.let { return PagePanels(quadsFromJson(it.quads), null, Source.OVERRIDE) }
        val cached = dao.detection(comic.id, page)
        if (cached != null && cached.version == DETECTOR_VERSION) {
            return PagePanels(orderPanels(quadsFromJson(cached.quads), rtl), PageKind.of(cached.kind), Source.CACHED)
        }
        return lock.withLock {
            try {
                val det = withContext(Dispatchers.Default) {
                    val bmp0 = decodePage(read(page), 2000) ?: throw IllegalStateException("page image can't be decoded")
                    val long = max(bmp0.width, bmp0.height)
                    val bmp = if (long > 1000) {
                        val s = 1000.0 / long
                        Bitmap.createScaledBitmap(bmp0, (bmp0.width * s).roundToInt().coerceAtLeast(1), (bmp0.height * s).roundToInt().coerceAtLeast(1), true)
                    } else bmp0
                    val px = IntArray(bmp.width * bmp.height)
                    bmp.getPixels(px, 0, bmp.width, 0, 0, bmp.width, bmp.height)
                    val data = ByteArray(px.size * 4)
                    for (i in px.indices) {
                        val c = px[i]
                        data[i * 4] = (c shr 16).toByte(); data[i * 4 + 1] = (c shr 8).toByte(); data[i * 4 + 2] = c.toByte(); data[i * 4 + 3] = -1
                    }
                    detectRegions(RgbaImage(bmp.width, bmp.height, data))
                }
                dao.put(DetectionRow(comic.id, page, DETECTOR_VERSION, det.kind.id, quadsToJson(det.quads)))
                PagePanels(orderPanels(det.quads, rtl), det.kind, Source.DETECTED)
            } catch (e: Exception) {
                PagePanels(listOf(rectQuad(0.0, 0.0, 1.0, 1.0)), null, Source.FAILED, e.message ?: e.javaClass.simpleName)
            }
        }
    }

    suspend fun save(comicId: String, page: Int, quads: List<Quad>) = dao.put(OverrideRow(comicId, page, quadsToJson(quads)))
    suspend fun reset(comicId: String, page: Int) = dao.resetOverride(comicId, page)
}
