package app.braid.mobile.ui.chat

import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.LOCAL_MODEL_PROGRAM
import app.braid.mobile.domain.chat.ReplyTexts
import app.braid.mobile.domain.chat.STEPS_PENDING_LABEL
import app.braid.mobile.domain.chat.chatFailureText
import app.braid.mobile.domain.chat.toggledReviewChoice
import app.braid.mobile.domain.externalwrite.continuationTurnId
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.localTargetByName
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.RequestTurn
import app.braid.mobile.domain.request.asTurn
import app.braid.mobile.domain.request.conversationTurns
import app.braid.mobile.domain.request.endCode
import app.braid.mobile.domain.request.explainedByServer
import app.braid.mobile.domain.request.isTurnAnswered
import app.braid.mobile.domain.request.isTurnRunning
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.ui.externalwrite.ExternalWritesState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** O que a aba "Processo" diz do turno que continuou depois da decisão: o texto dele é do produto. */
private const val CONTINUATION_REQUEST_TEXT = "Depois da sua decisão"

/**
 * A conversa que a tela mostra, de ponta a ponta: deixá-la (o "+"), abrir uma que já existe (o detalhe da tarefa, a faixa
 * "Em andamento"), dizer qual é o modelo dela e recuperar, ao abrir o chat, as conversas que ainda rodam.
 */
internal class ChatConversations(
    private val store: ChatStore,
    private val follower: ChatFollower,
    private val repository: ChatRepository,
    private val machines: MachinesRepository,
    private val scope: CoroutineScope,
    private val polling: ChatPolling,
    /** A conversa saiu da tela: quem guarda algo dela por fora do [ChatUiState] o larga. */
    private val onReset: () -> Unit,
) {
    private val mutableState = store.mutableState
    private val following = store.following
    private val deferred = store.deferred
    private val background = store.background
    private val userId get() = store.userId
    private var sessionId by store::sessionId
    private var epoch by store::epoch
    private var openingId by store::openingId
    private var fixed by store::fixed
    private var local by store::local
    private var recovering by store::recovering

    /** Da conversa da tela, a execução de cada turno (`RequestTurn.runId` para o `id`): o pedido sobre a conversa já aberta acha o turno sem reler. */
    private val turnOfRun = mutableMapOf<String, String>()
    private var openNonce = 0

    /**
     * Abre no chat uma conversa que já existe (a tarefa `chat`, pelo "Continuar de onde parou" do detalhe): lê os turnos e
     * os mostra em ordem, no modo que a conversa fixou, de modo que a próxima mensagem é mais um turno dela. Um turno em
     * andamento é acompanhado como um recém-enviado. A conversa que estava na tela, se rodava, segue por trás.
     * A rota do primeiro turno decide o modo (a conversa antiga de rota `hermes` abre como a do assistente, sem modo).
     * Sem a conversa, o chat avisa e fica como estava.
     *
     * [runId] (spec 364, ticket 367) é a execução da thread que o chat leva ao turno dela (rolado e destacado pela tela, uma
     * vez) e [focus] põe o foco no campo. A API entrega os turnos mais recentes da conversa (até o teto do detalhe) e não tem
     * paginação para trás: a execução que não está entre eles abre a conversa no fim, sem erro. Sem nenhum dos dois, abre no fim.
     */
    fun openConversation(
        id: String,
        runId: String? = null,
        focus: Boolean = false,
    ) {
        if (userId == null) return
        val wantsTarget = runId != null || focus
        // Já está na tela: não há o que carregar, mas o pedido de turno e de foco vale.
        if (sessionId == id) {
            if (wantsTarget) requestOpenTarget(runId, focus)
            return
        }
        val sent = epoch
        openingId = id
        scope.launch {
            if (load(id, sent) && wantsTarget) requestOpenTarget(runId, focus)
        }
    }

    /** Lê a conversa e a põe na tela; `false` quando a leitura falhou (com o aviso) ou a tela já é de outra. */
    private suspend fun load(
        id: String,
        sent: Int,
    ): Boolean {
        val view =
            try {
                repository.request(id)
            } catch (failure: ChatRequestException) {
                if (epoch != sent || openingId != id) return false
                openingId = null
                val code =
                    if (failure.failure ==
                        ChatFailureCode.SessionExpired
                    ) {
                        failure.failure
                    } else {
                        ChatFailureCode.ConnectionFailed
                    }
                store.commit {
                    it.copy(
                        messages =
                            it.messages +
                                ChatMessage.Error(
                                    "open-$id-error",
                                    chatFailureText(code),
                                    "",
                                    id,
                                    reuseMessageId = false,
                                    failureCode = code,
                                ),
                    )
                }
                return false
            }
        // A conversa com o modelo de um computador ligado continua daqui, nesse computador e nesse modelo (ADR 0093). A leitura dos
        // computadores fica antes da guarda abaixo, que vale para as duas.
        val target = continuableTarget(view)
        // Outro "+" ou outra conversa pedida no meio da leitura: esta já não é a da tela.
        if (epoch != sent || openingId != id) return false
        leaveScreen()
        // A conversa que o chat acompanhava por trás passa a ser a da tela.
        background -= id
        mutableState.update { it.copy(others = it.others.filter { other -> other.id != id }) }
        sessionId = id
        showConversation(id, view, target)
        return true
    }

    /**
     * O modelo em que a conversa local continua: o do último turno, pronto no computador ligado que a guarda (`continuableTarget`
     * do web); nulo quando ela só se lê (outro programa, computador desconhecido ou desligado, modelo que já não está pronto).
     */
    private suspend fun continuableTarget(view: AgentRequest): LocalModelChoice? {
        if (view.conversationTurns().firstOrNull()?.route != RequestRoute.Local) return null
        val machine = view.localMachine?.takeIf { view.local?.program == LOCAL_MODEL_PROGRAM && it.online } ?: return null
        return try {
            localTargetByName(machines.list().machines, machine.id, view.local?.model)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }

    /**
     * A pergunta já tinha sido respondida (409): a tentativa [messageId] sai, a conversa [id] é lida de novo, com o que foi
     * respondido, e o chat diz o que aconteceu.
     */
    fun reloadAnswered(
        messageId: String,
        id: String,
    ) {
        following -= messageId
        store.commit {
            it.copy(
                pending = if (it.pending?.id == messageId) null else it.pending,
                messages = it.messages.filter { message -> message.id != messageId },
            )
        }
        val sent = epoch
        openingId = id
        scope.launch {
            load(id, sent)
            if (sessionId != id) return@launch
            val notice =
                ChatMessage.Error(
                    "$messageId-error",
                    ReplyTexts.ANSWERED,
                    "",
                    messageId,
                    reuseMessageId = false,
                    failureCode = ChatFailureCode.Conflict,
                )
            store.commit { it.copy(messages = it.messages + notice) }
        }
    }

    /** O turno da execução [runId] (o `clientMessageId` dele), ou nulo quando ela não está entre os turnos lidos. */
    private fun requestOpenTarget(
        runId: String?,
        focus: Boolean,
    ) {
        openNonce += 1
        val nonce = openNonce
        store.commit { it.copy(openTarget = ChatOpenTarget(runId?.let(turnOfRun::get), focus, nonce)) }
    }

    /** A tela cumpriu o pedido de turno e de foco: tira-o, para o destaque e o foco valerem uma vez só. */
    fun consumeOpenTarget() {
        store.commit { it.copy(openTarget = null) }
    }

    /** Põe na tela os turnos da conversa [view]: a pessoa e a resposta de cada um, o rastro de cada turno e o modo dela. */
    fun showConversation(
        id: String,
        view: AgentRequest,
        target: LocalModelChoice? = null,
    ) {
        val turns = view.conversationTurns()
        turnOfRun.clear()
        for (turn in turns) turn.runId?.let { turnOfRun[it] = turn.id }
        val mode = turns.firstOrNull()?.let { ChatAgent.of(it.route) }
        val opened = turns.flatMap { turnMessages(view, it) }
        val tail = turns.lastOrNull()?.takeIf { isTurnRunning(it.status, it.message) }
        // O chat local só se lê: a rota do primeiro turno é a da conversa inteira, e não é um modo em que se escreve.
        val local = mode == ChatAgent.Local
        val shownMode = if (local) null else mode
        fixed = FixedConversation(id, shownMode, view.model)
        store.local = target?.let { LocalConversation(id, it.machineId, it.modelId, it.name) }
        // O seletor mostra o modelo da conversa aberta (ou o padrão, numa conversa sem escolha); o do computador vem depois,
        // porque mostrar a conversa volta o seletor ao modelo da lista.
        store.models.showConversation(view.model)
        if (target != null) store.models.chooseLocal(target)
        store.commit {
            it.copy(
                messages = opened,
                // A conversa relida diz o que ainda aguarda.
                activations = emptyMap(),
                turns = turns.map(::chatTurnOf),
                agentMode = shownMode,
                taskId = id,
                conversation =
                    OpenedConversation(
                        id,
                        view.title,
                        view.model,
                        local,
                        view.local,
                        machine = if (target != null) view.localMachine?.let { ConversationMachine(it.id, it.name) } else null,
                    ),
                conversationModel = view.model,
                conversationRoute = ConversationRoute(shownMode),
                review = view.reviewChoice,
                // Um turno em andamento segue como um recém-enviado: o passo vai na linha de status.
                pending = tail?.let { open -> pendingOf(view, open, id) },
            )
        }
        openingId = null
        if (tail != null) follow(view, tail, id)
    }

    /**
     * As falas de um turno lido do servidor. O turno que continuou a conversa depois da decisão nos pedidos de aprovação
     * (`continuation`) não tem a da pessoa: o texto dele é do produto, e não há o que reenviar.
     */
    private fun turnMessages(
        view: AgentRequest,
        turn: RequestTurn,
    ): List<ChatMessage> {
        val agent = ChatAgent.of(turn.route)
        val open = isTurnRunning(turn.status, turn.message)
        // A resposta do agente, ou a pergunta em que ele parou (a vez é da pessoa).
        val success = isTurnAnswered(turn.status, turn.message)
        val code = if (open || success) null else ChatFailureCode.fromCode(endCode(turn.status) ?: turn.errorCode)
        val stopped = code == ChatFailureCode.Cancelled || code == ChatFailureCode.Interrupted
        val messages = mutableListOf<ChatMessage>()
        if (!turn.continuation) {
            messages += ChatMessage.User(turn.id, turn.text, failed = code != null && !stopped, answerTo = turn.answerTo)
        }
        if (agent == null) messages += ChatMessage.Process("${turn.id}-process", view.asTurn(turn))
        if (success && agent != null) {
            messages +=
                ChatMessage.Assistant(
                    "${turn.id}-answer",
                    turn.message.orEmpty(),
                    model = answererOf(turn.answeredBy, view.model),
                    project = view.project,
                    local = view.local.takeIf { turn.route == RequestRoute.Local },
                    scheduledTasks = turn.scheduledTasks,
                    runId = turn.runId,
                )
        }
        if (code != null) {
            val agentOff = agent != null && turn.errorCode == "unavailable"
            // No modelo do computador (ADR 0093) o motivo vem escrito pelo app, na mensagem do turno.
            val computerReason = turn.route == RequestRoute.Local && !turn.message.isNullOrBlank()
            val notice = if (agentOff || computerReason || explainedByServer(turn.errorCode)) turn.message else null
            messages +=
                ChatMessage.Error(
                    "${turn.id}-error",
                    notice ?: chatFailureText(code),
                    if (turn.continuation) "" else turn.text,
                    turn.id,
                    reuseMessageId = false,
                    failureCode = code,
                )
        }
        return messages
    }

    /** O que a aba "Processo" mostra de um turno lido do servidor. */
    private fun chatTurnOf(turn: RequestTurn) =
        ChatTurn(
            turn.id,
            if (turn.continuation) CONTINUATION_REQUEST_TEXT else turn.text,
            ChatAgent.of(turn.route)?.route ?: RequestRoute.Steps,
            isTurnRunning(turn.status, turn.message),
            turn.trace,
            turn.cache,
        )

    /**
     * Decididos os pedidos de aprovação da execução [askingRunId] (ADR 0095), o worker abre um turno que continua a
     * conversa: o chat o espera e o mostra. Só com a conversa na tela, e depois do turno que estiver andando.
     */
    fun followContinuation(askingRunId: String) {
        val conversationId = sessionId ?: return
        val id = continuationTurnId(askingRunId)
        val sent = epoch

        fun shown() = id in following || mutableState.value.messages.any { it.id.startsWith("$id-") }

        fun wanted() = epoch == sent && sessionId == conversationId && !shown()
        scope.launch {
            var waited = 0L
            while (wanted() && waited < polling.continuationTimeoutMs) {
                store.visible.first { it }
                if (mutableState.value.pending != null) {
                    waited = 0
                } else {
                    val view =
                        try {
                            repository.request(conversationId)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: ChatRequestException) {
                            // Sem a leitura, tenta de novo até o prazo.
                            null
                        }
                    val turn = view?.turns?.firstOrNull { it.id == id }
                    if (turn != null && wanted() && mutableState.value.pending == null) {
                        showContinuation(view, turn, conversationId, askingRunId)
                        return@launch
                    }
                }
                delay(polling.intervalMs)
                waited += polling.intervalMs
            }
        }
    }

    private fun showContinuation(
        view: AgentRequest,
        turn: RequestTurn,
        conversationId: String,
        askingRunId: String,
    ) {
        turn.runId?.let { turnOfRun[it] = turn.id }
        // A escrita aprovada saiu depois que o turno que a pediu acabou: o rastro dele se relê junto.
        val asking = view.turns?.firstOrNull { it.runId == askingRunId }
        val running = isTurnRunning(turn.status, turn.message)
        store.commit {
            val known = if (asking == null) it.turns else store.upsertTurn(it.turns, chatTurnOf(asking))
            it.copy(
                messages = it.messages + turnMessages(view, turn),
                turns = store.upsertTurn(known, chatTurnOf(turn)),
                pending = if (running) pendingOf(view, turn, conversationId) else it.pending,
            )
        }
        if (running) follow(view, turn, conversationId) else store.mutableEntitiesChanged.tryEmit(Unit)
    }

    private fun pendingOf(
        view: AgentRequest,
        turn: RequestTurn,
        conversationId: String,
    ) = ChatPending(
        turn.id,
        ChatAgent.of(turn.route)?.let { store.pendingLabel(it, view) } ?: STEPS_PENDING_LABEL,
        conversationId,
    )

    /** Um turno em andamento segue como um recém-enviado. */
    private fun follow(
        view: AgentRequest,
        turn: RequestTurn,
        conversationId: String,
    ) {
        following += turn.id
        follower.applyView(turn.id, view.asTurn(turn))
        scope.launch { follower.followRequest(turn.id, conversationId) }
    }

    /** Um toque nos ícones de situação: a escolha nova já aparece e a gravação desfaz se falhar (ver [ChatViewModel.toggleReview]). */
    fun toggleReview(tapped: TaskSituation) {
        val id = sessionId ?: return
        val before = mutableState.value.review ?: return
        if (mutableState.value.savingReview) return
        store.commit { it.copy(review = toggledReviewChoice(before, tapped), savingReview = true) }
        scope.launch {
            try {
                repository.setReviewChoice(id, toggledReviewChoice(before, tapped))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: ChatRequestException) {
                if (sessionId == id) store.commit { it.copy(review = before) }
            } finally {
                if (sessionId == id) store.commit { it.copy(savingReview = false) }
            }
        }
    }

    /** Deixa a conversa da tela: limpa tudo e entrega ao acompanhamento de fundo as conversas que ainda rodavam. */
    fun leaveScreen() {
        val leaving = leavingConversations()
        reset()
        for ((requestId, title) in leaving) follower.watchInBackground(requestId, title)
    }

    /** As conversas (id da API e título) que a tela deixa com um turno ainda rodando. */
    fun leavingConversations(): Map<String, String> {
        val current = mutableState.value
        if (current.pending == null && following.isEmpty()) return emptyMap()
        val leaving = linkedMapOf<String, String>()
        val opened = current.conversation?.takeIf { it.id == sessionId }
        val title = opened?.title ?: (current.messages.firstOrNull { it is ChatMessage.User } as? ChatMessage.User)?.text.orEmpty()
        sessionId?.let { leaving[it] = title }
        current.pending?.requestId?.let { leaving[it] = title }
        return leaving
    }

    fun reset() {
        epoch += 1
        deferred.clear()
        following.clear()
        sessionId = null
        openingId = null
        fixed = null
        local = null
        onReset()
        // O seletor volta ao padrão da pessoa: o modelo da conversa que saiu não vai para a próxima.
        store.models.reset()
        turnOfRun.clear()
        store.commit {
            it.copy(
                openTarget = null,
                messages = emptyList(),
                activations = emptyMap(),
                turns = emptyList(),
                pending = null,
                agentMode = null,
                pane = ChatPane.Conversation,
                freeWindow = null,
                taskId = null,
                conversation = null,
                conversationModel = null,
                conversationRoute = null,
                review = null,
                savingReview = false,
                writes = ExternalWritesState(),
            )
        }
    }

    /**
     * Ao abrir o chat: lê a lista de pedidos abertos do servidor. As conversas (`chat`) com turno aberto que não são a da tela
     * (as de antes de reabrir o app, ou começadas em outro aparelho) vão para a faixa "Em andamento", acompanhadas por trás;
     * a conversa da tela nunca recebe turno de outra. Um envio feito enquanto a lista é lida espera o fim dela. Sem lista
     * (rede), nada muda.
     */
    fun recover() {
        if (userId == null || recovering) return
        recovering = true
        scope.launch {
            // A lista vem do mais novo para o mais antigo; a faixa mostra do mais antigo para o mais novo.
            val open =
                try {
                    repository
                        .recent()
                        .filter { it.kind == TaskKind.Chat && isOpenAgentStatus(it.status) }
                        .reversed()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: ChatRequestException) {
                    // Sem a lista, o que estava em aberto não volta; a conversa continua como estava.
                    emptyList()
                }
            recovering = false
            for (request in open) {
                if (request.id != sessionId &&
                    request.id != openingId
                ) {
                    follower.watchInBackground(request.id, request.title)
                }
            }
            deferred.toList().also { deferred.clear() }.forEach { it() }
        }
    }

    /**
     * Tocar numa linha da faixa "Em andamento": abre a conversa no chat, o mesmo caminho do "Continuar de onde parou" do
     * detalhe. A rota (assistente, Hermes ou modelo) vem do próprio pedido, o primeiro turno dela; nenhuma tarefa é lida, porque
     * depois do corte a conversa não é de tarefa nenhuma.
     */
    fun openOther(id: String) = openConversation(id)
}
