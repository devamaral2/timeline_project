package app.braid.mobile.ui.agenda

import org.junit.Assert.assertEquals
import org.junit.Test

/** Onde o carrossel de dias assenta ao soltar um arrasto de borda: as regras do seletor de status sobre a posição fracionária. */
class DayEdgeDragTest {
    private val count = 73_001
    private val center = 36_500

    @Test
    fun `position is the current page plus the offset fraction`() {
        assertEquals(36_500.25f, dayPosition(center, 0.25f), 0.001f)
        assertEquals(36_499.75f, dayPosition(center, -0.25f), 0.001f)
    }

    @Test
    fun `a slow release settles on the nearest day`() {
        assertEquals(center + 1, daySettleTarget(center, 0.6f, 0f, count))
        assertEquals(center, daySettleTarget(center, 0.4f, 0f, count))
        assertEquals(center - 1, daySettleTarget(center, -0.6f, 0f, count))
    }

    @Test
    fun `a fast fling to the left goes to the next day and to the right the previous one`() {
        assertEquals(center + 1, daySettleTarget(center, 0.1f, -0.5f, count))
        assertEquals(center - 1, daySettleTarget(center, -0.1f, 0.5f, count))
    }

    @Test
    fun `the target never leaves the pages`() {
        assertEquals(0, daySettleTarget(0, -0.4f, 0.5f, count))
        assertEquals(count - 1, daySettleTarget(count - 1, 0.4f, -0.5f, count))
    }
}
