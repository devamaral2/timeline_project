package app.braid.mobile.ui.chat

import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.pendingLabelOf
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.dayKeyOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import java.util.UUID

/**
 * O que a conversa da tela guarda: o id dela, a rota ([ChatAgent] nulo é o assistente da agenda) e o modelo que o servidor
 * gravou nela (ausente no Hermes, e quando o pedido foi sem escolha).
 */
internal class FixedConversation(
    val id: String,
    val mode: ChatAgent?,
    val model: ModelSelection?,
)

/**
 * A conversa da tela, quando ela é com o modelo de um computador da pessoa (ADR 0093): o id dela e o modelo do último turno.
 * Ela continua nele; trocar para um modelo da lista começa outra conversa.
 */
internal class LocalConversation(
    val id: String,
    val machineId: String,
    val modelId: String,
    val name: String,
)

internal fun newMessageId(): String = UUID.randomUUID().toString()

/**
 * O estado que as peças do chat dividem: o [ChatUiState] que a tela lê e o que o chat guarda por fora dele (a sessão, o
 * que está sendo acompanhado, a conversa fixada). Quem muda o estado passa por [commit], que também acompanha o robô.
 */
internal class ChatStore(
    scope: CoroutineScope,
    val models: ModelSelector,
    clock: AppClock,
) {
    val mutableState = MutableStateFlow(ChatUiState(todayKey = dayKeyOf(clock.now()), model = models.state.value))

    val mutableEntitiesChanged = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    var userId: String? = null

    /** O app está à vista: em segundo plano o acompanhamento do pedido espera, como o das outras telas. */
    val visible = MutableStateFlow(true)

    /** O id da conversa (a tarefa `chat` que a API devolve em toda mensagem): toda mensagem seguinte o manda como `sessionId`. */
    var sessionId: String? = null

    /** As mensagens (ids) cujo pedido o chat está acompanhando agora: a enviada e as recuperadas ao abrir. */
    val following = mutableSetOf<String>()

    /** O último envio com a janela livre escrita na frente: o que saiu e o que a pessoa tinha digitado. */
    var windowDraft: Pair<String, String>? = null

    /** O que a pessoa digitou para a mensagem [sent]: sem a janela livre que o chat pôs na frente. */
    fun typedAs(sent: String): String = windowDraft?.takeIf { it.first == sent }?.second ?: sent

    /**
     * A conversa da tela e o modelo que o servidor gravou nela. O seletor mostra esse modelo (ou o padrão da pessoa, numa
     * conversa sem escolha) e trocar o modelo numa conversa a muda dali em diante, sem mexer no padrão da pessoa.
     */
    var fixed: FixedConversation? = null

    /** A conversa da tela com o modelo de um computador (a que continua pelo app), ou nula. */
    var local: LocalConversation? = null

    var recovering = false
    val deferred = mutableListOf<() -> Unit>()

    /** Conta as conversas novas: um envio que volta depois de um "+" já não é o da tela e só é acompanhado por trás. */
    var epoch = 0

    /** A conversa que está sendo lida para abrir no chat: enquanto isso, o que roda em outro lugar não entra na tela. */
    var openingId: String? = null

    /** As conversas deixadas que o chat acompanha por trás (ids da API), só para atualizar a agenda. */
    val background = mutableSetOf<String>()

    /** Chamado depois de cada mudança do estado: o chat liga a escuta quando dá. */
    var onCommitted: () -> Unit = {}

    private val bot = ChatBotMood(scope) { mutableState.value = withBot(mutableState.value) }

    fun withBot(state: ChatUiState): ChatUiState = bot.withBot(state)

    /** Aplica a mudança e acompanha o robô do botão: pensa enquanto há pedido e mostra o desfecho por um instante. */
    fun commit(change: (ChatUiState) -> ChatUiState) {
        val after = change(mutableState.value)
        bot.track(after)
        // A escolha de modelo vem sempre do seletor: uma mudança dela que chegou durante esta não se perde.
        mutableState.value = withBot(after).copy(model = models.state.value)
        onCommitted()
    }

    /** A conversa fixada, se a mensagem de [mode] a continua (a mesma conversa na mesma rota); senão ela abre outra, com o seletor. */
    fun fixedFor(mode: ChatAgent?): FixedConversation? = fixed?.takeIf { it.id == sessionId && it.mode == mode }

    /**
     * A conversa da tela e o modelo que o servidor guardou nela: o seletor passa a mostrá-lo (ou o padrão, sem escolha), e o
     * pedido seguinte da mesma conversa o atualiza se a pessoa trocou o modelo. Nunca mexe no padrão da pessoa.
     */
    fun rememberConversation(
        id: String,
        mode: ChatAgent?,
        model: ModelSelection?,
    ) {
        val current = fixed
        // Um pedido sem modelo na mesma conversa e na mesma rota não diz nada de novo sobre ela.
        if (current?.id == id && mode == current.mode && model == null) {
            commit { it.copy(taskId = id) }
            return
        }
        fixed = FixedConversation(id, mode, model)
        // O seletor primeiro: o estado da tela copia o dele a cada mudança.
        models.showConversation(model)
        if (current?.id == id) {
            commit { it.copy(taskId = id, conversationModel = model) }
        } else {
            commit { it.copy(taskId = id, conversationModel = model, conversationRoute = ConversationRoute(mode)) }
        }
    }

    /** "Falando com Sonnet 5.5": a escolha é a do pedido; sem ela (um pedido antigo), a atual. */
    fun pendingLabel(
        agent: ChatAgent,
        request: AgentRequest,
    ): String {
        val model = models.state.value
        return pendingLabelOf(agent, request.model ?: model.selection, model.options, request.local)
    }

    fun upsertTurn(
        turns: List<ChatTurn>,
        next: ChatTurn,
    ): List<ChatTurn> = if (turns.any { it.id == next.id }) turns.map { if (it.id == next.id) next else it } else turns + next
}
