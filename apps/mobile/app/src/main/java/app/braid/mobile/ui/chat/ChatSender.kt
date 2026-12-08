package app.braid.mobile.ui.chat

import app.braid.mobile.domain.chat.CHAT_LEAVE_TEXT
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatModeCommand
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.HERMES_ENTER_TEXT
import app.braid.mobile.domain.chat.HERMES_OFF_TEXT
import app.braid.mobile.domain.chat.MODEL_OFF_TEXT
import app.braid.mobile.domain.chat.STEPS_PENDING_LABEL
import app.braid.mobile.domain.chat.isClaudeCode
import app.braid.mobile.domain.chat.modelEnterText
import app.braid.mobile.domain.chat.parseChatCommand
import app.braid.mobile.domain.chat.providerOf
import app.braid.mobile.domain.chat.providerOffText
import app.braid.mobile.domain.markdown.soleYouTubeVideoLink
import app.braid.mobile.domain.request.EntityKind
import app.braid.mobile.domain.request.HermesOffException
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestEntity
import app.braid.mobile.domain.request.RequestOperation
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.transcription.TranscriptionRepository
import app.braid.mobile.domain.transcription.TranscriptionText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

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
 * Enviar uma mensagem: o comando (`/hermes`, `/app`, `/modelo`...) ou o link de vídeo que ela é, ou o pedido que ela abre na
 * API (rota por passos, Hermes ou modelo), e "Tentar de novo" para a que falhou.
 */
internal class ChatSender(
    private val store: ChatStore,
    private val follower: ChatFollower,
    private val repository: ChatRepository,
    private val transcription: TranscriptionRepository,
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

    fun dispatch(
        text: String,
        id: String,
    ): Boolean {
        val trimmed = text.trim()
        // O chat local só se lê: nada sai dele.
        if (trimmed.isEmpty() || userId == null || mutableState.value.pending != null || mutableState.value.readOnly) return false
        val command = parseChatCommand(trimmed)
        val notice = { text: String -> ChatMessage.Assistant("$id-notice", text) }

        // `/hermes` sozinho só liga o modo; `/app` o desliga. Nenhum dos dois vai ao servidor.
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
        if (command is ChatModeCommand.Hermes && command.text == null) {
            store.commit {
                it.copy(
                    agentMode = ChatAgent.Hermes,
                    messages =
                        it.messages + ChatMessage.User(id, trimmed) + notice(HERMES_ENTER_TEXT),
                )
            }
            return true
        }
        if (command is ChatModeCommand.Hermes) store.commit { it.copy(agentMode = ChatAgent.Hermes) }

        val agent = mutableState.value.agentMode
        // A mensagem é da conversa em que foi escrita, mesmo que o envio comece depois de ler as opções.
        val sentEpoch = epoch
        following += id
        store.commit { it.copy(messages = it.messages + ChatMessage.User(id, trimmed), pending = ChatPending(id, null)) }
        // O link de um vídeo do YouTube sozinho, em qualquer modo, vai direto ao pedido de transcrição (spec #39).
        val videoLink = if (command == null) soleYouTubeVideoLink(trimmed) else null
        val run = {
            when {
                videoLink != null -> runTranscription(id, videoLink)
                command is ChatModeCommand.Model -> enterModelMode(id, command.provider, command.text)
                command is ChatModeCommand.Hermes -> runAgent(ChatAgent.Hermes, id, command.text ?: trimmed)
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
     * rota e vai no pedido: a da conversa do modelo (deixada com `/app`) ou, numa nova, a do seletor.
     */
    fun sendOutsideMode(
        id: String,
        text: String,
        sentEpoch: Int = epoch,
    ) {
        if (mutableState.value.agendaAssistantOnly || store.fixedFor(null) != null) return runRequest(id, text, sentEpoch)
        // A conta que escreveu e a conversa em que escreveu: a conta que entrar, ou a conversa que abrir, enquanto as opções
        // são lidas não recebe a mensagem.
        val user = userId ?: return
        val session = sessionId
        val fixedModel = store.fixedFor(ChatAgent.Model)?.model
        scope.launch {
            val chosen = ChosenSelection(fixedModel ?: models.selectionForRequest(), session)
            if (userId != user) return@launch
            if (isClaudeCode(chosen.selection)) {
                runAgent(ChatAgent.Model, id, text, sentEpoch, chosen)
            } else {
                runRequest(id, text, sentEpoch, chosen)
            }
        }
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
    ) {
        val user = userId ?: return
        val sent = sentEpoch
        // A conversa em que a mensagem foi escrita e o modelo dela, lidos antes de esperar as opções.
        val session = if (chosen != null) chosen.session else sessionId
        val continued = if (chosen != null) null else store.fixedFor(null)
        scope.launch {
            // Os turnos seguintes levam o modelo da conversa; só a primeira mensagem usa o seletor.
            val selection =
                when {
                    chosen != null -> chosen.selection
                    continued != null -> continued.model
                    else -> models.selectionForRequest()
                }
            val requestId =
                try {
                    repository.start(user, text, session, id, selection)
                } catch (failure: ChatRequestException) {
                    follower.fail(id, failure.failure)
                    return@launch
                }
            // O "+" veio no meio do envio: a conversa já não é a da tela; o chat só a acompanha por trás.
            if (epoch != sent) {
                follower.watchInBackground(requestId, text)
                return@launch
            }
            // Uma sessão que não era conversa (um pedido do Hermes ou do modelo, só de leitura) passa a ser esta.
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
                    follower.fail(id, failure.failure, if (refused) TranscriptionText.INVALID_LINK else null)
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
     * A mensagem a um agente de modo: vira um pedido na rota dele, com o id da mensagem (reenviar não abre outro) e a
     * sessão; no modo modelo, com a escolha atual de provedor, modelo e esforço. Com o agente desligado a API responde
     * 404: o chat avisa e sai do modo. [sentEpoch] é a conversa em que a mensagem foi escrita.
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
        // A conversa e o modelo dela são lidos antes de esperar as opções: a mensagem fora de um modo já os traz ([chosen]).
        val session = if (chosen != null) chosen.session else sessionId
        val fixedModel = if (chosen != null) chosen.selection else store.fixedFor(ChatAgent.Model)?.model
        scope.launch {
            var selection: ModelSelection? = null
            val request =
                try {
                    when (agent) {
                        ChatAgent.Local -> error("O chat local só se lê: o app não o continua.")
                        ChatAgent.Hermes -> repository.sendHermes(user, text, session, id)
                        ChatAgent.Model -> {
                            // Os turnos seguintes levam o modelo da conversa; só a primeira mensagem usa o seletor.
                            selection = fixedModel ?: models.picker().selection
                            repository.sendModel(user, text, session, id, requireNotNull(selection))
                        }
                    }
                } catch (failure: Exception) {
                    // Um "+" no meio do envio descarta a falha: a conversa da tela é outra.
                    if (epoch != sent) return@launch
                    if (failure is HermesOffException || failure is ModelOffException) {
                        following -= id
                        store.commit {
                            it.copy(
                                agentMode = null,
                                pending = null,
                                messages =
                                    it.messages +
                                        ChatMessage.Assistant(
                                            "$id-${agent.code}",
                                            if (agent ==
                                                ChatAgent.Hermes
                                            ) {
                                                HERMES_OFF_TEXT
                                            } else {
                                                MODEL_OFF_TEXT
                                            },
                                        ),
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
                                messages = it.messages + ChatMessage.Assistant("$id-notice", MODEL_OFF_TEXT),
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
            if (provider != null && options.providerOf(provider) == null) {
                following -= id
                store.commit {
                    it.copy(
                        pending = null,
                        messages = it.messages + ChatMessage.Assistant("$id-notice", providerOffText(provider)),
                    )
                }
                return@launch
            }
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

    /** Tira o pedido que falhou e o erro dele, e manda o texto de novo (com o mesmo id, se a falha foi de rede). */
    fun retry(errorId: String) {
        val error = mutableState.value.messages.firstOrNull { it.id == errorId } as? ChatMessage.Error ?: return
        if (mutableState.value.pending != null) return
        store.commit { current ->
            current.copy(
                messages =
                    current.messages.filter {
                        it.id != errorId &&
                            it.id != error.messageId &&
                            it.id != "${error.messageId}-process" &&
                            it.id != "${error.messageId}-steps"
                    },
                turns = current.turns.filter { it.id != error.messageId },
            )
        }
        dispatch(error.retryText, if (error.reuseMessageId) error.messageId else newMessageId())
    }
}
