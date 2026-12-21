package app.braid.mobile.support

import java.io.ByteArrayOutputStream
import java.util.zip.Deflater

/** Os bytes que um servidor RFB manda (RFC 6143), como o x11vnc do box. */
object ScreenBytes {
    val version = "RFB 003.008\n".encodeToByteArray()
    val securityNone = byteArrayOf(1, 1)
    val securityOk = byteArrayOf(0, 0, 0, 0)

    fun u16(value: Int) = byteArrayOf((value shr 8).toByte(), value.toByte())

    fun u32(value: Int) = u16(value shr 16) + u16(value)

    fun serverInit(
        width: Int,
        height: Int,
    ) = u16(width) + u16(height) + ByteArray(16) + u32(4) + "tela".encodeToByteArray()

    fun update(vararg rectangles: ByteArray): ByteArray =
        rectangles.fold(byteArrayOf(0, 0) + u16(rectangles.size)) { all, next ->
            all +
                next
        }

    fun rectangle(
        x: Int,
        y: Int,
        w: Int,
        h: Int,
        encoding: Int,
        data: ByteArray,
    ) = u16(x) + u16(y) + u16(w) + u16(h) + u32(encoding) + data

    /** Um pixel cru de 32 bits (B, G, R, X). */
    fun raw(vararg colors: Int): ByteArray = colors.fold(ByteArray(0)) { all, rgb -> all + cpixel(rgb) + byteArrayOf(0) }

    /** Um pixel comprimido do ZRLE (B, G, R). */
    fun cpixel(rgb: Int) = byteArrayOf(rgb.toByte(), (rgb shr 8).toByte(), (rgb shr 16).toByte())

    /** O zlib de uma conexão: um fluxo só, fechado com `SYNC_FLUSH` a cada retângulo. */
    class Zrle {
        private val deflater = Deflater()

        fun data(tiles: ByteArray): ByteArray {
            deflater.setInput(tiles)
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            do {
                val count = deflater.deflate(buffer, 0, buffer.size, Deflater.SYNC_FLUSH)
                out.write(buffer, 0, count)
            } while (count == buffer.size)
            return u32(out.size()) + out.toByteArray()
        }
    }

    /** A cor ARGB que o app guarda. */
    fun argb(rgb: Int) = rgb or (0xFF shl 24)
}
