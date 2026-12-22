package io.github.kpourush.panelreader.detect

import org.junit.Assert.assertEquals
import org.junit.Test

class ReconcileTest {
    private val top = rectQuad(0.05, 0.05, 0.95, 0.45)
    private val bottom = rectQuad(0.05, 0.5, 0.95, 0.95)
    private val roughTop = rectQuad(0.07, 0.04, 0.96, 0.46)
    private val whole = listOf(rectQuad(0.0, 0.0, 1.0, 1.0))

    @Test
    fun aRoughFixGetsTheDetectedEdges() = assertEquals(listOf(top, bottom), reconcile(listOf(roughTop, bottom), listOf(top, bottom), whole))

    @Test
    fun theReadersOrderStays() = assertEquals(listOf(bottom, top), reconcile(listOf(bottom, roughTop), listOf(top, bottom), whole))

    @Test
    fun panelsDetectionDoesNotFindStay() {
        val left = rectQuad(0.05, 0.05, 0.5, 0.45)
        assertEquals(listOf(left, bottom), reconcile(listOf(left, bottom), listOf(top, bottom), whole))
        assertEquals(listOf(left), reconcile(listOf(left), whole, whole))
    }

    @Test
    fun aDeliberateChangeIsNotUndone() = assertEquals(listOf(roughTop), reconcile(listOf(roughTop), listOf(top, bottom), listOf(top, bottom)))

    @Test
    fun aSlantedPanelIsNotSquaredOff() {
        val slanted = listOf(Pt(0.05, 0.05), Pt(0.95, 0.05), Pt(0.95, 0.35), Pt(0.05, 0.45))
        assertEquals(listOf(slanted), reconcile(listOf(slanted), listOf(top), whole))
    }
}
