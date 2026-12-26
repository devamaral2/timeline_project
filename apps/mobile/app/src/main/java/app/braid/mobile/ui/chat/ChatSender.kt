package app.braid.mobile.ui.chat

import app.braid.mobile.domain.chat.AnswerRefusal
import app.braid.mobile.domain.chat.AnswerRefusedException
import app.braid.mobile.domain.chat.CHAT_LEAVE_TEXT
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatModeCommand
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.ReplyTexts
import app.braid.mobile.domain.chat.STEPS_PENDING_LABEL
import app.braid.mobile.domain.chat.connectionsOf
import app.braid.mobile.domain.chat.isClaudeCode
import app.braid.mobile.domain.chat.modelEnterText
import app.braid.mobile.domain.chat.parseChatCommand
import app.braid.mobile.domain.chat.providerOffText
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.machines.MachineTurnTexts
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.markdown.soleYouTubeVideoLink
import app.braid.mobile.domain.request.AnswerTo
import app.braid.mobile.domain.request.EntityKind
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestEntity
import app.braid.mobile.domain.request.RequestOperation
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.chatOffText
import app.braid.mobile.domain.transcription.TranscriptionRepository
import app.braid.mobile.domain.transcription.TranscriptionText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Quantos caracteres do texto da primeira mensagem dão o título da conversa que o app abre com o computador (`slice(0, 60)` do web). */
private const val CONVERSATION_TITLE_CHARS = 60

/**
 * O que a mensagem fora de um modo já fixou antes de esperar as opções: a escolha de modelo que decidiu a rota (nula: sem
 * escolha) e a conversa em que ela foi escrita (nula: uma nova). O pedido leva as duas, sem ler o seletor nem a conversa da
 * tela de novo: uma conversa aberta durante a espera não recebe a mensagem.
 */
internal class ChosenSelection(
    val selection: ModelSelection?,
    val session: String?,
)

/**
 * Enviar uma mensagem: o comando (`/app`, `/modelo`...) ou o link de vídeo que ela é, ou o pedido que ela abre na
 * API (rota por passos ou modelo), e "Tentar de novo" para a que falhou.
 */
internal class ChatSender(
    private val store: ChatStore,
    private val follower: ChatFollower,
    private val repository: ChatRepository,
    private val transcription: TranscriptionRepository,
    private val conversations: ChatConversations,
    private val machines: MachinesRepository,
    private val scope: CoroutineScope,
) {
    private val mutableState = store.mutableState
    private val mutableEntitiesChanged = store.mutableEntitiesChanged
    private val models = store.models
    private val following = store.following
    private val deferred = store.deferred
    private val userId get() = store.userId
    private val epoch get() = store.epoch
    private val recovering get() = store.recovering
    private var sessionId by store::sessionId

    /** Envia uma mensagem; `false` quando está vazia, sem usuário ou com um pedido em andamento. */
    fun send(text: String): Boolean = dispatch(text, newMessageId())

    /** O aviso que a pessoa aceitou fica na mensagem dela: todo caminho de envio o lê daqui, antes de esperar qualquer coisa. */
    private fun allowsSensitive(id: String): Boolean =
        (mutableState.value.messages.firstOrNull { it.id == id } as? ChatMessage.User)?.allowSensitive == true

    /** O toque numa opção da pergunta que a caixa [processId] mostra: sai o texto dela, com a referência da pergunta. */
    fun answer(
        processId: String,
        optionId: String,
    ): Boolean {
        val state = mutableState.value
        if (state.questions[processId]?.tappable != true) return false
        val request = (state.messages.firstOrNull { it.id == processId } as? ChatMessage.Process)?.request ?: return false
        val option = request.options.firstOrNull { it.id == optionId } ?: return false
        val runId = request.runId ?: return false
        return dispatch(option.text, newMessageId(), AnswerTo(runId, option.id))
    }

    fun dispatch(
        text: String,
        id: String,
        answerTo: AnswerTo? = null,
        allowSensitive: Boolean = false,
    ): Boolean {
        val trimmed = text.trim()
        // O chat local só se lê: nada sai dele.
        if (trimmed.isEmpty() || userId == null || mutableState.value.pending != null || mutableState.value.readOnly) return false
        // O texto de uma opção tocada nunca é comando nem link: ele é a resposta.
        val command = if (answerTo == null) parseChatCommand(trimmed) else null
        val notice = { text: String -> ChatMessage.Assistant("$id-notice", text) }

        // `/app` desliga o modo e não vai ao servidor.
        if (command is ChatModeCommand.Leave && mutableState.value.agentMode != null) {
            store.commit {
                it.copy(
                    agentMode = null,
                    messages =
                        it.messages + ChatMessage.User(id, trimmed) + notice(CHAT_LEAVE_TEXT),
                )
            }
            return true
        }

        val agent = mutableState.value.agentMode
        // O modelo de um computador escolhido para a conversa (ADR 0093). O painel do assistente do celular não o oferece, e o
        // seletor é um só para o app: lá a mensagem fica no assistente.
        val local =
            models.state.value.local
                .takeIf { !mutableState.value.agendaAssistantOnly }
        // A mensagem é da conversa em que foi escrita, mesmo que o envio comece depois de ler as opções.
        val sentEpoch = epoch
        following += id
        store.commit {
            val kept = if (answerTo == null) it.messages else withoutUnsentAnswers(it.messages, answerTo.runId)
            val message = ChatMessage.User(id, trimmed, answerTo = answerTo, allowSensitive = allowSensitive)
            it.copy(messages = kept + message, pending = ChatPending(id, null))
        }
        // O link de um vídeo do YouTube sozinho, em qualquer modo, vai direto ao pedido de transcrição (spec #39).
        val videoLink = if (command == null && answerTo == null) soleYouTubeVideoLink(trimmed) else null
        val run = {
            when {
                answerTo != null -> runRequest(id, trimmed, sentEpoch, answerTo = answerTo)
                videoLink != null -> runTranscription(id, videoLink)
                command is ChatModeCommand.Model -> enterModelMode(id, command.provider, command.text)
                command == null && local != null -> runLocal(id, trimmed, local, sentEpoch)
                agent != null -> runAgent(agent, id, trimmed)
                else -> sendOutsideMode(id, trimmed, sentEpoch)
            }
        }
        if (recovering) deferred += run else run()
        return true
    }

    /**
     * A mensagem fora de um modo: com a assinatura do Claude escolhida (ADR 0037) ela vai ao Claude Code pela rota do modelo,
     * porque o assistente da agenda não roda nele; senão, ao assistente. A conversa que já era do assistente segue nele. A
     * escolha é lida depois das opções: a primeira mensagem pode sair antes de o chat as ter lido. Não liga o modo modelo. O
     * painel do assistente do celular ([ChatUiState.agendaAssistantOnly]) fica sempre no assistente. Uma só escolha decide a
     * rota e vai no pedido: a que o seletor mostra, que é a da conversa aberta (ou a que a pessoa trocou nela) ou, numa nova,
     * o padrão da pessoa.
     */
    fun sendOutsideMode(
        id: String,
        text: String,
        sentEpoch: Int = epoch,
    ) {
        // Vem antes da conversa fixada: a do computador é de rota nula, como a do assistente.
        if (!leaveComputer() && (mutableState.value.agendaAssistantOnly || store.fixedFor(null) != null)) {
            return runRequest(id, text, sentEpoch)
        }
        // A conta que escreveu e a conversa em que escreveu: a conta que entrar, ou a conversa que abrir, enquanto as opções
        // são lidas não recebe a mensagem.
        val user = userId ?: return
        val session = sessionId
        scope.launch {
            val chosen = ChosenSelection(models.selectionForRequest(), session)
            if (userId != user) return@launch
            if (isClaudeCode(chosen.selection)) {
                runAgent(ChatAgent.Model, id, text, sentEpoch, chosen)
            } else {
                runRequest(id, text, sentEpoch, chosen)
            }
        }
    }

    /**
     * A conversa com o modelo de um computador (ADR 0093) só continua nele: a mensagem a um modelo da lista abre outra, e a da
     * tela fica como estava. A nova nasce sem a sessão do computador: se o envio falhar, o "Tentar de novo" também parte dela.
     */
    private fun leaveComputer(): Boolean {
        if (store.local?.let { it.id == sessionId } != true) return false
        store.local = null
        sessionId = null
        store.fixed = null
        store.commit { it.copy(conversation = null) }
        return true
    }

    /**
     * Abre o pedido na API (o id da mensagem é o `clientMessageId`), com a escolha de modelo que o campo mostra, e o
     * acompanha até o fim. Um envio antes de as opções chegarem espera por elas; sem o modo modelo neste ambiente (ou sem
     * rede) o pedido vai sem escolha. [sentEpoch] é a conversa em que a mensagem foi escrita; [chosen], a escolha que
     * quem decidiu a rota já resolveu.
     */
    fun runRequest(
        id: String,
        text: String,
        sentEpoch: Int = epoch,
        chosen: ChosenSelection? = null,
        answerTo: AnswerTo? = null,
    ) {
        val user = userId ?: return
        val sent = sentEpoch
        // A conversa em que a mensagem foi escrita e o modelo dela, lidos antes de esperar as opções.
        val session = if (chosen != null) chosen.session else sessionId
        val allowSensitive = allowsSensitive(id)
        scope.launch {
            // O seletor mostra o modelo da conversa (ou o padrão, numa conversa nova); trocar o modelo numa conversa a muda
            // dali em diante. A escolha resolvida por quem decidiu a rota ([chosen]) vale sem reler o seletor.
            val selection = if (chosen != null) chosen.selection else models.selectionForRequest()
            val requestId =
                try {
                    repository.start(user, text, session, id, selection, answerTo, allowSensitive)
                } catch (refused: AnswerRefusedException) {
                    // Um "+" no meio do envio descarta a recusa: a pergunta já não está na tela.
                    if (epoch != sent) return@launch
                    when (refused.refusal) {
                        AnswerRefusal.Answered -> if (session != null) conversations.reloadAnswered(id, session)
                        AnswerRefusal.Gone ->
                            follower.fail(id, ChatFailureCode.InvalidInput, ReplyTexts.QUESTION_GONE, final = true)
                    }
                    return@launch
                } catch (failure: ChatRequestException) {
                    follower.fail(id, failure.failure, failure.text)
                    return@launch
                }
            // O "+" veio no meio do envio: a conversa já não é a da tela; o chat só a acompanha por trás.
            if (epoch != sent) {
                follower.watchInBackground(requestId, text)
                return@launch
            }
            // Uma sessão que não era conversa (um pedido do modelo, só de leitura) passa a ser esta.
            sessionId = requestId
            store.rememberConversation(requestId, null, selection)
            val processId = "$id-process"
            store.commit {
                it.copy(
                    messages = it.messages.filter { message -> message.id != processId } + ChatMessage.Process(processId, null),
                    turns = store.upsertTurn(it.turns, ChatTurn(id, text, RequestRoute.Steps, running = true, trace = null)),
                    pending = ChatPending(id, STEPS_PENDING_LABEL, requestId),
                )
            }
            follower.followRequest(id, requestId)
        }
    }

    /**
     * A mensagem que é só um link de vídeo do YouTube: vai direto ao pedido de transcrição, antes do agente de roteamento,
     * sem gastar modelo para classificá-la. A resposta diz que o vídeo entrou na fila e leva à Leitura diária. Não abre
     * pedido de chat: não há rastro nem caixa de processo.
     */
    fun runTranscription(
        id: String,
        url: String,
    ) {
        if (userId == null) return
        store.commit { it.copy(pending = ChatPending(id, TranscriptionText.CHAT_PENDING)) }
        scope.launch {
            val result =
                try {
                    transcription.request(url)
                } catch (failure: ChatRequestException) {
                    val refused = failure.failure == ChatFailureCode.InvalidInput
                    // O fim do uso grátis traz o texto do servidor (o total); o link recusado, o do vídeo.
                    follower.fail(id, failure.failure, if (refused) TranscriptionText.INVALID_LINK else failure.text)
                    return@launch
                }
            if (id !in following) return@launch
            following -= id
            val reading = RequestEntity(EntityKind.Task, result.taskId, TranscriptionText.DAILY_READING, null, RequestOperation.Update)
            val text = if (result.created) TranscriptionText.CHAT_QUEUED else TranscriptionText.ALREADY_QUEUED
            store.commit {
                it.copy(
                    pending = if (it.pending?.id == id) null else it.pending,
                    messages = it.messages + ChatMessage.Assistant("$id-transcription", text, listOf(reading)),
                )
            }
            mutableEntitiesChanged.tryEmit(Unit)
        }
    }

    /**
     * A mensagem a um modelo do computador da pessoa (ADR 0093): a API abre (ou continua) a conversa e o turno e entrega a ordem
     * ao app do computador, que roda o modelo lá; daqui em diante o turno é acompanhado como os demais, com o texto parcial
     * aparecendo aos poucos. Só texto: nada além da mensagem vai ao computador. O id da mensagem é o do envio, então "Tentar de
     * novo" depois de uma falha de rede não abre um segundo turno. A conversa só continua no computador que a começou.
     */
    fun runLocal(
        id: String,
        text: String,
        target: LocalModelChoice,
        sentEpoch: Int = epoch,
    ) {
        val user = userId ?: return
        val sent = sentEpoch
        // A conversa em que a mensagem foi escrita: só a que já é com o computador continua; a nova leva o id da mensagem.
        val continuing = store.local?.takeIf { it.id == sessionId }?.id
        val allowSensitive = allowsSensitive(id)
        scope.launch {
            val accepted =
                try {
                    machines.sendTurn(target.machineId, id, target.modelId, text, continuing, allowSensitive)
                } catch (failure: ChatRequestException) {
                    // Um "+" no meio do envio descarta a falha: a conversa da tela é outra.
                    if (epoch != sent) return@launch
                    follower.fail(id, failure.failure, failure.text)
                    return@launch
                }
            if (userId != user) return@launch
            if (epoch != sent) {
                follower.watchInBackground(accepted.requestId, text)
                return@launch
            }
            sessionId = accepted.requestId
            store.rememberConversation(accepted.requestId, null, null)
            store.local = LocalConversation(accepted.requestId, target.machineId, target.modelId, target.name)
            // A escolha vem depois de a conversa ser lembrada: lembrá-la volta o seletor ao padrão, e o modelo do computador sai.
            models.chooseLocal(target)
            store.commit {
                it.copy(
                    // A conversa abre aqui como a de um computador ligado: o campo segue ligado, e o seletor mostra o modelo.
                    conversation =
                        OpenedConversation(
                            accepted.requestId,
                            text.take(CONVERSATION_TITLE_CHARS),
                            local = true,
                            machine = ConversationMachine(target.machineId, target.name),
                        ),
                    turns = store.upsertTurn(it.turns, ChatTurn(id, text, RequestRoute.Local, running = true, trace = null)),
                    pending = ChatPending(id, MachineTurnTexts.pending(target.name), accepted.requestId),
                )
            }
            follower.followRequest(id, accepted.requestId)
        }
    }

    /**
     * A mensagem ao agente do modo modelo: vira um pedido na rota do modelo, com o id da mensagem (reenviar não abre
     * outro), a sessão e a escolha atual de provedor, modelo e esforço. Com o modo desligado a API responde 404: o chat
     * avisa e sai do modo. [sentEpoch] é a conversa em que a mensagem foi escrita.
     */
    fun runAgent(
        agent: ChatAgent,
        id: String,
        text: String,
        sentEpoch: Int = epoch,
        chosen: ChosenSelection? = null,
    ) {
        val user = userId ?: return
        val sent = sentEpoch
        if (chosen == null) leaveComputer()
        // A conversa é lida antes de esperar as opções: a mensagem fora de um modo já a traz ([chosen]).
        val session = if (chosen != null) chosen.session else sessionId
        val allowSensitive = allowsSensitive(id)
        scope.launch {
            var selection: ModelSelection? = null
            val request =
                try {
                    when (agent) {
                        ChatAgent.Local -> error("O chat local só se lê: o app não o continua.")
                        ChatAgent.Model -> {
                            // O seletor mostra o modelo da conversa; trocar o modelo numa conversa a muda dali em diante.
                            selection = if (chosen != null) chosen.selection else models.picker().effective
                            repository.sendModel(user, text, session, id, requireNotNull(selection), allowSensitive)
                        }
                    }
                } catch (failure: Exception) {
                    // Um "+" no meio do envio descarta a falha: a conversa da tela é outra.
                    if (epoch != sent) return@launch
                    if (failure is ModelOffException) {
                        following -= id
                        store.commit {
                            it.copy(
                                agentMode = null,
                                pending = null,
                                messages =
                                    it.messages +
                                        ChatMessage.Assistant("$id-${agent.code}", chatOffText(models.state.value.free)),
                            )
                        }
                        return@launch
                    }
                    if (failure is ChatRequestException) {
                        follower.fail(id, failure.failure, failure.text)
                        return@launch
                    }
                    throw failure
                }
            if (epoch != sent) {
                follower.watchInBackground(request.id, text)
                return@launch
            }
            // A resposta é a conversa (uma tarefa `chat`) em que a mensagem entrou: a mesma, se a rota é a dela, ou uma nova.
            sessionId = request.id
            store.rememberConversation(request.id, agent, if (agent == ChatAgent.Model) request.model ?: selection else null)
            store.commit {
                it.copy(
                    turns = store.upsertTurn(it.turns, ChatTurn(id, text, agent.route, running = true, trace = null)),
                    pending = ChatPending(id, store.pendingLabel(agent, request), request.id),
                )
            }
            follower.followRequest(id, request.id)
        }
    }

    /**
     * `/modelo`, `/claude`, `/openai` ou `/openrouter`: com as opções do servidor (as já lidas, ou lidas agora), escolhe o
     * provedor do comando (se ele tem chave aqui), liga o modo e, havendo mensagem depois do comando, a envia. Sem provedor
     * com chave o chat avisa e fica fora do modo; com o provedor do comando desligado, avisa e deixa o modo como estava.
     */
    fun enterModelMode(
        id: String,
        provider: ModelProvider?,
        text: String?,
    ) {
        scope.launch {
            val picker =
                try {
                    // Quem pede o modo quer saber agora se ele existe: sem opções lidas, pergunta de novo ao servidor.
                    models.picker(askAgain = true)
                } catch (failure: Exception) {
                    if (failure is ModelOffException) {
                        following -= id
                        store.commit {
                            it.copy(
                                agentMode = null,
                                pending = null,
                                messages = it.messages + ChatMessage.Assistant("$id-notice", chatOffText(models.state.value.free)),
                            )
                        }
                        return@launch
                    }
                    if (failure is ChatRequestException) {
                        follower.fail(id, failure.failure)
                        return@launch
                    }
                    throw failure
                }
            if (id !in following) return@launch
            val options = picker.options
            if (provider != null && options.connectionsOf(provider).isEmpty()) {
                following -= id
                store.commit {
                    it.copy(
                        pending = null,
                        messages = it.messages + ChatMessage.Assistant("$id-notice", providerOffText(provider)),
                    )
                }
                return@launch
            }
            // O modo é dos modelos da lista: o do computador, se era o escolhido, deixa de ser.
            models.clearLocal()
            if (provider != null) models.chooseProvider(provider)
            val chosen = models.state.value.selection ?: picker.selection
            store.commit { it.copy(agentMode = ChatAgent.Model) }
            if (text == null) {
                following -= id
                store.commit {
                    it.copy(
                        pending = null,
                        messages = it.messages + ChatMessage.Assistant("$id-notice", modelEnterText(options, chosen)),
                    )
                }
                return@launch
            }
            runAgent(ChatAgent.Model, id, text)
        }
    }

    /**
     * "Tentar de novo" ou "Enviar mesmo assim": tira o pedido que falhou e o erro dele, e manda o texto de novo (com o mesmo id,
     * se a falha foi de rede).
     */
    fun retry(errorId: String) {
        val error = mutableState.value.messages.firstOrNull { it.id == errorId } as? ChatMessage.Error ?: return
        if (mutableState.value.pending != null) return
        val failed = mutableState.value.messages.firstOrNull { it.id == error.messageId } as? ChatMessage.User
        // A opção segue resposta à pergunta: o turno que falhou não a fecha, e a API recusa a que já foi respondida.
        val answerTo = failed?.answerTo
        // O que já saiu mesmo assim e falhou por outro motivo não pede o aviso de novo.
        val allowSensitive = error.failureCode == ChatFailureCode.SensitiveData || failed?.allowSensitive == true
        store.commit { current ->
            current.copy(
                messages =
                    current.messages.filter {
                        it.id != errorId &&
                            it.id != error.messageId &&
                            it.id != "${error.messageId}-process" &&
                            it.id != "${error.messageId}-steps" &&
                            it.id != "${error.messageId}-draft"
                    },
                turns = current.turns.filter { it.id != error.messageId },
            )
        }
        dispatch(error.retryText, if (error.reuseMessageId) error.messageId else newMessageId(), answerTo, allowSensitive)
    }
}
