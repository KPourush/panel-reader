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

/** Same fixtures and expectations as web/src/detect/page.test.ts. */
class PageTest {
    private val root = File(System.getProperty("fixtures") ?: "../../fixtures")

    /** As SCREENS in web/scripts/layouts.ts. */
    private val screens = listOf(Screen(412.0, 915.0, 10.0, 8.0), Screen(915.0, 412.0, 13.0, 8.0), Screen(300.0, 420.0, 13.0, 8.0))

    private fun near(at: String, want: Double, got: Double) = assertTrue("$at: $got instead of $want", abs(want - got) < 1e-9)

    private fun box(j: JSONObject) = Box(j.getDouble("x0"), j.getDouble("y0"), j.getDouble("x1"), j.getDouble("y1"))
    private fun block(j: JSONObject) = TextBlock(j.getDouble("x0"), j.getDouble("y0"), j.getDouble("x1"), j.getDouble("y1"), j.getDouble("letter"))
    private fun <T> JSONArray.all(f: (JSONObject) -> T) = (0 until length()).map { f(getJSONObject(it)) }

    private fun same(at: String, want: Box, got: Box) {
        near("$at x0", want.x0, got.x0); near("$at y0", want.y0, got.y0); near("$at x1", want.x1, got.x1); near("$at y1", want.y1, got.y1)
    }

    private fun sameStops(at: String, want: JSONArray, got: List<Stop>) {
        assertEquals("$at stops", want.length(), got.size)
        got.forEachIndexed { i, s ->
            val w = want.getJSONObject(i); val a = "$at stop $i"
            same("$a view", box(w.getJSONObject("view")), s.view)
            near("$a scale", w.getDouble("scale"), s.scale); near("$a cx", w.getDouble("cx"), s.cx); near("$a cy", w.getDouble("cy"), s.cy)
            assertEquals("$a box", w.isNull("box"), s.box == null)
            s.box?.let { same("$a box", box(w.getJSONObject("box")), it) }
            val text = w.getJSONArray("text")
            assertEquals("$a text", text.length(), s.text.size)
            s.text.forEachIndexed { k, t ->
                same("$a text $k from", box(text.getJSONObject(k).getJSONObject("from")), t.from)
                same("$a text $k to", box(text.getJSONObject(k).getJSONObject("to")), t.to)
            }
        }
    }

    @Test
    fun matchesTheWebOnAllFixtures() {
        val files = File(root, "expected").listFiles { f -> f.name.endsWith(".json") }!!.sortedBy { it.name }
        assertTrue(files.size >= 17)
        for (f in files) {
            val j = JSONObject(f.readText()); val name = j.getString("name")
            val bi = ImageIO.read(File(root, j.getString("image")))
            val argb = bi.getRGB(0, 0, bi.width, bi.height, null, 0, bi.width)
            val data = ByteArray(argb.size * 4)
            argb.forEachIndexed { i, c -> data[i * 4] = (c shr 16).toByte(); data[i * 4 + 1] = (c shr 8).toByte(); data[i * 4 + 2] = c.toByte(); data[i * 4 + 3] = -1 }
            val img = RgbaImage(bi.width, bi.height, data)
            val info = analysePage(img, toGrey(img, jsRound(TEXT_HEIGHT.toDouble() * max(img.width, img.height) / img.height)))
            val want = j.getJSONObject("golden").getJSONObject("reader")
            val quads = want.getJSONArray("quads")
            assertEquals("$name quads", quads.length(), info.quads.size)
            info.quads.forEachIndexed { i, q -> q.forEachIndexed { k, p ->
                near("$name quad $i corner $k x", quads.getJSONArray(i).getJSONArray(k).getDouble(0), p.x)
                near("$name quad $i corner $k y", quads.getJSONArray(i).getJSONArray(k).getDouble(1), p.y)
            } }
            val text = want.getJSONArray("text").all(::block)
            assertEquals("$name text", text.size, info.text.size)
            text.zip(info.text).forEachIndexed { i, (a, b) ->
                same("$name text $i", Box(a.x0, a.y0, a.x1, a.y1), Box(b.x0, b.y0, b.x1, b.y1)); near("$name letter $i", a.letter, b.letter)
            }
            val rtl = j.getBoolean("rtl")
            val panels = orderPanels(info.quads, rtl); val texts = assignText(panels, info.text)
            screens.forEachIndexed { s, screen ->
                val stops = want.getJSONArray("stops").getJSONArray(s)
                panels.forEachIndexed { i, q ->
                    sameStops("$name screen $s panel $i", stops.getJSONArray(i), layoutPanel(quadBounds(q), texts[i], img.width.toDouble(), img.height.toDouble(), screen, rtl))
                }
            }
        }
    }

    @Test
    fun matchesTheWebOnMadeUpLayouts() {
        val cases = JSONArray(File(root, "layouts.json").readText())
        assertTrue(cases.length() >= 80)
        cases.all { it }.forEachIndexed { i, c ->
            val s = c.getJSONObject("screen")
            val screen = Screen(s.getDouble("w"), s.getDouble("h"), s.getDouble("letter"), s.getDouble("gap"))
            sameStops("case $i", c.getJSONArray("stops"), layoutPanel(box(c.getJSONObject("panel")), c.getJSONArray("blocks").all(::block), c.getDouble("W"), c.getDouble("H"), screen, c.getBoolean("rtl")))
        }
    }

    @Test
    fun clearsUpStopsLikeTheWeb() {
        val cases = JSONArray(File(root, "tidy.json").readText())
        assertTrue(cases.length() >= 200)
        fun quads(a: JSONArray): List<Quad> = (0 until a.length()).map { i -> (0 until 4).map { k -> a.getJSONArray(i).getJSONArray(k).let { Pt(it.getDouble(0), it.getDouble(1)) } } }
        fun check(at: String, want: List<Quad>, got: List<Quad>) {
            assertEquals(at, want.size, got.size)
            want.zip(got).forEach { (a, b) -> a.zip(b).forEach { (p, q) -> near("$at x", p.x, q.x); near("$at y", p.y, q.y) } }
        }
        cases.all { it }.forEachIndexed { i, c ->
            // The page as tidyPage in web/scripts/tidy.ts draws it.
            val w = c.getInt("w"); val h = c.getInt("h"); val g = ByteArray(w * h) { -1 }; val areas = c.getJSONArray("areas")
            for (n in 0 until areas.length()) {
                val a = areas.getJSONArray(n)
                for (y in a.getInt(1) until a.getInt(3)) for (x in a.getInt(0) until a.getInt(2)) g[y * w + x] = (if (a.get(4) == "art") 40 + (x * 7 + y * 13) % 150 else a.getInt(4)).toByte()
            }
            val page = Grey(w, h, g); val given = quads(c.getJSONArray("quads")); val text = c.getJSONArray("text").all(::block)
            check("case $i joined", quads(c.getJSONArray("joined")), joinQuiet(page, given, text))
            check("case $i cleared", quads(c.getJSONArray("cleared")), dropRepeats(page, given, text))
        }
    }

    @Test
    fun findsNothingOnBlankPages() {
        for ((w, h, v) in listOf(Triple(200, 300, -1), Triple(1, 1, 0), Triple(3, 2, 127))) {
            assertEquals(emptyList<TextBlock>(), findText(Grey(w, h, ByteArray(w * h) { v.toByte() })))
        }
    }

    @Test
    fun cutsOffTheNeighboursSliver() {
        val g = ByteArray(1000000) { val x = it % 1000; val y = it / 1000; (if (y in 100..599 && x in 100..899 && x !in 600..619) 40 + (x * 7 + y * 13) % 150 else 255).toByte() }
        val a = rectQuad(0.1, 0.1, 0.7, 0.6); val b = rectQuad(0.62, 0.1, 0.9, 0.6)
        assertEquals(0.6, quadBounds(trimPanels(Grey(1000, 1000, g), listOf(a, b))[0]).x1, 1e-9)
        assertEquals(0.7, quadBounds(trimPanels(Grey(1000, 1000, g), listOf(a))[0]).x1, 1e-9)
    }

    @Test
    fun shrinkIsSmooth() {
        val flat = shrink(Grey(300, 200, ByteArray(60000) { 200.toByte() }), 101, 67)
        assertEquals(101, flat.w); assertEquals(67, flat.h)
        assertTrue(flat.g.indices.all { flat.at(it) in 199..200 })
        // One dark column in three: skipping pixels would give stripes, averaging gives an even grey.
        val lines = shrink(Grey(300, 30, ByteArray(9000) { if (it % 3 == 0) 0 else 240.toByte() }), 100, 10)
        assertTrue(lines.g.indices.filter { it % 100 in 1..98 }.all { lines.at(it) in 155..165 })
    }
}
