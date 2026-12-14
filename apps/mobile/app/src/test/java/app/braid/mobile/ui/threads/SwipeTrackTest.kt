package app.braid.mobile.ui.threads

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * O trilho do gesto com paradas (spec "Deslizar com paradas"): o encaixe, a resistência e a parada armada. Espelha a função
 * `swipeTrack` do web (`SwipeRow.tsx`), à mão: ela mora em `components/threads`, que o gerador de fixtures não importa. Medidas em
 * dp, com 1 px por dp.
 */
class SwipeTrackTest {
    private val delta = 0.001f

    @Test
    fun `the row follows the finger from end to end before the first stop`() {
        val track = swipeTrack(40f, stops = 1)

        assertEquals(40f, track.offset, delta)
        assertEquals(0, track.stage)
    }

    @Test
    fun `less than 16 dp from a stop the row snaps onto it, and the stop is armed`() {
        val near = swipeTrack(70f, stops = 1)

        assertEquals(84f, near.offset, delta)
        assertEquals(1, near.stage)
        // 16 dp exatos já não encaixa: o ímã é estrito.
        assertEquals(68f, swipeTrack(68f, stops = 1).offset, delta)
        assertEquals(0, swipeTrack(68f, stops = 1).stage)
    }

    @Test
    fun `the stage comes from the snapped distance, not the finger`() {
        assertEquals(1, swipeTrack(69f, stops = 1).stage)
        assertEquals(84f, swipeTrack(99f, stops = 1).offset, delta)
    }

    @Test
    fun `with one stop the row runs 14 dp past it and then moves 0,28 of what the finger moves`() {
        // 98 é a folga (84 + 14); o dedo em 130 está longe do ímã e anda 32 além dela, dos quais a linha mostra só 0,28.
        val past = swipeTrack(130f, stops = 1)

        assertEquals(98f + (130f - 98f) * 0.28f, past.offset, delta)
        assertEquals(1, past.stage)
    }

    @Test
    fun `with two stops the second is at 176 dp and arms only there`() {
        val between = swipeTrack(120f, stops = 2)
        assertEquals(120f, between.offset, delta)
        assertEquals(1, between.stage)

        val second = swipeTrack(165f, stops = 2)
        assertEquals(176f, second.offset, delta)
        assertEquals(2, second.stage)
    }

    @Test
    fun `past the second stop the resistance starts after 14 dp`() {
        val far = swipeTrack(300f, stops = 2)

        assertEquals(190f + (300f - 190f) * 0.28f, far.offset, delta)
        assertEquals(2, far.stage)
    }

    @Test
    fun `the side without an action gives up to 28 dp, 0,22 of the finger, and arms nothing`() {
        assertEquals(11f, swipeTrack(50f, stops = 0).offset, delta)
        assertEquals(28f, swipeTrack(400f, stops = 0).offset, delta)
        assertEquals(0, swipeTrack(400f, stops = 0).stage)
    }

    @Test
    fun `to the left the offset is negative and the stops are the same`() {
        val left = swipeTrack(-90f, stops = 1)

        assertEquals(-84f, left.offset, delta)
        assertEquals(1, left.stage)
        assertEquals(-11f, swipeTrack(-50f, stops = 0).offset, delta)
    }

    @Test
    fun `the distances scale with the density`() {
        val track = swipeTrack(2 * 84f, stops = 1, unit = 2f)

        assertEquals(2 * 84f, track.offset, delta)
        assertEquals(1, track.stage)
        assertEquals(2 * 176f, swipeStopOffset(2, unit = 2f), delta)
    }

    @Test
    fun `releasing on a stop is worth that stop and before the first the row goes back`() {
        assertEquals(0, swipeRelease(stage = 0, stops = 2, flung = false, reachedFling = true))
        assertEquals(1, swipeRelease(stage = 1, stops = 2, flung = false, reachedFling = true))
        assertEquals(2, swipeRelease(stage = 2, stops = 2, flung = false, reachedFling = true))
        assertEquals(0, swipeRelease(stage = 1, stops = 0, flung = false, reachedFling = true))
    }

    @Test
    fun `a fast fling counts only before any stop, and then it is worth the first stop, never the second`() {
        assertEquals(1, swipeRelease(stage = 0, stops = 2, flung = true, reachedFling = true))
        // A parada armada vence: quem arrastou até a segunda e soltou rápido fica na segunda.
        assertEquals(2, swipeRelease(stage = 2, stops = 2, flung = true, reachedFling = true))
        assertEquals(1, swipeRelease(stage = 1, stops = 2, flung = true, reachedFling = true))
        // Um arremesso que mal saiu do lugar é um toque: volta.
        assertEquals(0, swipeRelease(stage = 0, stops = 2, flung = true, reachedFling = false))
        // Do lado sem ação nada vale.
        assertEquals(0, swipeRelease(stage = 0, stops = 0, flung = true, reachedFling = true))
    }
}
