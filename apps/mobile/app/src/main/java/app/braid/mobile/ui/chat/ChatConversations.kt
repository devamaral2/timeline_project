package app.braid.mobile.ui.chat

import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.STEPS_PENDING_LABEL
import app.braid.mobile.domain.chat.chatFailureText
import app.braid.mobile.domain.chat.conversationModelText
import app.braid.mobile.domain.chat.toggledReviewChoice
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.asTurn
import app.braid.mobile.domain.request.conversationTurns
import app.braid.mobile.domain.request.endCode
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.task.isSuccessAgentStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * A conversa que a tela mostra, de ponta a ponta: deixá-la (o "+"), abrir uma que já existe (o detalhe da tarefa, a faixa
 * "Em andamento"), dizer qual é o modelo dela e recuperar, ao abrir o chat, as conversas que ainda rodam.
 */
internal class ChatConversations(
    private val store: ChatStore,
    private val follower: ChatFollower,
    private val repository: ChatRepository,
    private val tasks: TaskDetailRepository,
    private val scope: CoroutineScope,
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
    private var recovering by store::recovering

    /**
     * Abre no chat uma conversa que já existe (a tarefa `chat`, pelo "Continuar de onde parou" do detalhe): lê os turnos e
     * os mostra em ordem, no modo que a conversa fixou, de modo que a próxima mensagem é mais um turno dela. Um turno em
     * andamento é acompanhado como um recém-enviado. A conversa que estava na tela, se rodava, segue por trás. [hermes] diz
     * se a conversa é do Hermes (o cartão da tarefa sabe; a rota do turno não distingue o fallback do assistente da agenda).
     * Sem a conversa, o chat avisa e fica como estava.
     */
    fun openConversation(
        id: String,
        hermes: Boolean? = null,
    ) {
        if (userId == null) return
        // Já está na tela: não há o que carregar.
        if (sessionId == id) return
        val sent = epoch
        openingId = id
        scope.launch {
            val view =
                try {
                    repository.request(id)
                } catch (failure: ChatRequestException) {
                    if (epoch != sent || openingId != id) return@launch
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
                                    ),
                        )
                    }
                    return@launch
                }
            // Outro "+" ou outra conversa pedida no meio da leitura: esta já não é a da tela.
            if (epoch != sent || openingId != id) return@launch
            leaveScreen()
            // A conversa que o chat acompanhava por trás passa a ser a da tela.
            background -= id
            mutableState.update { it.copy(others = it.others.filter { other -> other.id != id }) }
            sessionId = id
            showConversation(id, view, hermes)
        }
    }

    /** Põe na tela os turnos da conversa [view]: a pessoa e a resposta de cada um, o rastro de cada turno e o modo dela. */
    fun showConversation(
        id: String,
        view: AgentRequest,
        hermes: Boolean?,
    ) {
        val turns = view.conversationTurns()
        val mode = turns.firstOrNull()?.let { ChatAgent.of(it.route) }
        val opened = mutableListOf<ChatMessage>()
        for (turn in turns) {
            val agent = ChatAgent.of(turn.route)
            val open = isOpenAgentStatus(turn.status)
            val success = isSuccessAgentStatus(turn.status)
            val code = if (open || success) null else ChatFailureCode.fromCode(endCode(turn.status) ?: turn.errorCode)
            val stopped = code == ChatFailureCode.Cancelled || code == ChatFailureCode.Interrupted
            opened += ChatMessage.User(turn.id, turn.text, failed = code != null && !stopped)
            if (agent == null) opened += ChatMessage.Process("${turn.id}-process", view.asTurn(turn))
            if (success &&
                agent != null
            ) {
                opened += ChatMessage.Assistant("${turn.id}-answer", turn.message.orEmpty(), model = view.model)
            }
            if (code != null) {
                val notice = if (agent != null && turn.errorCode == "unavailable") turn.message else null
                opened +=
                    ChatMessage.Error("${turn.id}-error", notice ?: chatFailureText(code), turn.text, turn.id, reuseMessageId = false)
            }
        }
        val tail = turns.lastOrNull()?.takeIf { isOpenAgentStatus(it.status) }
        // O chat local só se lê: a rota do primeiro turno é a da conversa inteira, e não é um modo em que se escreve.
        val local = mode == ChatAgent.Local
        val shownMode =
            when {
                mode == ChatAgent.Hermes && hermes == false -> null
                local -> null
                else -> mode
            }
        fixed = FixedConversation(id, shownMode, view.model)
        store.commit {
            it.copy(
                messages = opened,
                turns =
                    turns.map { turn ->
                        ChatTurn(
                            turn.id,
                            turn.text,
                            ChatAgent.of(turn.route)?.route ?: RequestRoute.Steps,
                            isOpenAgentStatus(turn.status),
                            turn.trace,
                            turn.agent,
                        )
                    },
                agentMode = shownMode,
                taskId = id,
                conversation = OpenedConversation(id, view.title, view.model, local),
                conversationModel = view.model,
                conversationRoute = ConversationRoute(shownMode),
                review = view.reviewChoice,
                // Um turno em andamento segue como um recém-enviado: o passo vai na linha de status.
                pending =
                    tail?.let { open ->
                        ChatPending(
                            open.id,
                            ChatAgent.of(open.route)?.let { store.pendingLabel(it, view) } ?: STEPS_PENDING_LABEL,
                            id,
                        )
                    },
            )
        }
        openingId = null
        if (tail != null) {
            following += tail.id
            follower.applyView(tail.id, view.asTurn(tail))
            scope.launch { follower.followRequest(tail.id, id) }
        }
    }

    /**
     * `/model` numa conversa que já começou: o modelo é o do primeiro turno e não muda, então o chat diz qual é, em vez de
     * abrir a folha da escolha (que só vale para uma conversa nova).
     */
    fun showConversationModel() {
        val model = fixed?.model ?: return
        val text = conversationModelText(mutableState.value.model.options, model)
        store.commit { it.copy(messages = it.messages + ChatMessage.Assistant("${newMessageId()}-model-notice", text)) }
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
        store.commit {
            it.copy(
                messages = emptyList(),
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
     * detalhe, com a regra do modo Hermes pelo campo `hermes` do cartão da tarefa. Sem o cartão, vale a rota do primeiro turno.
     */
    fun openOther(id: String) {
        scope.launch {
            val hermes =
                try {
                    tasks.task(id).card.hermes
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    null
                }
            openConversation(id, hermes)
        }
    }
}
