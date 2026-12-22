package io.github.kpourush.panelreader.detect

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import javax.imageio.ImageIO
import kotlin.math.abs

class GuidesTest {
    private val g by lazy {
        val bi = ImageIO.read(File(System.getProperty("fixtures") ?: "../../fixtures", "pages/staggered.png"))
        val px = bi.getRGB(0, 0, bi.width, bi.height, null, 0, bi.width)
        findGuides(RgbaImage(bi.width, bi.height, ByteArray(px.size * 4) { i -> (px[i / 4] shr intArrayOf(16, 8, 0, 24)[i % 4]).toByte() }))
    }

    @Test
    fun linesLieOnThePanelBorders() {
        // Borders of the staggered fixture (see web/scripts/pages.ts), 1000 x 1500 px.
        for (x in listOf(30, 970, 60, 510, 960)) assertTrue("x=$x in ${g.xs.map { it.pos }}", g.xs.any { abs(it.pos - x / 1000.0) < 0.006 })
        for (y in listOf(30, 60, 1470)) assertTrue("y=$y in ${g.ys.map { it.pos }}", g.ys.any { abs(it.pos - y / 1500.0) < 0.006 })
    }

    @Test
    fun aRoughDragSnapsToTheBorder() {
        val x = snap(0.50, 0.37, 0.65, g.xs, listOf(0.0, 1.0), 0.02)
        assertTrue("$x", x != null && abs(x - 0.51) < 0.006)
        assertNull(snap(0.25, 0.37, 0.65, emptyList(), listOf(0.0, 1.0), 0.02))
        assertNull("a line elsewhere on the page does not count", snap(0.5, 0.0, 0.2, listOf(Guide(0.5, 0.6, 0.9)), emptyList(), 0.02))
    }

    @Test
    fun tappingAnEmptySpotFindsThePanelThere() {
        val b = quadBounds(panelAt(0.7, 0.5, g, emptyList()))
        assertTrue("$b", abs(b.x0 - 0.51) < 0.02 && abs(b.x1 - 0.96) < 0.02 && abs(b.y0 - 0.36) < 0.02 && abs(b.y1 - 0.657) < 0.02)
    }

    @Test
    fun tappingBelowAPanelFillsTheRestOfThePage() {
        val top = rectQuad(0.05, 0.0, 0.95, 0.3)
        assertEquals(rectQuad(0.0, 0.3, 1.0, 1.0), panelAt(0.5, 0.6, Guides.NONE, listOf(top)))
        // A short line in the art does not cut it, a long one does.
        val g = Guides(emptyList(), listOf(Guide(0.5, 0.4, 0.6), Guide(0.8, 0.1, 0.9)), emptyList())
        assertEquals(rectQuad(0.0, 0.3, 1.0, 0.8), panelAt(0.5, 0.6, g, listOf(top)))
    }

    @Test
    fun aPanelThatIsSplitUpDisappears() {
        val whole = rectQuad(0.0, 0.0, 1.0, 1.0); val top = rectQuad(0.0, 0.0, 1.0, 0.5); val bottom = rectQuad(0.0, 0.5, 1.0, 1.0)
        val one = addPanel(listOf(whole), top)
        assertEquals("an inset keeps the panel under it", listOf(whole, top), one)
        assertEquals(listOf(top, bottom), addPanel(one, bottom))
        assertTrue(openSuggestions(listOf(whole, top), listOf(top, bottom)).isEmpty())
    }
}
