package io.github.kpourush.panelreader.detect

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import javax.imageio.ImageIO
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Same fixtures and expectations as web/src/detect/detector.test.ts. */
class DetectorTest {
    private val root = File(System.getProperty("fixtures") ?: "../../fixtures")

    private class Fixture(val name: String, val rtl: Boolean, val truthKind: String, val boxes: List<DoubleArray>, val goldenKind: String, val golden: List<Quad>, val img: RgbaImage)

    private fun load(file: File): Fixture {
        val j = JSONObject(file.readText())
        val bi = ImageIO.read(File(root, j.getString("image")))
        val w = bi.width; val h = bi.height
        val argb = bi.getRGB(0, 0, w, h, null, 0, w)
        val data = ByteArray(w * h * 4)
        for (i in argb.indices) {
            val c = argb[i]
            data[i * 4] = (c shr 16).toByte(); data[i * 4 + 1] = (c shr 8).toByte()
            data[i * 4 + 2] = c.toByte(); data[i * 4 + 3] = (c ushr 24).toByte()
        }
        val truth = j.getJSONObject("truth")
        val golden = j.getJSONObject("golden")
        fun arr(a: JSONArray) = DoubleArray(a.length()) { a.getDouble(it) }
        return Fixture(
            j.getString("name"), j.getBoolean("rtl"), truth.getString("kind"),
            (0 until truth.getJSONArray("boxes").length()).map { arr(truth.getJSONArray("boxes").getJSONArray(it)) },
            golden.getString("kind"),
            (0 until golden.getJSONArray("quads").length()).map { qi ->
                val q = golden.getJSONArray("quads").getJSONArray(qi)
                (0 until 4).map { k -> Pt(q.getJSONArray(k).getDouble(0), q.getJSONArray(k).getDouble(1)) }
            },
            RgbaImage(w, h, data),
        )
    }

    private fun iou(q: Quad, b: DoubleArray): Double {
        val a = quadBounds(q)
        val ix = max(0.0, min(a.x1, b[2]) - max(a.x0, b[0]))
        val iy = max(0.0, min(a.y1, b[3]) - max(a.y0, b[1]))
        val inter = ix * iy
        return inter / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b[2] - b[0]) * (b[3] - b[1]) - inter)
    }

    private fun fixtures() = File(root, "expected").listFiles { f -> f.name.endsWith(".json") }!!.sortedBy { it.name }

    @Test
    fun matchesTruthAndWebGolden() {
        val files = fixtures()
        assertTrue("fixtures found in $root", files.size >= 10)
        for (f in files) {
            val fx = load(f)
            val det = detectRegions(fx.img)
            val quads = orderPanels(det.quads, fx.rtl)
            assertEquals("${fx.name} kind", fx.truthKind, det.kind.id)
            assertEquals("${fx.name} kind vs golden", fx.goldenKind, det.kind.id)
            assertEquals("${fx.name} count", fx.boxes.size, quads.size)
            quads.forEachIndexed { i, q -> assertTrue("${fx.name} panel ${i + 1} IoU", iou(q, fx.boxes[i]) > 0.85) }
            assertEquals("${fx.name} golden count", fx.golden.size, quads.size)
            quads.forEachIndexed { i, q ->
                q.forEachIndexed { k, p ->
                    val g = fx.golden[i][k]
                    assertTrue("${fx.name} panel ${i + 1} corner $k: $p vs $g", abs(p.x - g.x) < 1e-9 && abs(p.y - g.y) < 1e-9)
                }
            }
        }
    }

    @Test
    fun cutsBubblesThatBridgeGutters() {
        val fx = load(File(root, "expected/bubbles.json"))
        assertEquals(4, detectRegions(fx.img).quads.size)
        assertEquals(2, detectRegions(fx.img, Params(splitRatio = 0.0, cutScore = 2.0, cutScoreSmall = 2.0, cutScorePage = 2.0, insetScore = 2.0, insetScorePage = 2.0, minTiltRegion = 2.0)).quads.size)
    }

    @Test
    fun findNeckFindsTheMiddleOfAFlatValley() {
        val (pos, ratio) = findNeck(intArrayOf(10, 10, 10, 1, 1, 1, 10, 10, 10), 3)
        assertEquals(4, pos)
        assertEquals(0.1, ratio, 1e-12)
    }

    @Test
    fun normaliseQuadStartsTopLeftClockwise() {
        val q = normaliseQuad(listOf(Pt(1.0, 1.0), Pt(1.0, 0.0), Pt(0.0, 0.0), Pt(0.0, 1.0)))
        assertEquals(Pt(0.0, 0.0), q[0]); assertEquals(Pt(1.0, 0.0), q[1]); assertEquals(Pt(1.0, 1.0), q[2])
    }

    @Test
    fun mangaOrderIsRightToLeft() {
        val a = rectQuad(0.0, 0.0, 0.45, 0.5); val b = rectQuad(0.55, 0.0, 1.0, 0.5); val c = rectQuad(0.0, 0.55, 1.0, 1.0)
        assertEquals(listOf(b, a, c), orderPanels(listOf(a, b, c), rtl = true))
        assertEquals(listOf(a, b, c), orderPanels(listOf(c, b, a), rtl = false))
    }
}
