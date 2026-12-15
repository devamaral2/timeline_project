package app.braid.mobile.ui.threads

import org.junit.Assert.assertEquals
import org.junit.Test

/** A conta do gesto confirmado: o que a linha deve à tela quando sai da composição antes do fim. */
class UnfinishedSwipeTest {
    private val calls = mutableListOf<String>()
    private val onChange: (String) -> Unit = { calls += "change:$it" }
    private val onLeave: (String) -> Unit = { calls += "leave:$it" }

    @Test
    fun `leaving the screen right after the release delivers change and leave, once`() {
        val swipe = UnfinishedSwipe<String>()
        swipe.begin("done")

        swipe.flush(onChange, onLeave)
        swipe.flush(onChange, onLeave)

        assertEquals(listOf("change:done", "leave:done"), calls)
    }

    @Test
    fun `after the change was delivered only the leave is missing`() {
        val swipe = UnfinishedSwipe<String>()
        swipe.begin("done")
        swipe.change(onChange)

        swipe.flush(onChange, onLeave)

        assertEquals(listOf("change:done", "leave:done"), calls)
    }

    @Test
    fun `a gesture that ended normally owes nothing when the row is disposed`() {
        val swipe = UnfinishedSwipe<String>()
        swipe.begin("done")
        swipe.change(onChange)
        swipe.leave(onLeave)

        swipe.flush(onChange, onLeave)

        assertEquals(listOf("change:done", "leave:done"), calls)
    }

    @Test
    fun `a row that never committed owes nothing`() {
        UnfinishedSwipe<String>().flush(onChange, onLeave)

        assertEquals(emptyList<String>(), calls)
    }

    @Test
    fun `the next gesture starts a new account`() {
        val swipe = UnfinishedSwipe<String>()
        swipe.begin("done")
        swipe.change(onChange)
        swipe.leave(onLeave)
        swipe.begin("cancel")

        swipe.flush(onChange, onLeave)

        assertEquals(listOf("change:done", "leave:done", "change:cancel", "leave:cancel"), calls)
    }
}
