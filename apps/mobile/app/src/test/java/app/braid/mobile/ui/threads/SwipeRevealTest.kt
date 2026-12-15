package app.braid.mobile.ui.threads

import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import org.junit.Test

/** A linha aberta segue a lista que rola; as outras não mexem no retângulo dela. */
class SwipeRevealTest {
    private val opened = Rect(0f, 100f, 400f, 180f)
    private val scrolled = Rect(0f, 40f, 400f, 120f)

    @Test
    fun `the open row keeps its bounds current while the list scrolls`() {
        val reveal = SwipeReveal()
        reveal.open("a", opened)

        reveal.track("a", scrolled)

        assertEquals(scrolled, reveal.openBounds)
    }

    @Test
    fun `another row moving does not change the open row bounds`() {
        val reveal = SwipeReveal()
        reveal.open("a", opened)

        reveal.track("b", scrolled)

        assertEquals(opened, reveal.openBounds)
    }

    @Test
    fun `a closed reveal ignores tracking`() {
        val reveal = SwipeReveal()

        reveal.track("a", scrolled)

        assertEquals(Rect.Zero, reveal.openBounds)
    }
}
