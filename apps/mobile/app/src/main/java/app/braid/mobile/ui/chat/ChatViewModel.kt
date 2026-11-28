package app.braid.mobile.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.chat.CHAT_LEAVE_TEXT
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatModeCommand
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.HERMES_ENTER_TEXT
import app.braid.mobile.domain.chat.HERMES_OFF_TEXT
import app.braid.mobile.domain.chat.MODEL_OFF_TEXT
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.STEPS_PENDING_LABEL
import app.braid.mobile.domain.chat.chatFailureText
import app.braid.mobile.domain.chat.conversationModelText
import app.braid.mobile.domain.chat.hermesStepsOf
import app.braid.mobile.domain.chat.modelEnterText
import app.braid.mobile.domain.chat.parseChatCommand
import app.braid.mobile.domain.chat.parseCommand
import app.braid.mobile.domain.chat.pendingLabelOf
import app.braid.mobile.domain.chat.providerOf
import app.braid.mobile.domain.chat.providerOffText
import app.braid.mobile.domain.chat.requestWithWindow
import app.braid.mobile.domain.markdown.soleYouTubeVideoLink
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.EntityKind
import app.braid.mobile.domain.request.HermesOffException
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestEntity
import app.braid.mobile.domain.request.RequestOperation
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.appendTranscript
import app.braid.mobile.domain.request.asTurn
import app.braid.mobile.domain.request.conversationTurns
import app.braid.mobile.domain.request.endCode
import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.speech.GrantedMicrophone
import app.braid.mobile.domain.speech.MicrophonePermission
import app.braid.mobile.domain.speech.NoSpeechRecognizer
import app.braid.mobile.domain.speech.SpeechDictation
import app.braid.mobile.domain.speech.SpeechError
import app.braid.mobile.domain.speech.SpeechRecognizer
import app.braid.mobile.domain.speech.isStopSpeech
import app.braid.mobile.domain.speech.speechErrorMessage
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.task.isSuccessAgentStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.transcription.TranscriptionRepository
import app.braid.mobile.domain.transcription.TranscriptionText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

private const val BOT_DONE_MS = 2_400L
private const val BOT_ERROR_MS = 2_600L

/** Quanto silêncio, depois de a pessoa falar, envia o que ela disse. */
private const val SILENCE_SEND_MS = 1_800L

/**
 * A conversa com o agente. Vive acima da folha (o `ViewModel` é da atividade): fechar o chat ou trocar de tela não apaga a
 * conversa nem derruba a resposta em andamento; só "Nova conversa" a zera. Cada mensagem vira um pedido na API (rota por
 * passos) ou, depois de `/hermes` ou de um comando de modelo (`/modelo`, `/claude`, `/openai`, `/openrouter`), vai ao Hermes ou
 * ao modelo escolhido (ADR 0019); o pedido é acompanhado até o fim e a caixa de processo mostra cada passo. A escolha de
 * provedor, modelo e esforço ([ModelSelector]) aparece no campo desde que o chat abre e vai também nos pedidos por passos.
 */
@HiltViewModel
class ChatViewModel
    @Inject
    constructor(
        private val repository: ChatRepository,
        private val session: SessionRepository,
        private val clock: AppClock,
        private val polling: ChatPolling,
        private val models: ModelSelector,
        private val transcription: TranscriptionRepository,
        private val tasks: TaskDetailRepository,
        private val speech: SpeechRecognizer = NoSpeechRecognizer,
        private val microphone: MicrophonePermission = GrantedMicrophone,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ChatUiState(todayKey = dayKeyOf(clock.now()), model = models.state.value))
        val state: StateFlow<ChatUiState> = mutableState.asStateFlow()

        private val mutableEntitiesChanged = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** Um pedido mexeu em registros (ou pode ter mexido): as telas que mostram tarefas se releem. */
        val entitiesChanged: SharedFlow<Unit> = mutableEntitiesChanged.asSharedFlow()

        private var userId: String? = null

        /** O app está à vista: em segundo plano o acompanhamento do pedido espera, como o das outras telas. */
        private val visible = MutableStateFlow(true)

        /** O id da conversa (a tarefa `chat` que a API devolve em toda mensagem): toda mensagem seguinte o manda como `sessionId`. */
        private var sessionId: String? = null

        /** As mensagens (ids) cujo pedido o chat está acompanhando agora: a enviada e as recuperadas ao abrir. */
        private val following = mutableSetOf<String>()

        /**
         * O modelo é da conversa, não do seletor: o do primeiro turno vale para todos (a API guarda só esse). O que a conversa da
         * tela fixou: o id dela, a rota ([ChatAgent] nulo é o assistente da agenda) e o modelo (ausente no Hermes, e quando o
         * primeiro turno foi sem escolha). O seletor só vale para a primeira mensagem de uma conversa nova.
         */
        private var fixed: FixedConversation? = null

        private class FixedConversation(
            val id: String,
            val mode: ChatAgent?,
            val model: ModelSelection?,
        )

        private var recovering = false
        private val deferred = mutableListOf<() -> Unit>()

        /** Conta as conversas novas: um envio que volta depois de um "+" já não é o da tela e só é acompanhado por trás. */
        private var epoch = 0

        /** A conversa que está sendo lida para abrir no chat: enquanto isso, o que roda em outro lugar não entra na tela. */
        private var openingId: String? = null

        /** As conversas deixadas que o chat acompanha por trás (ids da API), só para atualizar a agenda. */
        private val background = mutableSetOf<String>()

        private var botThinking = false
        private var botTimer: Job? = null

        /** O robô sem a voz: [ChatUiState.bot] é este, ou "ouvindo" enquanto o microfone está aberto. */
        private var baseBot = BotState.Idle

        // region Estado da voz

        private val mutablePromptEdits = MutableSharedFlow<String>(extraBufferCapacity = 8)

        /** O texto novo do campo quando a voz o muda (a transcrição, ou o campo limpo ao enviar o que foi dito). */
        val promptEdits: SharedFlow<String> = mutablePromptEdits.asSharedFlow()

        /** O que está escrito no campo (sem o que o microfone ainda ouve): a tela o informa a cada mudança. */
        private var draft = ""

        /** O microfone que abriu sozinho não reclama: só o erro de quando a pessoa tocou no botão aparece. */
        private var quietVoice = true

        /** Abrir o chat arma uma escuta; ela liga assim que dá (a sessão pode chegar depois) e só uma vez por abertura. */
        private var autoListen = false
        private var userTyped = false
        private var askingPermission = false
        private var permissionDenied = false
        private var askedByAuto = false
        private var permissionNotice: String? = null

        private val dictation =
            SpeechDictation(
                recognizer = speech,
                scope = viewModelScope,
                silenceMs = SILENCE_SEND_MS,
                onFinalTranscript = { transcript -> fillPrompt(appendTranscript(draft, transcript)) },
                onSilenceTranscript = ::sendSpoken,
            )

        // endregion

        init {
            viewModelScope.launch {
                dictation.state.collect {
                    refreshVoice()
                }
            }
            // A escolha de modelo é do app inteiro: a troca feita na barra de um detalhe aparece aqui também.
            viewModelScope.launch { models.state.collect { model -> mutableState.update { it.copy(model = model) } } }
            viewModelScope.launch {
                session.state.collect { current ->
                    val id = (current as? SessionState.SignedIn)?.user?.userId
                    if (id != userId) {
                        // Outra conta (ou nenhuma) não herda a conversa da anterior.
                        if (userId != null) {
                            reset()
                            stopBackground()
                        }
                        userId = id
                        // A sessão que chega com o chat já aberto lê as opções que a abertura não pôde ler.
                        if (mutableState.value.open) loadModels()
                    }
                    mutableState.value = mutableState.value.copy(ready = id != null, signedOut = current is SessionState.SignedOut)
                    tryAutoListen()
                }
            }
        }

        // region Abrir e fechar

        /** Abre o chat e volta a acompanhar os pedidos que ainda rodam. */
        fun open() {
            mutableState.value = mutableState.value.copy(open = true, todayKey = dayKeyOf(clock.now()))
            // Aberto pela pessoa, o chat já começa ouvindo (se dá para falar com a IA agora).
            userTyped = false
            autoListen = true
            tryAutoListen()
            recover()
            loadModels()
        }

        /**
         * Abrir o chat (e começar uma conversa nova) lê o que o servidor oferece: com as opções, o campo mostra o seletor e
         * cada pedido leva a escolha. Sem elas (modo modelo desligado, rede) o campo fica simples, e a próxima abertura tenta
         * de novo.
         */
        private fun loadModels() {
            if (userId == null) return
            viewModelScope.launch { models.load() }
        }

        fun close() {
            pauseVoice()
            mutableState.value = mutableState.value.copy(open = false, freeWindow = null)
        }

        /** Tocar numa janela livre da Agenda: sempre uma conversa nova, com a janela anexada. */
        fun openWithFreeWindow(window: FreeWindow) {
            startNewConversation()
            mutableState.value = mutableState.value.copy(freeWindow = window)
            open()
        }

        fun clearFreeWindow() {
            mutableState.value = mutableState.value.copy(freeWindow = null)
        }

        fun setPane(pane: ChatPane) {
            mutableState.value = mutableState.value.copy(pane = pane)
        }

        // endregion

        // region Enviar

        /** Envia o que a pessoa escreveu no campo: com a janela livre anexada, ela vai escrita na frente. */
        fun submit(draft: String): Boolean {
            val sent = sendWithWindow(draft)
            if (sent) {
                // Enviar pelo teclado ou pelo botão é pedido de texto: fecha o microfone.
                dictation.cancel()
                refreshVoice()
            }
            return sent
        }

        private fun sendWithWindow(text: String): Boolean {
            val window = mutableState.value.freeWindow
            val sent = send(if (window != null) requestWithWindow(window, text) else text)
            if (sent) clearFreeWindow()
            return sent
        }

        /** Envia uma mensagem; `false` quando está vazia, sem usuário ou com um pedido em andamento. */
        fun send(text: String): Boolean = dispatch(text, newId())

        private fun newId(): String = UUID.randomUUID().toString()

        private fun dispatch(
            text: String,
            id: String,
        ): Boolean {
            val trimmed = text.trim()
            if (trimmed.isEmpty() || userId == null || mutableState.value.pending != null) return false
            val command = parseChatCommand(trimmed)
            val notice = { text: String -> ChatMessage.Assistant("$id-notice", text) }

            // `/hermes` sozinho só liga o modo; `/app` o desliga. Nenhum dos dois vai ao servidor.
            if (command is ChatModeCommand.Leave && mutableState.value.agentMode != null) {
                commit {
                    it.copy(
                        agentMode = null,
                        messages =
                            it.messages + ChatMessage.User(id, trimmed, at = clock.now()) + notice(CHAT_LEAVE_TEXT),
                    )
                }
                return true
            }
            if (command is ChatModeCommand.Hermes && command.text == null) {
                commit {
                    it.copy(
                        agentMode = ChatAgent.Hermes,
                        messages =
                            it.messages + ChatMessage.User(id, trimmed, at = clock.now()) + notice(HERMES_ENTER_TEXT),
                    )
                }
                return true
            }
            if (command is ChatModeCommand.Hermes) commit { it.copy(agentMode = ChatAgent.Hermes) }

            val agent = mutableState.value.agentMode
            following += id
            commit { it.copy(messages = it.messages + ChatMessage.User(id, trimmed, at = clock.now()), pending = ChatPending(id, null)) }
            // O link de um vídeo do YouTube sozinho, em qualquer modo, vai direto ao pedido de transcrição (spec #39).
            val videoLink = if (command == null) soleYouTubeVideoLink(trimmed) else null
            val run = {
                when {
                    videoLink != null -> runTranscription(id, videoLink)
                    command is ChatModeCommand.Model -> enterModelMode(id, command.provider, command.text)
                    command is ChatModeCommand.Hermes -> runAgent(ChatAgent.Hermes, id, command.text ?: trimmed)
                    agent != null -> runAgent(agent, id, trimmed)
                    else -> runRequest(id, trimmed)
                }
            }
            if (recovering) deferred += run else run()
            return true
        }

        /**
         * Abre o pedido na API (o id da mensagem é o `clientMessageId`), com a escolha de modelo que o campo mostra, e o
         * acompanha até o fim. Um envio antes de as opções chegarem espera por elas; sem o modo modelo neste ambiente (ou sem
         * rede) o pedido vai sem escolha.
         */
        private fun runRequest(
            id: String,
            text: String,
        ) {
            val user = userId ?: return
            val sent = epoch
            viewModelScope.launch {
                // Os turnos seguintes levam o modelo da conversa; só a primeira mensagem usa o seletor.
                val continued = fixedFor(null)
                val selection = if (continued != null) continued.model else models.selectionForRequest()
                val requestId =
                    try {
                        repository.start(user, text, sessionId, id, selection)
                    } catch (failure: ChatRequestException) {
                        fail(id, failure.failure)
                        return@launch
                    }
                // O "+" veio no meio do envio: a conversa já não é a da tela; o chat só a acompanha por trás.
                if (epoch != sent) {
                    watchInBackground(requestId, text)
                    return@launch
                }
                // Uma sessão que não era conversa (um pedido do Hermes ou do modelo, só de leitura) passa a ser esta.
                sessionId = requestId
                rememberConversation(requestId, null, selection)
                val processId = "$id-process"
                commit {
                    it.copy(
                        messages = it.messages.filter { message -> message.id != processId } + ChatMessage.Process(processId, null),
                        turns = upsertTurn(it.turns, ChatTurn(id, text, RequestRoute.Steps, running = true, trace = null)),
                        pending = ChatPending(id, STEPS_PENDING_LABEL, requestId),
                    )
                }
                followRequest(id, requestId)
            }
        }

        /**
         * A mensagem que é só um link de vídeo do YouTube: vai direto ao pedido de transcrição, antes do agente de roteamento,
         * sem gastar modelo para classificá-la. A resposta diz que o vídeo entrou na fila e leva à Leitura diária. Não abre
         * pedido de chat: não há rastro nem caixa de processo.
         */
        private fun runTranscription(
            id: String,
            url: String,
        ) {
            if (userId == null) return
            commit { it.copy(pending = ChatPending(id, TranscriptionText.CHAT_PENDING)) }
            viewModelScope.launch {
                val result =
                    try {
                        transcription.request(url)
                    } catch (failure: ChatRequestException) {
                        val refused = failure.failure == ChatFailureCode.InvalidInput
                        fail(id, failure.failure, if (refused) TranscriptionText.INVALID_LINK else null)
                        return@launch
                    }
                if (id !in following) return@launch
                following -= id
                val reading = RequestEntity(EntityKind.Task, result.taskId, TranscriptionText.DAILY_READING, null, RequestOperation.Update)
                val text = if (result.created) TranscriptionText.CHAT_QUEUED else TranscriptionText.ALREADY_QUEUED
                commit {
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
         * 404: o chat avisa e sai do modo.
         */
        private fun runAgent(
            agent: ChatAgent,
            id: String,
            text: String,
        ) {
            val user = userId ?: return
            val sent = epoch
            viewModelScope.launch {
                var selection: ModelSelection? = null
                val request =
                    try {
                        when (agent) {
                            ChatAgent.Hermes -> repository.sendHermes(user, text, sessionId, id)
                            ChatAgent.Model -> {
                                // Os turnos seguintes levam o modelo da conversa; só a primeira mensagem usa o seletor.
                                selection = fixedFor(ChatAgent.Model)?.model ?: models.picker().selection
                                repository.sendModel(user, text, sessionId, id, requireNotNull(selection))
                            }
                        }
                    } catch (failure: Exception) {
                        // Um "+" no meio do envio descarta a falha: a conversa da tela é outra.
                        if (epoch != sent) return@launch
                        if (failure is HermesOffException || failure is ModelOffException) {
                            following -= id
                            commit {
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
                            fail(id, failure.failure)
                            return@launch
                        }
                        throw failure
                    }
                if (epoch != sent) {
                    watchInBackground(request.id, text)
                    return@launch
                }
                // A resposta é a conversa (uma tarefa `chat`) em que a mensagem entrou: a mesma, se a rota é a dela, ou uma nova.
                sessionId = request.id
                rememberConversation(request.id, agent, if (agent == ChatAgent.Model) request.model ?: selection else null)
                commit {
                    it.copy(
                        turns = upsertTurn(it.turns, ChatTurn(id, text, agent.route, running = true, trace = null)),
                        pending = ChatPending(id, pendingLabel(agent, request), request.id),
                    )
                }
                followRequest(id, request.id)
            }
        }

        /**
         * `/modelo`, `/claude`, `/openai` ou `/openrouter`: com as opções do servidor (as já lidas, ou lidas agora), escolhe o
         * provedor do comando (se ele tem chave aqui), liga o modo e, havendo mensagem depois do comando, a envia. Sem provedor
         * com chave o chat avisa e fica fora do modo; com o provedor do comando desligado, avisa e deixa o modo como estava.
         */
        private fun enterModelMode(
            id: String,
            provider: ModelProvider?,
            text: String?,
        ) {
            viewModelScope.launch {
                val picker =
                    try {
                        // Quem pede o modo quer saber agora se ele existe: sem opções lidas, pergunta de novo ao servidor.
                        models.picker(askAgain = true)
                    } catch (failure: Exception) {
                        if (failure is ModelOffException) {
                            following -= id
                            commit {
                                it.copy(
                                    agentMode = null,
                                    pending = null,
                                    messages = it.messages + ChatMessage.Assistant("$id-notice", MODEL_OFF_TEXT),
                                )
                            }
                            return@launch
                        }
                        if (failure is ChatRequestException) {
                            fail(id, failure.failure)
                            return@launch
                        }
                        throw failure
                    }
                if (id !in following) return@launch
                val options = picker.options
                if (provider != null && options.providerOf(provider) == null) {
                    following -= id
                    commit {
                        it.copy(
                            pending = null,
                            messages = it.messages + ChatMessage.Assistant("$id-notice", providerOffText(provider)),
                        )
                    }
                    return@launch
                }
                if (provider != null) models.chooseProvider(provider)
                val chosen = models.state.value.selection ?: picker.selection
                commit { it.copy(agentMode = ChatAgent.Model) }
                if (text == null) {
                    following -= id
                    commit {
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

        /** A conversa fixada, se a mensagem de [mode] a continua (a mesma conversa na mesma rota); senão ela abre outra, com o seletor. */
        private fun fixedFor(mode: ChatAgent?): FixedConversation? = fixed?.takeIf { it.id == sessionId && it.mode == mode }

        /** A conversa da tela fixa o modelo do primeiro turno; os turnos seguintes não o mudam. */
        private fun rememberConversation(
            id: String,
            mode: ChatAgent?,
            model: ModelSelection?,
        ) {
            if (fixed?.id == id) return
            fixed = FixedConversation(id, mode, model)
            commit { it.copy(conversationModel = model) }
        }

        /**
         * `/model` numa conversa que já começou: o modelo é o do primeiro turno e não muda, então o chat diz qual é, em vez de
         * abrir a folha da escolha (que só vale para uma conversa nova).
         */
        fun showConversationModel() {
            val model = fixed?.model ?: return
            val text = conversationModelText(mutableState.value.model.options, model)
            commit { it.copy(messages = it.messages + ChatMessage.Assistant("${newId()}-model-notice", text)) }
        }

        /**
         * Troca o modelo no seletor; com [provider], o provedor junto (a linha escolhida na aba dos favoritos ou de outro
         * provedor). Vale já e fica no aparelho.
         */
        fun chooseModel(
            model: String,
            provider: ModelProvider? = null,
        ) {
            viewModelScope.launch { models.chooseModel(model, provider) }
        }

        /** A estrela de uma linha da folha: guarda o modelo nos favoritos ou o tira de lá, sem escolhê-lo. */
        fun toggleFavorite(
            provider: ModelProvider,
            model: String,
        ) {
            viewModelScope.launch { models.toggleFavorite(provider, model) }
        }

        fun chooseEffort(effort: ModelEffort) {
            viewModelScope.launch { models.chooseEffort(effort) }
        }

        /** "Falando com Sonnet 5.5": a escolha é a do pedido; sem ela (um pedido antigo), a atual. */
        private fun pendingLabel(
            agent: ChatAgent,
            request: AgentRequest,
        ): String {
            val model = models.state.value
            return pendingLabelOf(agent, request.model ?: model.selection, model.options)
        }

        // endregion

        // region Acompanhar

        /** O app está à vista (resumido) ou não; fora de vista o chat deixa de reler o pedido e retoma ao voltar. */
        fun setVisible(value: Boolean) {
            visible.value = value
        }

        /**
         * Segue o pedido até o fim, a cada [ChatPolling.intervalMs]. O pedido já foi aceito pela API; se a consulta falhar, o
         * mesmo id (reenvio do "Tentar de novo") retoma o acompanhamento.
         */
        private suspend fun followRequest(
            id: String,
            requestId: String,
        ) {
            var elapsed = 0L
            var failures = 0
            while (id in following) {
                visible.first { it }
                if (id !in following) return
                try {
                    val view = repository.request(requestId)
                    failures = 0
                    if (id !in following) return
                    if (!isOpenAgentStatus(view.status)) {
                        finishRequest(id, view)
                        return
                    }
                    applyView(id, view)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: ChatRequestException) {
                    failures += 1
                    if (failure.failure == ChatFailureCode.SessionExpired) {
                        fail(id, ChatFailureCode.SessionExpired)
                        return
                    }
                    if (failures >= polling.failuresLimit) {
                        fail(id, ChatFailureCode.ConnectionLost)
                        return
                    }
                }
                if (elapsed > polling.timeoutMs) {
                    fail(id, ChatFailureCode.ConnectionLost)
                    return
                }
                delay(polling.intervalMs)
                elapsed += polling.intervalMs
            }
        }

        /**
         * Mostra o estado do pedido na caixa de processo e no rastro da aba "Processo". O pedido por passos que o roteador não
         * reconhece vai ao Hermes: a caixa sai e a conversa segue como no `/hermes`, com os passos do rastro e a resposta. O
         * modo modelo segue do mesmo jeito.
         */
        private fun applyView(
            id: String,
            view: AgentRequest,
        ) {
            val processId = "$id-process"
            val agent = ChatAgent.of(view.route)
            commit { current ->
                var messages =
                    if (agent != null) {
                        current.messages.filter { it.id != processId }
                    } else {
                        current.messages.map { if (it.id == processId) ChatMessage.Process(processId, view) else it }
                    }
                // O Hermes e o modelo não gravam passos: os pensamentos e as ferramentas vêm do rastro, ao vivo e depois do fim.
                if (agent != null) {
                    val steps = hermesStepsOf(view.entries)
                    if (steps.isNotEmpty()) {
                        val stepsId = "$id-steps"
                        val message = ChatMessage.HermesSteps(stepsId, steps, isOpenAgentStatus(view.status))
                        messages =
                            if (messages.any { it.id == stepsId }) {
                                messages.map {
                                    if (it.id ==
                                        stepsId
                                    ) {
                                        message
                                    } else {
                                        it
                                    }
                                }
                            } else {
                                messages + message
                            }
                    }
                }
                val pending = current.pending
                val label = agent?.let { pendingLabel(it, view) }
                current.copy(
                    messages = messages,
                    turns =
                        current.turns.map {
                            if (it.id ==
                                id
                            ) {
                                it.copy(
                                    route = agent?.route ?: RequestRoute.Steps,
                                    running = isOpenAgentStatus(view.status),
                                    trace = view.trace,
                                )
                            } else {
                                it
                            }
                        },
                    pending =
                        if (label != null && isOpenAgentStatus(view.status) && pending?.id == id && pending.label != label) {
                            pending.copy(label = label)
                        } else {
                            pending
                        },
                )
            }
        }

        /** O pedido terminou: feito (com a agenda atualizada se algo mudou), ou falhou / foi cancelado. */
        private fun finishRequest(
            id: String,
            view: AgentRequest,
        ) {
            applyView(id, view)
            if (isSuccessAgentStatus(view.status)) {
                following -= id
                commit { current ->
                    val answer =
                        if (ChatAgent.of(view.route) != null) {
                            listOf(ChatMessage.Assistant("$id-answer", view.message.orEmpty(), model = view.model))
                        } else {
                            emptyList()
                        }
                    current.copy(
                        pending = if (current.pending?.id == id) null else current.pending,
                        messages = current.messages + answer,
                    )
                }
                // O agente pode ter mexido em qualquer registro; criar, editar e vincular mudam a agenda, uma consulta pura não.
                if (ChatAgent.of(view.route) != null || view.entities.isNotEmpty()) mutableEntitiesChanged.tryEmit(Unit)
                return
            }
            // Um pedido que falhou ou foi cancelado pode ter gravado algo antes de parar.
            if (view.entities.isNotEmpty()) mutableEntitiesChanged.tryEmit(Unit)
            // O agente desligado: o servidor escreve o aviso, que diz mais que o texto do código.
            val notice = if (ChatAgent.of(view.route) != null && view.errorCode == "unavailable") view.message else null
            fail(id, ChatFailureCode.fromCode(endCode(view.status) ?: view.errorCode), notice)
        }

        /** [text] troca o texto do código pelo que o servidor escreveu (o aviso do agente desligado). */
        private fun fail(
            id: String,
            code: ChatFailureCode,
            text: String? = null,
        ) {
            if (id !in following) return
            following -= id
            // Cancelar ou parar o pedido não é falha da mensagem: ela segue sem a marca de "não enviada".
            val stopped = code == ChatFailureCode.Cancelled || code == ChatFailureCode.Interrupted
            commit { current ->
                val request = current.messages.firstOrNull { it.id == id } as? ChatMessage.User
                current.copy(
                    pending = if (current.pending?.id == id) null else current.pending,
                    messages =
                        current.messages.map {
                            if (it.id == id && it is ChatMessage.User && !stopped) it.copy(failed = true) else it
                        } +
                            ChatMessage.Error(
                                id = "$id-error",
                                text = text ?: chatFailureText(code),
                                retryText = request?.text.orEmpty(),
                                messageId = id,
                                reuseMessageId = code.resumable,
                            ),
                    // O pedido acabou sem resposta: o rastro para de girar onde estava.
                    turns = current.turns.map { if (it.id == id) it.copy(running = false) else it },
                )
            }
            if (code == ChatFailureCode.ConnectionLost) mutableEntitiesChanged.tryEmit(Unit)
        }

        // endregion

        // region Abrir uma conversa existente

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
            if (sessionId == id) {
                // Já está na tela: só garante o link da tarefa no topo.
                if (mutableState.value.conversation == null) {
                    val first = mutableState.value.messages.firstOrNull { it is ChatMessage.User } as? ChatMessage.User
                    commit { it.copy(conversation = OpenedConversation(id, first?.text.orEmpty())) }
                }
                return
            }
            val sent = epoch
            openingId = id
            viewModelScope.launch {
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
                        commit {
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
        private fun showConversation(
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
                opened += ChatMessage.User(turn.id, turn.text, failed = code != null && !stopped, at = turn.createdAt)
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
            val shownMode = if (mode == ChatAgent.Hermes && hermes == false) null else mode
            fixed = FixedConversation(id, shownMode, view.model)
            commit {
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
                            )
                        },
                    agentMode = shownMode,
                    conversation = OpenedConversation(id, view.title, view.model),
                    conversationModel = view.model,
                    // Um turno em andamento segue como um recém-enviado: o passo vai na linha de status.
                    pending =
                        tail?.let { open ->
                            ChatPending(
                                open.id,
                                ChatAgent.of(open.route)?.let { pendingLabel(it, view) } ?: STEPS_PENDING_LABEL,
                                id,
                            )
                        },
                )
            }
            openingId = null
            if (tail != null) {
                following += tail.id
                applyView(tail.id, view.asTurn(tail))
                viewModelScope.launch { followRequest(tail.id, id) }
            }
        }

        // endregion

        // region Tentar de novo, cancelar, recomeçar

        /** Tira o pedido que falhou e o erro dele, e manda o texto de novo (com o mesmo id, se a falha foi de rede). */
        fun retry(errorId: String) {
            val error = mutableState.value.messages.firstOrNull { it.id == errorId } as? ChatMessage.Error ?: return
            if (mutableState.value.pending != null) return
            commit { current ->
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
            dispatch(error.retryText, if (error.reuseMessageId) error.messageId else newId())
        }

        /** Cancela o pedido aberto pela API. O que já foi gravado continua gravado; o pedido termina como cancelado. */
        fun cancel() {
            val current = mutableState.value.pending ?: return
            val requestId = current.requestId ?: return
            viewModelScope.launch {
                try {
                    val view = repository.cancel(requestId)
                    if (mutableState.value.pending?.id == current.id) finishRequest(current.id, view)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    // Sem resposta do cancelamento não se sabe o estado: o reenvio retoma o mesmo pedido.
                    fail(current.id, ChatFailureCode.ConnectionLost)
                }
            }
        }

        /**
         * Começar de novo é estado local e nunca trava: limpa a tela, a sessão e volta ao assistente da agenda. A conversa
         * que estava rodando não é cancelada: o turno dela segue no servidor e o chat o acompanha por trás, com a faixa
         * "Em andamento" na conversa nova.
         */
        fun startNewConversation() {
            leaveScreen()
            // O seletor continua no campo; as opções são lidas de novo, por trás, para a conversa nova.
            loadModels()
        }

        /** Deixa a conversa da tela: limpa tudo e entrega ao acompanhamento de fundo as conversas que ainda rodavam. */
        private fun leaveScreen() {
            val leaving = leavingConversations()
            reset()
            for ((requestId, title) in leaving) watchInBackground(requestId, title)
        }

        /** As conversas (id da API e título) que a tela deixa com um turno ainda rodando. */
        private fun leavingConversations(): Map<String, String> {
            val current = mutableState.value
            if (current.pending == null && following.isEmpty()) return emptyMap()
            val leaving = linkedMapOf<String, String>()
            val opened = current.conversation?.takeIf { it.id == sessionId }
            val title = opened?.title ?: (current.messages.firstOrNull { it is ChatMessage.User } as? ChatMessage.User)?.text.orEmpty()
            sessionId?.let { leaving[it] = title }
            current.pending?.requestId?.let { leaving[it] = title }
            return leaving
        }

        /**
         * Acompanha por trás o turno de uma conversa deixada: a cada [ChatPolling.intervalMs] relê o pedido, avisa a agenda
         * quando ele grava um registro (ou, no Hermes e no modelo, quando responde) e mantém a faixa "Em andamento" com o
         * título e o status dele até o fim. Sem sessão ou depois de várias falhas seguidas, deixa de acompanhar.
         */
        private fun watchInBackground(
            requestId: String,
            fallbackTitle: String,
        ) {
            if (!background.add(requestId)) return
            viewModelScope.launch {
                val touched = mutableSetOf<String>()
                var failures = 0

                fun leave() {
                    background -= requestId
                    mutableState.update { it.copy(others = it.others.filter { other -> other.id != requestId }) }
                }
                while (requestId in background) {
                    visible.first { it }
                    if (requestId !in background) return@launch
                    try {
                        val view = repository.request(requestId)
                        failures = 0
                        if (requestId !in background) return@launch
                        val open = isOpenAgentStatus(view.status)
                        var changed = false
                        for (entity in view.entities) if (touched.add("${entity.operation}:${entity.id}")) changed = true
                        // O Hermes e o modelo podem mexer em qualquer registro: a resposta deles sempre atualiza a agenda.
                        if (!open && ChatAgent.of(view.route) != null && isSuccessAgentStatus(view.status)) changed = true
                        if (changed) mutableEntitiesChanged.tryEmit(Unit)
                        if (!open) {
                            leave()
                            return@launch
                        }
                        val other = ChatOther(requestId, view.title.ifBlank { fallbackTitle }, view.status)
                        mutableState.update { current ->
                            current.copy(
                                others =
                                    if (current.others.any { it.id == requestId }) {
                                        current.others.map { if (it.id == requestId) other else it }
                                    } else {
                                        current.others + other
                                    },
                            )
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: ChatRequestException) {
                        failures += 1
                        if (failure.failure == ChatFailureCode.SessionExpired || failures >= polling.failuresLimit) {
                            leave()
                            return@launch
                        }
                    }
                    delay(polling.intervalMs)
                }
            }
        }

        /** Outra conta (ou nenhuma): nada do que a anterior deixou rodando é acompanhado. */
        private fun stopBackground() {
            background.clear()
            mutableState.update { it.copy(others = emptyList()) }
        }

        private fun reset() {
            epoch += 1
            deferred.clear()
            following.clear()
            sessionId = null
            openingId = null
            fixed = null
            commit {
                it.copy(
                    messages = emptyList(),
                    turns = emptyList(),
                    pending = null,
                    agentMode = null,
                    pane = ChatPane.Conversation,
                    freeWindow = null,
                    conversation = null,
                    conversationModel = null,
                )
            }
        }

        // endregion

        /**
         * Ao abrir o chat: lê a lista de pedidos abertos do servidor. As conversas (`chat`) com turno aberto que não são a da tela
         * (as de antes de reabrir o app, ou começadas em outro aparelho) vão para a faixa "Em andamento", acompanhadas por trás;
         * a conversa da tela nunca recebe turno de outra. Um envio feito enquanto a lista é lida espera o fim dela. Sem lista
         * (rede), nada muda.
         */
        private fun recover() {
            if (userId == null || recovering) return
            recovering = true
            viewModelScope.launch {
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
                for (request in open) if (request.id != sessionId && request.id != openingId) watchInBackground(request.id, request.title)
                deferred.toList().also { deferred.clear() }.forEach { it() }
            }
        }

        /**
         * Tocar numa linha da faixa "Em andamento": abre a conversa no chat, o mesmo caminho do "Continuar de onde parou" do
         * detalhe, com a regra do modo Hermes pelo campo `hermes` do cartão da tarefa. Sem o cartão, vale a rota do primeiro turno.
         */
        fun openOther(id: String) {
            viewModelScope.launch {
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

        private fun upsertTurn(
            turns: List<ChatTurn>,
            next: ChatTurn,
        ): List<ChatTurn> = if (turns.any { it.id == next.id }) turns.map { if (it.id == next.id) next else it } else turns + next

        /** Aplica a mudança e acompanha o robô do botão: pensa enquanto há pedido e mostra o desfecho por um instante. */
        private fun commit(change: (ChatUiState) -> ChatUiState) {
            val after = change(mutableState.value)
            if (after.pending != null) {
                botThinking = true
                botTimer?.cancel()
                baseBot = BotState.Thinking
            } else if (botThinking) {
                botThinking = false
                val failed = after.messages.lastOrNull() is ChatMessage.Error
                baseBot = if (failed) BotState.Error else BotState.Done
                botTimer?.cancel()
                botTimer =
                    viewModelScope.launch {
                        delay(if (failed) BOT_ERROR_MS else BOT_DONE_MS)
                        baseBot = BotState.Idle
                        mutableState.value = withBot(mutableState.value)
                    }
            }
            // A escolha de modelo vem sempre do seletor: uma mudança dela que chegou durante esta não se perde.
            mutableState.value = withBot(after).copy(model = models.state.value)
            tryAutoListen()
        }

        private fun withBot(state: ChatUiState): ChatUiState = state.copy(bot = if (state.voice.listening) BotState.Listening else baseBot)

        // region Voz

        /** Sincroniza o campo: a tela diz o que está escrito para a fala ser somada a isso. Não mexe no microfone. */
        fun syncDraft(text: String) {
            draft = text
        }

        /** A pessoa digitou: a primeira tecla desliga o microfone, sem entregar a fala, e ele não liga mais sozinho. */
        fun typed(text: String) {
            draft = text
            userTyped = true
            autoListen = false
            dictation.cancel()
            refreshVoice()
        }

        /** O botão do microfone: parado, liga (e mostra os erros); ouvindo, para e a transcrição vai para o campo. */
        fun toggleVoice() {
            if (dictation.state.value.listening) {
                dictation.stop()
                refreshVoice()
                return
            }
            val current = mutableState.value
            if (!current.ready || current.pending != null) return
            beginListening(auto = false)
        }

        /** A resposta do pedido de permissão do sistema. Negada, só explica quando a pessoa foi quem tocou no microfone. */
        fun microphoneResult(granted: Boolean) {
            if (!askingPermission) return
            askingPermission = false
            val auto = askedByAuto
            if (!granted) {
                permissionDenied = true
                if (!auto) permissionNotice = speechErrorMessage(SpeechError.NotAllowed)
                refreshVoice()
                return
            }
            permissionDenied = false
            val current = mutableState.value
            if (!current.open || (auto && (userTyped || current.pending != null))) {
                refreshVoice()
                return
            }
            dictation.start()
        }

        /** A tela saiu de vista ou o chat fechou: o microfone desliga. */
        fun pauseVoice() {
            autoListen = false
            dictation.cancel()
            refreshVoice()
        }

        override fun onCleared() {
            dictation.cancel()
            super.onCleared()
        }

        private fun beginListening(auto: Boolean) {
            if (!speech.available) return
            quietVoice = auto
            permissionNotice = null
            if (!microphone.isGranted()) {
                // Negada uma vez, o chat não volta a pedir sozinho a cada abertura; só um toque no microfone pede de novo.
                if (auto && permissionDenied) return
                askedByAuto = auto
                askingPermission = true
                refreshVoice()
                return
            }
            dictation.start()
        }

        private fun tryAutoListen() {
            if (!autoListen) return
            if (userTyped) {
                autoListen = false
                return
            }
            val current = mutableState.value
            if (!current.open || !current.ready || current.pending != null) return
            autoListen = false
            beginListening(auto = true)
        }

        /**
         * O que a pessoa disse e o silêncio enviou: a fala que manda parar não vai, o resto vai para a IA. Depois da resposta
         * o microfone fica desligado; quem quer falar de novo toca nele.
         */
        private fun sendSpoken(transcript: String) {
            if (isStopSpeech(transcript)) return
            val text = appendTranscript(draft, transcript)
            if (parseCommand(text) == null && sendWithWindow(text)) {
                fillPrompt("")
                return
            }
            // Um comando "/" ou a IA ocupada: o que foi dito cai no campo para a pessoa decidir.
            fillPrompt(text)
        }

        private fun fillPrompt(text: String) {
            draft = text
            mutablePromptEdits.tryEmit(text)
        }

        private fun refreshVoice() {
            val heard = dictation.state.value
            val message = heard.error?.let(::speechErrorMessage)
            val notice = permissionNotice ?: if (!quietVoice) message else null
            val voice = VoiceUiState(speech.available, heard.listening, heard.heard, notice, askingPermission)
            if (voice != mutableState.value.voice) mutableState.value = withBot(mutableState.value.copy(voice = voice))
        }

        // endregion
    }
