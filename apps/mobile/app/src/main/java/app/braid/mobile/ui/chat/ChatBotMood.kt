package app.braid.mobile.ui.chat

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val BOT_DONE_MS = 2_400L
private const val BOT_ERROR_MS = 2_600L

/**
 * O robô do botão: pensa enquanto há pedido e mostra o desfecho (feito ou erro) por um instante. [settled] avisa que o
 * desfecho acabou e o robô voltou a ficar parado, para o estado da tela o refletir.
 */
internal class ChatBotMood(
    private val scope: CoroutineScope,
    private val settled: () -> Unit,
) {
    private var thinking = false
    private var timer: Job? = null

    /** O robô sem a voz: [ChatUiState.bot] é este, ou "ouvindo" enquanto o microfone está aberto. */
    private var base = BotState.Idle

    /** Acompanha o estado que vai valer: pensa com um pedido pendente e, ao fim dele, mostra o desfecho por um instante. */
    fun track(after: ChatUiState) {
        if (after.pending != null) {
            thinking = true
            timer?.cancel()
            base = BotState.Thinking
        } else if (thinking) {
            thinking = false
            val failed = after.messages.lastOrNull() is ChatMessage.Error
            base = if (failed) BotState.Error else BotState.Done
            timer?.cancel()
            timer =
                scope.launch {
                    delay(if (failed) BOT_ERROR_MS else BOT_DONE_MS)
                    base = BotState.Idle
                    settled()
                }
        }
    }

    fun withBot(state: ChatUiState): ChatUiState = state.copy(bot = if (state.voice.listening) BotState.Listening else base)
}
