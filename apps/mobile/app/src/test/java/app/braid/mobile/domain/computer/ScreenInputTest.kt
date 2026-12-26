package app.braid.mobile.domain.computer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O teclado do celular virado em teclas, e os gestos e o zoom sobre a imagem. */
class ScreenInputTest {
    private fun typed(text: String) =
        text
            .codePoints()
            .toArray()
            .toList()
            .mapNotNull(::keyStrokeOf)

    private fun plain(keysym: Int) = KeyStroke(keysym)

    private fun shifted(keysym: Int) = KeyStroke(keysym, shift = true)

    /** O mesmo que o `smoke-image.mjs` digita no box de verdade. */
    @Test
    fun `accents and symbols go as their keysyms, with shift where the box keyboard asks for it`() {
        assertEquals(
            listOf(plain(0x6a), plain(0x6f), plain(0xe3), plain(0x6f), plain(0x2e), plain(0xe9)),
            typed("joão.é"),
        )
        assertEquals(
            listOf(
                shifted(0x53),
                plain(0x33),
                plain(0x6e),
                plain(0x68),
                shifted(0x40),
                plain(0xe7),
                plain(0xe3),
                plain(0x6f),
                shifted(0x21),
            ),
            typed("S3nh@ção!"),
        )
        // As maiúsculas acentuadas e a segunda camada dos pares do mapa de teclado do box.
        assertEquals(listOf(shifted(0xc7), shifted(0xc1), shifted(0xba), shifted(0xb0), shifted(0xa1), shifted(0xa3)), typed("ÇÁº°¡£"))
        assertEquals(listOf(plain(0xaa), plain(0xa7), plain(0xbf), plain(0x20ac)), typed("ª§¿€"))
        assertEquals(plain(0x01000000 + 0x2026), keyStrokeOf(0x2026))
        assertEquals(listOf(plain(Keysym.RETURN), plain(Keysym.TAB)), typed("\n\t"))
        assertNull(keyStrokeOf(0x07))
    }

    @Test
    fun `composing text is typed at once and only the part that changed is erased`() {
        val typing = RemoteTyping()
        val back = plain(Keysym.BACKSPACE)

        // Tecla morta: o acento sozinho e depois a letra acentuada.
        assertEquals(listOf(plain(0xb4)), typing.compose("´"))
        assertEquals(listOf(back, plain(0xe1)), typing.commit("á"))
        // Uma palavra composta letra a letra, confirmada com outra no lugar.
        assertEquals(listOf(plain(0x63)), typing.compose("c"))
        assertEquals(listOf(plain(0x61)), typing.compose("ca"))
        assertEquals(listOf(back, back, plain(0xe7), plain(0xe3), plain(0x6f)), typing.commit("ção"))
        // Confirmado, nada mais é apagado.
        assertEquals(listOf(plain(0x61)), typing.commit("a"))
        typing.compose("x")
        typing.finish()
        assertEquals(listOf(plain(0x79)), typing.compose("y"))
        assertEquals(listOf(back, back, plain(Keysym.DELETE)), typing.delete(2, 1))
    }

    @Test
    fun `the image fits the area, centered, and a point of the area maps back into the screen`() {
        val view = ScreenViewport.of(400f, 800f, 1440, 900)

        assertEquals(400f / 1440, view.scale)
        assertEquals(0f, view.left)
        assertEquals((800f - 250f) / 2, view.top)
        assertEquals(720 to 450, view.toScreen(200f, 400f))
        // Fora da imagem prende na borda.
        assertEquals(0 to 0, view.toScreen(0f, 0f))
        assertEquals(1439 to 899, view.toScreen(400f, 800f))
    }

    @Test
    fun `zoom keeps the point under the fingers and the image never leaves a gap at the edges`() {
        val view = ScreenViewport.of(1440f, 900f, 1440, 900)
        val zoomed = view.zoomed(2f, 100f, 200f)

        assertEquals(100 to 200, zoomed.toScreen(100f, 200f))
        assertEquals(-100f, zoomed.left)
        assertEquals(-200f, zoomed.top)
        assertEquals(MAX_ZOOM, view.zoomed(100f, 0f, 0f).zoom)
        assertEquals(1f, view.zoomed(0.1f, 0f, 0f).zoom)
        // Arrasta até a borda; o que não coube volta como resto.
        val (moved, restX, restY) = zoomed.panned(150f, -50f)
        assertEquals(0f, moved.left)
        assertEquals(-250f, moved.top)
        assertEquals(50f, restX)
        assertEquals(0f, restY)
    }

    private val sent = mutableListOf<Triple<Int, Int, Int>>()

    private fun gestures(controlling: Boolean = true) =
        ScreenGestures(slop = 10f, wheelStep = 50f) { buttons, x, y -> sent += Triple(buttons, x, y) }.also {
            it.viewport = ScreenViewport.of(1440f, 900f, 1440, 900)
            it.controlling = controlling
        }

    @Test
    fun `a tap is a click and a long press is the right button`() {
        val gesture = gestures()
        gesture.down(Finger(10f, 20f))
        gesture.up(Finger(12f, 21f))
        assertEquals(listOf(Triple(0, 12, 21), Triple(1, 12, 21), Triple(0, 12, 21)), sent)

        sent.clear()
        gesture.down(Finger(30f, 40f))
        gesture.longPress()
        gesture.up(Finger(30f, 40f))
        assertEquals(listOf(Triple(0, 30, 40), Triple(4, 30, 40), Triple(0, 30, 40)), sent)
    }

    @Test
    fun `dragging one finger holds the left button from where it started`() {
        val gesture = gestures()
        gesture.down(Finger(100f, 100f))
        gesture.move(listOf(Finger(105f, 100f)))
        assertEquals(emptyList<Triple<Int, Int, Int>>(), sent)

        gesture.move(listOf(Finger(150f, 100f)))
        gesture.move(listOf(Finger(200f, 120f)))
        gesture.up(Finger(200f, 120f))

        assertEquals(listOf(Triple(0, 100, 100), Triple(1, 100, 100), Triple(1, 150, 100), Triple(1, 200, 120), Triple(0, 200, 120)), sent)
    }

    @Test
    fun `two fingers moving together scroll the computer, and lifting one does not click`() {
        val gesture = gestures()
        gesture.down(Finger(100f, 300f))
        gesture.secondDown(Finger(100f, 300f), Finger(200f, 300f))
        gesture.move(listOf(Finger(100f, 240f), Finger(200f, 240f)))
        gesture.oneOfTwoUp()
        gesture.up(Finger(100f, 240f))

        // O dedo subiu 60: um passo de roda para baixo, com o ponteiro entre os dedos.
        assertEquals(listOf(Triple(0, 150, 240), Triple(16, 150, 240), Triple(0, 150, 240)), sent)
    }

    @Test
    fun `pinching zooms without scrolling, and a zoomed image pans before the computer scrolls`() {
        val gesture = gestures()
        gesture.down(Finger(600f, 450f))
        gesture.secondDown(Finger(600f, 450f), Finger(800f, 450f))
        gesture.move(listOf(Finger(500f, 450f), Finger(900f, 450f)))
        assertEquals(2f, gesture.viewport!!.zoom)
        gesture.cancel()

        gesture.down(Finger(600f, 450f))
        gesture.secondDown(Finger(600f, 450f), Finger(800f, 450f))
        val top = gesture.viewport!!.top
        gesture.move(listOf(Finger(600f, 350f), Finger(800f, 350f)))
        assertEquals(top - 100f, gesture.viewport!!.top)
        assertEquals(emptyList<Triple<Int, Int, Int>>(), sent)
    }

    @Test
    fun `without control the fingers only move and zoom the image`() {
        val gesture = gestures(controlling = false)
        gesture.viewport = gesture.viewport!!.zoomed(2f, 0f, 0f)

        gesture.down(Finger(100f, 100f))
        gesture.up(Finger(100f, 100f))
        gesture.down(Finger(100f, 100f))
        gesture.longPress()
        gesture.move(listOf(Finger(60f, 100f)))
        gesture.up(Finger(60f, 100f))
        gesture.down(Finger(100f, 400f))
        gesture.secondDown(Finger(100f, 400f), Finger(200f, 400f))
        gesture.move(listOf(Finger(100f, 1400f), Finger(200f, 1400f)))

        assertEquals(emptyList<Triple<Int, Int, Int>>(), sent)
        assertEquals(-40f, gesture.viewport!!.left)
    }
}
