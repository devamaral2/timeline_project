package app.braid.mobile.support

import app.braid.mobile.support.ScreenBytes.raw
import app.braid.mobile.support.ScreenBytes.rectangle
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Uma conexão da tela no lugar do box: faz o aperto de mão do RFB, manda a primeira imagem (2 x 1) e guarda o que o app
 * manda. O controle responde o que [onControl] disser.
 */
class FakeScreenServer(
    private val color: Int = 0xff0000,
    private val onControl: (FakeScreenServer, String) -> Unit = { _, _ -> },
) : WebSocketListener() {
    /** O que o app mandou depois do aperto de mão: teclado, ponteiro e pedidos de imagem. */
    val binary = CopyOnWriteArrayList<ByteArray>()
    val texts = CopyOnWriteArrayList<String>()

    @Volatile var socket: WebSocket? = null

    @Volatile var closed = false

    private var step = 0

    val response: MockResponse
        get() = MockResponse().withWebSocketUpgrade(this).setHeader("Sec-WebSocket-Protocol", "binary")

    /** Teclado e ponteiro, sem os pedidos de imagem. */
    val input: List<List<Int>>
        get() = binary.filter { it[0].toInt() == 4 || it[0].toInt() == 5 }.map { message -> message.map { it.toInt() and 0xFF } }

    fun send(text: String) {
        socket?.send(text)
    }

    fun drop() {
        socket?.close(1013, "screen closed")
    }

    private fun WebSocket.bytes(value: ByteArray) {
        send(value.toByteString())
    }

    override fun onOpen(
        webSocket: WebSocket,
        response: Response,
    ) {
        socket = webSocket
        webSocket.bytes(ScreenBytes.version)
    }

    override fun onMessage(
        webSocket: WebSocket,
        bytes: ByteString,
    ) {
        when (step++) {
            0 -> webSocket.bytes(ScreenBytes.securityNone)
            1 -> webSocket.bytes(ScreenBytes.securityOk)
            2 -> webSocket.bytes(ScreenBytes.serverInit(2, 1))
            else -> {
                val message = bytes.toByteArray()
                binary += message
                // Só o primeiro pedido, o da imagem inteira, tem resposta: a tela parada não manda mais nada.
                if (message[0].toInt() == 3 && message[1].toInt() == 0) {
                    webSocket.bytes(ScreenBytes.update(rectangle(0, 0, 2, 1, 0, raw(color, color))))
                }
            }
        }
    }

    override fun onMessage(
        webSocket: WebSocket,
        text: String,
    ) {
        texts += text
        onControl(this, text)
    }

    override fun onClosing(
        webSocket: WebSocket,
        code: Int,
        reason: String,
    ) {
        closed = true
        webSocket.close(1000, null)
    }

    override fun onClosed(
        webSocket: WebSocket,
        code: Int,
        reason: String,
    ) {
        closed = true
    }

    override fun onFailure(
        webSocket: WebSocket,
        t: Throwable,
        response: Response?,
    ) {
        closed = true
    }
}
