package app.braid.mobile.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.agentrun.RunLog
import app.braid.mobile.domain.agents.PersonAgentsStore
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.ClaudeCommandCatalog
import app.braid.mobile.domain.chat.CommandChoice
import app.braid.mobile.domain.chat.CommandProjects
import app.braid.mobile.domain.chat.CommandReader
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.Picked
import app.braid.mobile.domain.chat.choosingCommand
import app.braid.mobile.domain.chat.messageWithWindow
import app.braid.mobile.domain.chat.parseChatCommand
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteFilter
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.speech.GrantedMicrophone
import app.braid.mobile.domain.speech.MicrophonePermission
import app.braid.mobile.domain.speech.NoSpeechRecognizer
import app.braid.mobile.domain.speech.SpeechRecognizer
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.transcription.TranscriptionRepository
import app.braid.mobile.ui.externalwrite.ExternalWritesController
import app.braid.mobile.ui.taskedit.ScheduledActivation
import app.braid.mobile.ui.taskedit.activation
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * A conversa com o agente. Vive acima da folha (o `ViewModel` é da atividade): fechar o chat ou trocar de tela não apaga a
 * conversa nem derruba a resposta em andamento; só "Nova conversa" a zera. Cada mensagem vira um pedido na API (rota por
 * passos) ou, depois de `/hermes` ou de um comando de modelo (`/modelo`, `/claude`, `/openai`, `/openrouter`), vai ao Hermes ou
 * ao modelo escolhido (ADR 0019); o pedido é acompanhado até o fim e a caixa de processo mostra cada passo. A escolha de
 * provedor, modelo e esforço ([ModelSelector]) aparece no campo desde que o chat abre e vai também nos pedidos por passos.
 *
 * Este arquivo só expõe a API da tela e liga as peças: o estado dividido fica em [ChatStore], o acompanhamento do pedido em
 * [ChatFollower], o envio em [ChatSender], a conversa da tela em [ChatConversations] e o microfone em [ChatVoiceController].
 */
@HiltViewModel
class ChatViewModel
    @Inject
    constructor(
        private val repository: ChatRepository,
        private val session: SessionRepository,
        private val clock: AppClock,
        polling: ChatPolling,
        private val models: ModelSelector,
        transcription: TranscriptionRepository,
        private val scheduledTasks: ScheduledTaskRepository,
        private val speech: SpeechRecognizer = NoSpeechRecognizer,
        microphone: MicrophonePermission = GrantedMicrophone,
        runLog: RunLog = RunLog.None,
        personAgents: PersonAgentsStore,
        machines: MachinesRepository,
        private val projects: ProjectRepository,
        externalWrites: ExternalWriteRepository,
    ) : ViewModel() {
        private val store = ChatStore(viewModelScope, models, clock)
        private val follower = ChatFollower(store, repository, polling, viewModelScope, runLog)
        private val writes = ExternalWritesController(externalWrites, viewModelScope) { conversations.followContinuation(it) }
        private val conversations: ChatConversations =
            ChatConversations(store, follower, repository, machines, viewModelScope, polling) { writes.show(null) }
        private val sender = ChatSender(store, follower, repository, transcription, conversations, machines, viewModelScope)
        private val voice = ChatVoiceController(store, speech, microphone, viewModelScope, ::sendWithWindow)
        private val claudeCommands = ClaudeCommandCatalog(repository, clock)

        /** Os agentes do menu do seletor de modelo. */
        val agentActions = AgentActions(personAgents.state, personAgents::load, personAgents::choose)

        private val mutableState = store.mutableState
        val state: StateFlow<ChatUiState> = mutableState.asStateFlow()

        /** Um pedido mexeu em registros (ou pode ter mexido): as telas que mostram tarefas se releem. */
        val entitiesChanged: SharedFlow<Unit> = store.mutableEntitiesChanged.asSharedFlow()

        /** O texto novo do campo quando a voz o muda (a transcrição, ou o campo limpo ao enviar o que foi dito). */
        val promptEdits: SharedFlow<String> = voice.promptEdits

        /** O campo começa com "/" (a barra de comandos aberta). */
        private val askingCommands = MutableStateFlow(false)

        /** O campo tem `/projects ` (a escolha do projeto aberta). */
        private val askingProjects = MutableStateFlow(false)

        init {
            store.onCommitted = voice::tryAutoListen
            voice.observe()
            observeExternalWrites()
            // A escolha de modelo é do app inteiro: a troca feita na barra de um detalhe aparece aqui também.
            viewModelScope.launch { models.state.collect { model -> mutableState.update { it.copy(model = model) } } }
            // Com a assinatura do Claude na conversa (ADR 0037), a barra "/" oferece também os comandos do Claude Code: o chat os
            // lê ao abrir e a cada troca para ela (a lista fica guardada por cinco minutos).
            viewModelScope.launch {
                mutableState
                    .map { it.open && it.ready && it.claudeCodeActive }
                    .distinctUntilChanged()
                    .collect { active -> if (active) loadClaudeCommands() }
            }
            observeCommandLists()
            viewModelScope.launch {
                session.state.collect { current ->
                    val id = (current as? SessionState.SignedIn)?.user?.userId
                    if (id != store.userId) {
                        // Outra conta (ou nenhuma) não herda a conversa da anterior, nem a lista de comandos dela.
                        if (store.userId != null) {
                            conversations.reset()
                            writes.forget()
                            // As opções e a escolha são da pessoa: a conta que entra lê as dela.
                            models.forget()
                            personAgents.forget()
                            follower.stopBackground()
                            mutableState.update {
                                it.copy(
                                    claudeCommands = emptyList(),
                                    personCommands = emptyList(),
                                    commandProjects = CommandProjects(),
                                )
                            }
                        }
                        store.userId = id
                        // A sessão que chega com o chat já aberto lê as opções que a abertura não pôde ler.
                        if (mutableState.value.open) loadModels()
                    }
                    mutableState.value = mutableState.value.copy(ready = id != null, signedOut = current is SessionState.SignedOut)
                    voice.tryAutoListen()
                }
            }
        }

        /**
         * Os pedidos de aprovação da conversa da tela (ADR 0095): relidos quando um turno entra ou acaba, como o web. A falha
         * ao ler só aparece onde um turno espera a pessoa.
         */
        private fun observeExternalWrites() {
            viewModelScope.launch { writes.state.collect { read -> mutableState.update { it.copy(writes = read) } } }
            viewModelScope.launch {
                mutableState
                    .map { Triple(it.taskId, "${it.messages.lastOrNull()?.id}:${it.pending?.id}", it.awaitsApproval) }
                    .distinctUntilChanged()
                    .collect { (conversation, key, expected) ->
                        writes.show(conversation?.let(ExternalWriteFilter::Thread), key, expected)
                    }
            }
        }

        /** "Aprovar", "Recusar" e "Sempre permitir" de um cartão. */
        fun decideExternalWrite(
            requestId: String,
            decision: ExternalWriteDecision,
        ) = writes.decide(requestId, decision)

        /** "Cancelar" no aviso do repositório público. */
        fun dismissExternalWriteWarning(requestId: String) = writes.dismissWarning(requestId)

        /** "Tentar de novo" da falha ao ler os pedidos. */
        fun reloadExternalWrites() = writes.reload()

        // region Abrir e fechar

        /** Abre o chat e volta a acompanhar os pedidos que ainda rodam. */
        fun open() {
            mutableState.value = mutableState.value.copy(open = true, todayKey = dayKeyOf(clock.now()))
            // Aberto pela pessoa, o chat já começa ouvindo (se dá para falar com a IA agora).
            voice.armAutoListen()
            conversations.recover()
            // A decisão pode ter sido tomada em outra tela ou em outro aparelho.
            writes.reload()
            loadModels()
        }

        /**
         * Abrir o chat (e começar uma conversa nova) lê o que o servidor oferece: com as opções, o campo mostra o seletor e
         * cada pedido leva a escolha. Sem elas (modo modelo desligado, rede) o campo fica simples, e a próxima abertura tenta
         * de novo. O `/model` enviado antes de as opções chegarem também pede a leitura.
         */
        fun loadModels() {
            if (store.userId == null) return
            viewModelScope.launch { models.load() }
        }

        /**
         * Uma falha ao ler deixa a lista como estava: a mensagem com `/` continua indo ao Claude Code, só sem a lista. A
         * leitura é da entrada que a pediu (a sessão atual, comparada pela instância): uma troca de conta no meio, mesmo de
         * ida e volta, a descarta sem guardar.
         */
        private fun loadClaudeCommands() {
            val user = store.userId ?: return
            val current = currentSession() ?: return
            viewModelScope.launch {
                val commands =
                    try {
                        claudeCommands.load(user, current)
                    } catch (_: ChatRequestException) {
                        return@launch
                    } ?: return@launch
                if (current()) mutableState.update { it.copy(claudeCommands = commands) }
            }
        }

        /** Diz se a sessão de agora ainda é a do app; `null` sem ninguém. */
        private fun currentSession(): (() -> Boolean)? {
            val signedIn = session.state.value as? SessionState.SignedIn ?: return null
            if (signedIn.user.userId != store.userId) return null
            return { session.state.value === signedIn }
        }

        /**
         * Os comandos da pessoa e os projetos são lidos cada vez que a barra "/" os pede: a skill que ela acabou de ligar em Agentes
         * já aparece. Enquanto a leitura anda vale a anterior, e uma falha a deixa como estava.
         */
        private fun observeCommandLists() {
            viewModelScope.launch {
                val readable =
                    mutableState.map {
                        it.open &&
                            it.ready &&
                            !it.agendaAssistantOnly &&
                            (it.commandReader == CommandReader.Agents || it.commandReader == CommandReader.Model)
                    }
                combine(askingCommands, readable) { asking, reads -> asking && reads }
                    .distinctUntilChanged()
                    .collect { asked -> if (asked) loadPersonCommands() }
            }
            viewModelScope.launch { askingProjects.collect { asked -> if (asked) loadCommandProjects() } }
        }

        private fun loadPersonCommands() {
            val current = currentSession() ?: return
            viewModelScope.launch {
                val commands =
                    try {
                        repository.personCommands()
                    } catch (_: ChatRequestException) {
                        return@launch
                    }
                if (current()) mutableState.update { it.copy(personCommands = commands) }
            }
        }

        private fun loadCommandProjects() {
            val current = currentSession() ?: return
            viewModelScope.launch {
                val read =
                    try {
                        CommandProjects(CommandProjects.Status.Ready, projects.list())
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        mutableState.value.commandProjects
                            .takeIf { it.status == CommandProjects.Status.Ready } ?: CommandProjects(CommandProjects.Status.Failed)
                    }
                if (current()) mutableState.update { it.copy(commandProjects = read) }
            }
        }

        /**
         * O chat do painel do assistente do celular: a mensagem fora de um modo vai sempre ao assistente da agenda, nunca ao
         * Claude Code da assinatura (ADR 0037), e a barra "/" não lê os comandos dele.
         */
        fun keepOnAgendaAssistant() {
            mutableState.update { it.copy(agendaAssistantOnly = true) }
        }

        fun close() {
            voice.pauseVoice()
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

        /** "Ativar" do cartão de uma tarefa agendada. O pedido em voo ou já aceito não se repete. */
        fun activateScheduledTask(taskId: String) {
            val current = mutableState.value.activations[taskId]
            if (current?.activating == true || current?.activated == true) return
            mutableState.update { it.copy(activations = it.activations + (taskId to ScheduledActivation(activating = true))) }
            viewModelScope.launch {
                val activation = scheduledTasks.activation(taskId)
                mutableState.update { it.copy(activations = it.activations + (taskId to activation)) }
            }
        }

        // region Enviar

        /** Envia o que a pessoa escreveu no campo: com a janela livre anexada, ela vai escrita na frente. */
        fun submit(draft: String): Boolean {
            val sent = sendWithWindow(draft)
            // Enviar pelo teclado ou pelo botão é pedido de texto: fecha o microfone.
            if (sent) voice.cancelDictation()
            return sent
        }

        private fun sendWithWindow(text: String): Boolean {
            // Um comando de modo (`/modelo`, `/app`) só é lido no começo da mensagem: vai sem a janela.
            val window = mutableState.value.freeWindow.takeIf { parseChatCommand(text) == null }
            val message = if (window != null) messageWithWindow(window, text) else text
            if (window != null) store.windowDraft = message.trim() to text
            val sent = send(message)
            if (sent && window != null) clearFreeWindow()
            return sent
        }

        /** Envia uma mensagem; `false` quando está vazia, sem usuário ou com um pedido em andamento. */
        fun send(text: String): Boolean = sender.send(text)

        /** O toque numa opção da pergunta do Roteador (a caixa [processId]); `false` quando ela já não aceita o toque. */
        fun answer(
            processId: String,
            optionId: String,
        ): Boolean {
            val sent = sender.answer(processId, optionId)
            if (sent) voice.cancelDictation()
            return sent
        }

        /** Tira o pedido que falhou e o erro dele, e manda o texto de novo (com o mesmo id, se a falha foi de rede). */
        fun retry(errorId: String) = sender.retry(errorId)

        /** A escolha do seletor: vale já e vai nos pedidos seguintes da conversa, sem mudar o padrão da pessoa. */
        fun choose(picked: Picked) = models.choose(picked)

        /** O modelo do computador escolhido no seletor da conversa (ADR 0093): vale já e vai nas mensagens seguintes. */
        fun chooseLocal(choice: LocalModelChoice) = models.chooseLocal(choice)

        /** A estrela de uma linha do seletor: guarda o modelo nos favoritos ou o tira de lá, sem escolhê-lo. */
        fun toggleFavorite(modelId: String) {
            viewModelScope.launch { models.toggleFavorite(modelId) }
        }

        /**
         * Um toque em Revisada ou Guardada (os ícones embaixo da última resposta): liga o que estava desligado ou, no que estava
         * ligado, desliga os dois. A mudança aparece antes da gravação e volta se ela falhar; outro toque durante a gravação
         * não faz nada.
         */
        fun toggleReview(tapped: TaskSituation) = conversations.toggleReview(tapped)

        // endregion

        // region Acompanhar e recomeçar

        /** O app está à vista (resumido) ou não; fora de vista o chat deixa de reler o pedido e retoma ao voltar. */
        fun setVisible(value: Boolean) {
            store.visible.value = value
            writes.setVisible(value)
        }

        /** Cancela o pedido aberto pela API. O que já foi gravado continua gravado; o pedido termina como cancelado. */
        fun cancel() = follower.cancel()

        /**
         * Abre no chat uma conversa que já existe (a tarefa `chat`, pelo "Continuar de onde parou" do detalhe): lê os turnos e
         * os mostra em ordem, no modo que a conversa fixou, de modo que a próxima mensagem é mais um turno dela.
         * Sem a conversa, o chat avisa e fica como estava. [runId] é a execução da thread que o chat leva ao turno dela (rolado e
         * destacado, uma vez) e [focus] põe o foco no campo ("Responder"); sem eles, abre no fim.
         */
        fun openConversation(
            id: String,
            runId: String? = null,
            focus: Boolean = false,
        ) = conversations.openConversation(id, runId, focus)

        /** A tela cumpriu o pedido de turno e de foco da conversa aberta: tira-o, para o destaque e o foco valerem uma vez só. */
        fun consumeOpenTarget() = conversations.consumeOpenTarget()

        /** A tela pôs o texto recusado de volta no campo. */
        fun consumeRefusedText() = store.commit { it.copy(refusedText = null) }

        /**
         * Tocar numa linha da faixa "Em andamento": abre a conversa no chat, o mesmo caminho do "Continuar de onde parou" do
         * detalhe; vale a rota do primeiro turno.
         */
        fun openOther(id: String) = conversations.openOther(id)

        /**
         * Começar de novo é estado local e nunca trava: limpa a tela, a sessão e volta ao assistente da agenda. A conversa
         * que estava rodando não é cancelada: o turno dela segue no servidor e o chat o acompanha por trás, com a faixa
         * "Em andamento" na conversa nova.
         */
        fun startNewConversation() {
            // Sai da conversa e o seletor volta ao padrão da pessoa; as opções são lidas de novo, por trás, para a conversa nova.
            conversations.leaveScreen()
            loadModels()
        }

        // endregion

        // region Voz

        /** Sincroniza o campo: a tela diz o que está escrito para a fala ser somada a isso. Não mexe no microfone. */
        fun syncDraft(text: String) {
            voice.syncDraft(text)
            // A barra "/" que abre lê os comandos de novo: passado o tempo do cache uma skill nova aparece, e uma falha tenta
            // de novo (a lista guardada torna isso barato).
            val asking = text.trimStart().startsWith("/")
            val active = mutableState.value.let { it.open && it.ready && it.claudeCodeActive }
            if (asking && !askingCommands.value && active) loadClaudeCommands()
            askingCommands.value = asking
            askingProjects.value = choosingCommand(text)?.chooses == CommandChoice.Project
        }

        /** A pessoa digitou: a primeira tecla desliga o microfone, sem entregar a fala, e ele não liga mais sozinho. */
        fun typed(text: String) = voice.typed(text)

        /** O botão do microfone: parado, liga (e mostra os erros); ouvindo, para e a transcrição vai para o campo. */
        fun toggleVoice() = voice.toggleVoice()

        /** A resposta do pedido de permissão do sistema. Negada, só explica quando a pessoa foi quem tocou no microfone. */
        fun microphoneResult(granted: Boolean) = voice.microphoneResult(granted)

        /** A tela saiu de vista ou o chat fechou: o microfone desliga. */
        fun pauseVoice() = voice.pauseVoice()

        override fun onCleared() {
            voice.release()
            super.onCleared()
        }

        // endregion
    }
