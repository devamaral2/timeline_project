package app.braid.mobile.data.computer

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.computer.ComputerRepository
import app.braid.mobile.domain.computer.ControlMessage
import app.braid.mobile.domain.computer.ControlReason
import app.braid.mobile.domain.computer.ControlRequest
import app.braid.mobile.domain.computer.ControlState
import app.braid.mobile.domain.computer.LinkMessage
import app.braid.mobile.domain.computer.PowerState
import app.braid.mobile.domain.computer.ScreenLink
import app.braid.mobile.domain.computer.ScreenState
import app.braid.mobile.domain.computer.UnavailableReason
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import retrofit2.HttpException
import java.io.IOException
import java.util.concurrent.TimeUnit

/** `SCREEN_PROTOCOL` e `SCREEN_TICKET_PROTOCOL_PREFIX` do contrato: o bilhete vai num subprotocolo, nunca no endereço. */
const val SCREEN_PROTOCOL = "binary"
const val SCREEN_TICKET_PROTOCOL_PREFIX = "bilhete."

private const val SCREEN_PATH = "api/computer/screen"
private const val PING_SECONDS = 20L
private const val NORMAL_CLOSURE = 1000

/**
 * O computador pela rede. A conexão da tela vai sempre ao Auth desta instalação ([authBaseUrl]), com um bilhete novo por
 * tentativa. O cliente dela não tem registro nenhum: nem bilhete, nem imagem, nem o que se digita vão para log.
 */
class DefaultComputerRepository(
    private val api: ComputerApi,
    private val auth: ComputerAuthApi,
    private val authBaseUrl: String,
) : ComputerRepository {
    private val sockets =
        OkHttpClient
            .Builder()
            // A tela parada não manda nada: quem percebe a ligação morta é o ping.
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .pingInterval(PING_SECONDS, TimeUnit.SECONDS)
            .followRedirects(false)
            .build()

    override suspend fun screenState(): ScreenState {
        val dto = api.screen()
        return when (dto.state) {
            "ready" -> ScreenState.Ready
            "starting" -> ScreenState.Starting
            "unavailable" -> ScreenState.Unavailable(UnavailableReason.fromCode(dto.reason))
            else -> throw IOException("estado da tela desconhecido")
        }
    }

    override suspend fun wake(retry: Boolean): PowerState {
        val dto = auth.wake(WakeRequestDto(retry = if (retry) true else null))
        return when (dto.state) {
            "waking" -> PowerState.Waking
            "waiting" -> PowerState.Waiting(dto.awake, dto.max)
            "start_failed" -> PowerState.StartFailed
            "running" -> PowerState.Running
            else -> PowerState.Unmanaged
        }
    }

    override suspend fun openScreen(): ScreenLink {
        val response = auth.ticket()
        val ticket = response.body()?.ticket
        if (!response.isSuccessful || ticket == null) throw HttpException(response)
        val cookie = response.headers().values("Set-Cookie").joinToString("; ") { it.substringBefore(';') }
        val request =
            Request
                .Builder()
                .url((if (authBaseUrl.endsWith('/')) authBaseUrl else "$authBaseUrl/") + SCREEN_PATH)
                .header("Sec-WebSocket-Protocol", "$SCREEN_PROTOCOL, $SCREEN_TICKET_PROTOCOL_PREFIX$ticket")
                .apply { if (cookie.isNotEmpty()) header("Cookie", cookie) }
                .build()
        val listener = LinkListener()
        return SocketLink(sockets.newWebSocket(request, listener), listener.messages)
    }

    private class LinkListener : WebSocketListener() {
        val messages = Channel<LinkMessage>(Channel.UNLIMITED)

        override fun onMessage(
            webSocket: WebSocket,
            bytes: ByteString,
        ) {
            messages.trySend(LinkMessage.Screen(bytes.toByteArray()))
        }

        override fun onMessage(
            webSocket: WebSocket,
            text: String,
        ) {
            controlOf(text)?.let { messages.trySend(LinkMessage.Control(it)) }
        }

        override fun onClosing(
            webSocket: WebSocket,
            code: Int,
            reason: String,
        ) {
            webSocket.close(NORMAL_CLOSURE, null)
            messages.close()
        }

        override fun onClosed(
            webSocket: WebSocket,
            code: Int,
            reason: String,
        ) {
            messages.close()
        }

        override fun onFailure(
            webSocket: WebSocket,
            t: Throwable,
            response: Response?,
        ) {
            messages.close()
        }
    }

    private class SocketLink(
        private val socket: WebSocket,
        private val messages: Channel<LinkMessage>,
    ) : ScreenLink {
        override val incoming: ReceiveChannel<LinkMessage> get() = messages

        override fun send(bytes: ByteArray) {
            socket.send(bytes.toByteString())
        }

        override fun send(request: ControlRequest) {
            val json =
                buildJsonObject {
                    when (request) {
                        ControlRequest.Take -> put("type", JsonPrimitive("control.take"))
                        ControlRequest.Release -> put("type", JsonPrimitive("control.release"))
                        is ControlRequest.Resume -> {
                            put("type", JsonPrimitive("control.resume"))
                            put("token", JsonPrimitive(request.token))
                        }
                    }
                }
            socket.send(json.toString())
        }

        override fun close() {
            socket.close(NORMAL_CLOSURE, null)
            messages.close()
        }
    }
}

/** A resposta do box sobre o controle, ou nada quando o texto não é uma. */
internal fun controlOf(text: String): ControlMessage? {
    val dto =
        try {
            BraidJson.decodeFromString<ControlMessageDto>(text)
        } catch (_: IllegalArgumentException) {
            return null
        }
    if (dto.type != "control") return null
    val state = ControlState.entries.firstOrNull { it.code == dto.state } ?: return null
    return ControlMessage(state, ControlReason.entries.firstOrNull { it.code == dto.reason }, dto.token?.takeIf { it.isNotEmpty() })
}
