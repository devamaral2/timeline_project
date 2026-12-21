package app.braid.mobile.domain.computer

import app.braid.mobile.support.ScreenBytes
import app.braid.mobile.support.ScreenBytes.argb
import app.braid.mobile.support.ScreenBytes.cpixel
import app.braid.mobile.support.ScreenBytes.rectangle
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val RED = 0xff0000
private const val GREEN = 0x00ff00
private const val BLUE = 0x0000ff
private const val INK = 0x102030

private const val RAW = 0
private const val COPY_RECT = 1
private const val ZRLE = 16

/** O cliente RFB sobre os bytes que o servidor manda: o aperto de mão, as codificações pedidas e o que ele responde. */
class RfbSessionTest {
    private class Session(
        val sent: List<ByteArray>,
        val screen: RfbFramebuffer?,
        val updates: Int,
        val failure: Exception,
    )

    private fun handshake(
        width: Int,
        height: Int,
    ) = listOf(ScreenBytes.version, ScreenBytes.securityNone, ScreenBytes.securityOk, ScreenBytes.serverInit(width, height))

    /** Entrega os pedaços e fecha: a sessão roda até faltar dado. */
    private fun run(chunks: List<ByteArray>): Session =
        runBlocking {
            val channel = Channel<ByteArray>(Channel.UNLIMITED)
            chunks.forEach { channel.trySend(it) }
            channel.close()
            val sent = mutableListOf<ByteArray>()
            var screen: RfbFramebuffer? = null
            var updates = 0
            val failure =
                try {
                    RfbSession(channel) { sent += it }.run({ screen = it }, { updates++ })
                    error("a sessão não termina sozinha")
                } catch (failure: Exception) {
                    failure
                }
            Session(sent, screen, updates, failure)
        }

    private fun row(
        screen: RfbFramebuffer,
        y: Int,
        from: Int,
        count: Int,
    ) = (from until from + count).map { screen.pixel(it, y) }

    @Test
    fun `the client only sends what the box accepts and keeps one incremental request pending`() {
        val session = run(handshake(4, 2) + ScreenBytes.update(rectangle(0, 0, 1, 1, RAW, ScreenBytes.raw(RED))))

        val expected =
            listOf(
                "RFB 003.008\n".encodeToByteArray(),
                byteArrayOf(1),
                byteArrayOf(1),
                byteArrayOf(0, 0, 0, 0, 32, 24, 0, 1, 0, -1, 0, -1, 0, -1, 16, 8, 0, 0, 0, 0),
                byteArrayOf(2, 0, 0, 3, 0, 0, 0, 16, 0, 0, 0, 1, 0, 0, 0, 0),
                byteArrayOf(3, 0, 0, 0, 0, 0, 0, 4, 0, 2),
                byteArrayOf(3, 1, 0, 0, 0, 0, 0, 4, 0, 2),
            )
        assertEquals(expected.size, session.sent.size)
        expected.zip(session.sent).forEach { (wanted, got) -> assertArrayEquals(wanted, got) }
        assertEquals(1, session.updates)
        assertEquals(argb(RED), session.screen!!.pixel(0, 0))
    }

    @Test
    fun `raw and copy rectangles draw and move the image, overlapping included`() {
        val session =
            run(
                handshake(4, 2) +
                    ScreenBytes.update(rectangle(0, 0, 4, 1, RAW, ScreenBytes.raw(RED, GREEN, BLUE, INK))) +
                    ScreenBytes.update(rectangle(1, 0, 3, 1, COPY_RECT, ScreenBytes.u16(0) + ScreenBytes.u16(0))) +
                    ScreenBytes.update(rectangle(0, 1, 4, 1, COPY_RECT, ScreenBytes.u16(0) + ScreenBytes.u16(0))),
            )
        val screen = session.screen!!

        assertEquals(listOf(RED, RED, GREEN, BLUE).map(::argb), row(screen, 0, 0, 4))
        assertEquals(row(screen, 0, 0, 4), row(screen, 1, 0, 4))
    }

    @Test
    fun `every zrle subencoding decodes, over one zlib stream across rectangles`() {
        val zlib = ScreenBytes.Zrle()
        // Cru, sólido, paleta empacotada de 2 e de 3 cores, repetição simples e com paleta.
        val rawTile = byteArrayOf(0) + cpixel(RED) + cpixel(GREEN) + cpixel(BLUE) + cpixel(INK)
        val solid = byteArrayOf(1) + cpixel(BLUE)
        // Duas cores, um bit por pixel: cada linha num byte.
        val two = byteArrayOf(2) + cpixel(RED) + cpixel(GREEN) + byteArrayOf(0b0100_0000, 0b1000_0000.toByte())
        // Três cores, dois bits por pixel.
        val three = byteArrayOf(3) + cpixel(RED) + cpixel(GREEN) + cpixel(BLUE) + byteArrayOf(0b1001_0000.toByte(), 0b0001_0000)
        val plain = byteArrayOf(128.toByte()) + cpixel(INK) + byteArrayOf(2) + cpixel(RED) + byteArrayOf(0)
        val paletted = byteArrayOf(130.toByte()) + cpixel(GREEN) + cpixel(BLUE) + byteArrayOf(0x80.toByte(), 2, 1)

        val session =
            run(
                handshake(2, 2) +
                    listOf(rawTile, solid, two, three, plain, paletted).map {
                        ScreenBytes.update(rectangle(0, 0, 2, 2, ZRLE, zlib.data(it)))
                    },
            )

        assertEquals(6, session.updates)
        val screen = session.screen!!
        assertEquals(listOf(GREEN, GREEN, GREEN, BLUE).map(::argb), row(screen, 0, 0, 2) + row(screen, 1, 0, 2))
    }

    @Test
    fun `each zrle subencoding paints what it says`() {
        fun paint(tile: ByteArray): List<Int> {
            val session = run(handshake(2, 2) + ScreenBytes.update(rectangle(0, 0, 2, 2, ZRLE, ScreenBytes.Zrle().data(tile))))
            val screen = session.screen!!
            assertEquals(1, session.updates)
            return row(screen, 0, 0, 2) + row(screen, 1, 0, 2)
        }

        assertEquals(
            listOf(RED, GREEN, BLUE, INK).map(::argb),
            paint(byteArrayOf(0) + cpixel(RED) + cpixel(GREEN) + cpixel(BLUE) + cpixel(INK)),
        )
        assertEquals(List(4) { argb(BLUE) }, paint(byteArrayOf(1) + cpixel(BLUE)))
        assertEquals(
            listOf(RED, GREEN, GREEN, RED).map(::argb),
            paint(byteArrayOf(2) + cpixel(RED) + cpixel(GREEN) + byteArrayOf(0b0100_0000, 0b1000_0000.toByte())),
        )
        assertEquals(
            listOf(BLUE, GREEN, RED, GREEN).map(::argb),
            paint(byteArrayOf(3) + cpixel(RED) + cpixel(GREEN) + cpixel(BLUE) + byteArrayOf(0b1001_0000.toByte(), 0b0001_0000)),
        )
        assertEquals(
            listOf(INK, INK, INK, RED).map(::argb),
            paint(byteArrayOf(128.toByte()) + cpixel(INK) + byteArrayOf(2) + cpixel(RED) + byteArrayOf(0)),
        )
        assertEquals(
            listOf(GREEN, GREEN, GREEN, BLUE).map(::argb),
            paint(byteArrayOf(130.toByte()) + cpixel(GREEN) + cpixel(BLUE) + byteArrayOf(0x80.toByte(), 2, 1)),
        )
    }

    @Test
    fun `a rectangle bigger than a tile is read tile by tile, and a long run adds its bytes`() {
        // 70 x 65: quatro blocos (64x64, 6x64, 64x1 e 6x1); o primeiro é uma repetição de 4096 = 16 x 255 + 15 + 1.
        val long = byteArrayOf(128.toByte()) + cpixel(RED) + ByteArray(16) { -1 } + byteArrayOf(15)
        val tiles = long + byteArrayOf(1) + cpixel(GREEN) + byteArrayOf(1) + cpixel(BLUE) + byteArrayOf(1) + cpixel(INK)
        val session = run(handshake(70, 65) + ScreenBytes.update(rectangle(0, 0, 70, 65, ZRLE, ScreenBytes.Zrle().data(tiles))))
        val screen = session.screen!!

        assertEquals(1, session.updates)
        assertEquals(
            listOf(RED, GREEN, BLUE, INK).map(::argb),
            listOf(screen.pixel(63, 63), screen.pixel(69, 0), screen.pixel(0, 64), screen.pixel(69, 64)),
        )
    }

    @Test
    fun `the stream may arrive one byte at a time, with bells and clipboard text in between`() {
        val cutText = byteArrayOf(3, 0, 0, 0) + ScreenBytes.u32(3) + "abc".encodeToByteArray()
        val stream =
            (handshake(2, 1) + byteArrayOf(2) + cutText + ScreenBytes.update(rectangle(0, 0, 2, 1, RAW, ScreenBytes.raw(RED, BLUE))))
                .reduce(ByteArray::plus)

        val session = run(stream.map { byteArrayOf(it) })

        assertEquals(1, session.updates)
        assertEquals(listOf(RED, BLUE).map(::argb), row(session.screen!!, 0, 0, 2))
    }

    @Test
    fun `what the server may not do ends the session`() {
        fun refused(chunks: List<ByteArray>) = assertTrue(run(chunks).failure is RfbException)

        // Só autenticação por senha.
        refused(listOf(ScreenBytes.version, byteArrayOf(1, 2)))
        refused(listOf(ScreenBytes.version, ScreenBytes.securityNone, ScreenBytes.u32(1)))
        refused(handshake(0, 10))
        refused(handshake(2, 2) + byteArrayOf(9))
        refused(handshake(2, 2) + ScreenBytes.update(rectangle(1, 0, 2, 1, RAW, ScreenBytes.raw(RED, RED))))
        refused(handshake(2, 2) + ScreenBytes.update(rectangle(0, 0, 1, 1, 7, ByteArray(0))))
        refused(handshake(2, 2) + ScreenBytes.update(rectangle(0, 0, 1, 1, ZRLE, ScreenBytes.u32(Int.MAX_VALUE))))
    }
}
