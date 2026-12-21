package app.braid.mobile.domain.computer

import kotlinx.coroutines.channels.ReceiveChannel
import java.util.zip.Inflater

/*
 * O lado do cliente do RFB 3.8 (RFC 6143), só o que o box aceita (`apps/agent-box/src/screen/rfb-filter.ts`): a versão, sem
 * autenticação (quem autentica é o bilhete), o formato de pixel, as codificações, o pedido de imagem, teclado e ponteiro.
 * Qualquer outra mensagem derruba a conexão lá. Pixels de 32 bits, little-endian, com R no bit 16: cada pixel vem como B, G, R.
 */

private const val VERSION = "RFB 003.008\n"
private const val SECURITY_NONE = 1
private const val ENCODING_RAW = 0
private const val ENCODING_COPY_RECT = 1
private const val ENCODING_ZRLE = 16
private const val TILE = 64
private const val OPAQUE = 0xFF shl 24

/** Os tetos do que o servidor diz que vai mandar: nada aloca memória sem fim. */
private const val MAX_SIDE = 4096
private const val MAX_TEXT = 1 shl 20
private const val MAX_COMPRESSED = 32 shl 20

class RfbException(
    message: String,
) : Exception(message)

/** A imagem da tela, em ARGB. Escrita pela thread que decodifica e lida pela que desenha, sempre dentro de [read]. */
class RfbFramebuffer(
    val width: Int,
    val height: Int,
) {
    private val pixels = IntArray(width * height)

    @Synchronized
    fun <T> read(block: (IntArray) -> T): T = block(pixels)

    fun pixel(
        x: Int,
        y: Int,
    ): Int = read { it[y * width + x] }

    @Synchronized
    internal fun fill(
        x: Int,
        y: Int,
        w: Int,
        h: Int,
        color: Int,
    ) {
        for (row in y until y + h) pixels.fill(color, row * width + x, row * width + x + w)
    }

    @Synchronized
    internal fun blit(
        x: Int,
        y: Int,
        w: Int,
        h: Int,
        source: IntArray,
    ) {
        for (row in 0 until h) source.copyInto(pixels, (y + row) * width + x, row * w, row * w + w)
    }

    @Synchronized
    internal fun copy(
        fromX: Int,
        fromY: Int,
        x: Int,
        y: Int,
        w: Int,
        h: Int,
    ) {
        // As linhas na ordem que não pisa no que ainda vai ser lido; dentro da linha o `copyInto` já cuida.
        val rows = if (fromY < y) (h - 1 downTo 0) else (0 until h)
        for (row in rows) {
            val start = (fromY + row) * width + fromX
            pixels.copyInto(pixels, (y + row) * width + x, start, start + w)
        }
    }
}

/** As mensagens do cliente. */
object RfbMessages {
    fun keyInput(
        keysym: Int,
        down: Boolean,
    ): ByteArray = byteArrayOf(4, if (down) 1 else 0, 0, 0) + int32(keysym)

    /** [buttons] é a máscara: 1 esquerdo, 4 direito, 8 e 16 a roda para cima e para baixo, 32 e 64 para os lados. */
    fun pointerInput(
        buttons: Int,
        x: Int,
        y: Int,
    ): ByteArray = byteArrayOf(5, buttons.toByte()) + int16(x) + int16(y)

    fun updateRequest(
        incremental: Boolean,
        width: Int,
        height: Int,
    ): ByteArray = byteArrayOf(3, if (incremental) 1 else 0) + int16(0) + int16(0) + int16(width) + int16(height)

    /** 32 bits, profundidade 24, little-endian, cor verdadeira, R no 16, G no 8, B no 0. */
    fun setPixelFormat(): ByteArray =
        byteArrayOf(0, 0, 0, 0, 32, 24, 0, 1) + int16(255) + int16(255) + int16(255) + byteArrayOf(16, 8, 0, 0, 0, 0)

    fun setEncodings(): ByteArray {
        val encodings = intArrayOf(ENCODING_ZRLE, ENCODING_COPY_RECT, ENCODING_RAW)
        return encodings.fold(byteArrayOf(2, 0) + int16(encodings.size)) { message, encoding -> message + int32(encoding) }
    }

    private fun int16(value: Int) = byteArrayOf((value shr 8).toByte(), value.toByte())

    private fun int32(value: Int) = int16(value shr 16) + int16(value)
}

/** Lê o fluxo na medida de cada campo, juntando os pedaços em que ele chega. */
private class RfbReader(
    private val chunks: ReceiveChannel<ByteArray>,
) {
    private var chunk = ByteArray(0)
    private var at = 0

    suspend fun bytes(count: Int): ByteArray {
        val out = ByteArray(count)
        var filled = 0
        while (filled < count) {
            if (at == chunk.size) {
                chunk = chunks.receive()
                at = 0
            }
            val take = minOf(count - filled, chunk.size - at)
            chunk.copyInto(out, filled, at, at + take)
            at += take
            filled += take
        }
        return out
    }

    suspend fun u8(): Int = bytes(1)[0].toInt() and 0xFF

    suspend fun u16(): Int = (u8() shl 8) or u8()

    suspend fun s32(): Int = (u16() shl 16) or u16()

    suspend fun length(max: Int): Int = s32().also { if (it < 0 || it > max) throw RfbException("tamanho recusado") }
}

/** O zlib do ZRLE: um fluxo só durante a conexão inteira; os dados de cada retângulo continuam o anterior. */
private class ZrleStream {
    private val inflater = Inflater()
    private val buffer = ByteArray(1 shl 16)
    private var filled = 0
    private var at = 0

    fun input(data: ByteArray) {
        inflater.setInput(data)
        filled = 0
        at = 0
    }

    fun byte(): Int {
        if (at == filled) {
            filled = inflater.inflate(buffer)
            at = 0
            if (filled == 0) throw RfbException("ZRLE curto")
        }
        return buffer[at++].toInt() and 0xFF
    }

    /** Um pixel comprimido: B, G, R. */
    fun pixel(): Int {
        val blue = byte()
        val green = byte()
        return OPAQUE or (byte() shl 16) or (green shl 8) or blue
    }

    /** Consome o que sobrou da entrada (o fecho do bloco): o próximo retângulo começa dali. */
    fun drain() {
        if (at != filled) throw RfbException("ZRLE com sobra")
        while (!inflater.needsInput() && !inflater.finished() && !inflater.needsDictionary()) {
            val before = inflater.remaining
            if (inflater.inflate(buffer) > 0) throw RfbException("ZRLE com sobra")
            if (inflater.remaining == before) break
        }
    }

    fun end() = inflater.end()
}

/**
 * Uma conexão RFB: [run] faz o aperto de mão e depois decodifica as atualizações, mantendo sempre um pedido incremental
 * pendente, até [chunks] fechar (e então lança). [send] manda uma mensagem inteira.
 */
class RfbSession(
    private val chunks: ReceiveChannel<ByteArray>,
    private val send: (ByteArray) -> Unit,
) {
    private val reader = RfbReader(chunks)

    suspend fun run(
        onReady: (RfbFramebuffer) -> Unit,
        onUpdate: () -> Unit,
    ) {
        val zrle = ZrleStream()
        try {
            val screen = handshake()
            onReady(screen)
            send(RfbMessages.updateRequest(incremental = false, screen.width, screen.height))
            while (true) {
                when (reader.u8()) {
                    0 -> {
                        update(screen, zrle)
                        onUpdate()
                        send(RfbMessages.updateRequest(incremental = true, screen.width, screen.height))
                    }
                    // O mapa de cores e o sino não valem com cor verdadeira; a área de transferência é descartada.
                    1 -> {
                        reader.bytes(3)
                        reader.bytes(reader.u16() * 6)
                    }
                    2 -> Unit
                    3 -> {
                        reader.bytes(3)
                        val length = reader.s32()
                        // Negativo: a área de transferência estendida, com o tamanho em módulo.
                        val size = if (length < 0) -length else length
                        if (size < 0 || size > MAX_TEXT) throw RfbException("tamanho recusado")
                        reader.bytes(size)
                    }
                    else -> throw RfbException("mensagem RFB desconhecida")
                }
            }
        } finally {
            zrle.end()
        }
    }

    private suspend fun handshake(): RfbFramebuffer {
        if (!reader.bytes(VERSION.length).decodeToString().startsWith("RFB ")) throw RfbException("versao RFB")
        send(VERSION.encodeToByteArray())
        val types = reader.bytes(reader.u8())
        if (types.none { it.toInt() == SECURITY_NONE }) throw RfbException("autenticacao RFB")
        send(byteArrayOf(SECURITY_NONE.toByte()))
        if (reader.s32() != 0) throw RfbException("autenticacao recusada")
        // `ClientInit`: compartilhada, para um espectador não derrubar outro.
        send(byteArrayOf(1))
        val width = reader.u16()
        val height = reader.u16()
        if (width !in 1..MAX_SIDE || height !in 1..MAX_SIDE) throw RfbException("tamanho de tela recusado")
        reader.bytes(16)
        reader.bytes(reader.length(MAX_TEXT))
        send(RfbMessages.setPixelFormat())
        send(RfbMessages.setEncodings())
        return RfbFramebuffer(width, height)
    }

    private suspend fun update(
        screen: RfbFramebuffer,
        zrle: ZrleStream,
    ) {
        reader.u8()
        repeat(reader.u16()) {
            val x = reader.u16()
            val y = reader.u16()
            val w = reader.u16()
            val h = reader.u16()
            val encoding = reader.s32()
            if (x + w > screen.width || y + h > screen.height) throw RfbException("retangulo fora da tela")
            when (encoding) {
                ENCODING_RAW -> screen.blit(x, y, w, h, rawPixels(reader.bytes(w * h * 4)))
                ENCODING_COPY_RECT -> {
                    val fromX = reader.u16()
                    val fromY = reader.u16()
                    if (fromX + w > screen.width || fromY + h > screen.height) throw RfbException("retangulo fora da tela")
                    screen.copy(fromX, fromY, x, y, w, h)
                }
                ENCODING_ZRLE -> {
                    zrle.input(reader.bytes(reader.length(MAX_COMPRESSED)))
                    for (top in y until y + h step TILE) {
                        for (left in x until x + w step TILE) {
                            tile(screen, zrle, left, top, minOf(TILE, x + w - left), minOf(TILE, y + h - top))
                        }
                    }
                    zrle.drain()
                }
                else -> throw RfbException("codificacao nao pedida")
            }
        }
    }

    private fun rawPixels(bytes: ByteArray) =
        IntArray(bytes.size / 4) { index ->
            val at = index * 4
            OPAQUE or
                ((bytes[at + 2].toInt() and 0xFF) shl 16) or
                ((bytes[at + 1].toInt() and 0xFF) shl 8) or
                (bytes[at].toInt() and 0xFF)
        }

    private fun tile(
        screen: RfbFramebuffer,
        zrle: ZrleStream,
        x: Int,
        y: Int,
        w: Int,
        h: Int,
    ) {
        val size = w * h
        val mode = zrle.byte()
        when {
            mode == 0 -> screen.blit(x, y, w, h, IntArray(size) { zrle.pixel() })
            mode == 1 -> screen.fill(x, y, w, h, zrle.pixel())
            mode in 2..16 -> screen.blit(x, y, w, h, packed(zrle, mode, w, h))
            mode == 128 -> {
                val pixels = IntArray(size)
                var at = 0
                while (at < size) at = pixels.run(at, zrle.pixel(), runLength(zrle))
                screen.blit(x, y, w, h, pixels)
            }
            mode >= 130 -> {
                val palette = IntArray(mode - 128) { zrle.pixel() }
                val pixels = IntArray(size)
                var at = 0
                while (at < size) {
                    val entry = zrle.byte()
                    val color = palette.getOrNull(entry and 0x7F) ?: throw RfbException("cor fora da paleta")
                    at = pixels.run(at, color, if (entry >= 128) runLength(zrle) else 1)
                }
                screen.blit(x, y, w, h, pixels)
            }
            else -> throw RfbException("bloco ZRLE desconhecido")
        }
    }

    /** Uma paleta de 2 a 16 cores com 1, 2 ou 4 bits por pixel; cada linha começa num byte novo. */
    private fun packed(
        zrle: ZrleStream,
        colors: Int,
        w: Int,
        h: Int,
    ): IntArray {
        val palette = IntArray(colors) { zrle.pixel() }
        val bits =
            when {
                colors <= 2 -> 1
                colors <= 4 -> 2
                else -> 4
            }
        val pixels = IntArray(w * h)
        for (row in 0 until h) {
            var byte = 0
            var left = 0
            for (column in 0 until w) {
                if (left == 0) {
                    byte = zrle.byte()
                    left = 8
                }
                left -= bits
                val index = (byte shr left) and ((1 shl bits) - 1)
                pixels[row * w + column] = palette.getOrNull(index) ?: throw RfbException("cor fora da paleta")
            }
        }
        return pixels
    }

    private fun IntArray.run(
        at: Int,
        color: Int,
        length: Int,
    ): Int {
        if (at + length > size) throw RfbException("repeticao alem do bloco")
        fill(color, at, at + length)
        return at + length
    }

    private fun runLength(zrle: ZrleStream): Int {
        var length = 1
        do {
            val byte = zrle.byte()
            length += byte
            if (length > TILE * TILE) throw RfbException("repeticao alem do bloco")
        } while (byte == 255)
        return length
    }
}
