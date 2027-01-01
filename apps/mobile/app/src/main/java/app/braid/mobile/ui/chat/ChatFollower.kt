package app.braid.mobile.ui.chat

import app.braid.mobile.domain.agentrun.RunLog
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.agentChatStepsOf
import app.braid.mobile.domain.chat.chatFailureText
import app.braid.mobile.domain.chat.isClaudeCode
import app.braid.mobile.domain.machines.isMachineProviderId
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.TurnResponder
import app.braid.mobile.domain.request.currentTurn
import app.braid.mobile.domain.request.endCode
import app.braid.mobile.domain.request.explainedByServer
import app.braid.mobile.domain.request.isTurnAnswered
import app.braid.mobile.domain.request.isTurnRunning
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.task.isSuccessAgentStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * O modelo que a resposta diz que respondeu: o registro do turno ou, sem ele, a escolha do pedido (`answerSource` do web).
 */
internal fun answererOf(
    answeredBy: TurnResponder?,
    model: ModelSelection?,
): TurnResponder? = answeredBy ?: model?.let { TurnResponder(it.provider, it.model, it.effort) }

/**
 * Acompanhar um pedido até o fim: reler o pedido a cada [ChatPolling.intervalMs], mostrar o estado na caixa de processo e no
 * rastro, fechar o pedido com a resposta ou com o erro, e acompanhar por trás as conversas que a tela deixou.
 */
internal class ChatFollower(
    private val store: ChatStore,
    private val repository: ChatRepository,
    private val polling: ChatPolling,
    private val scope: CoroutineScope,
    private val runLog: RunLog,
) {
    private val mutableState = store.mutableState
    private val mutableEntitiesChanged = store.mutableEntitiesChanged
    private val visible = store.visible
    private val following = store.following
    private val background = store.background

    /**
     * Segue o pedido até o fim, a cada [ChatPolling.intervalMs], e desiste depois de [ChatPolling.timeoutMs] (ou de
     * [ChatPolling.claudeCodeTimeoutMs], no turno do Claude Code da assinatura). O pedido já foi aceito pela API; se a consulta
     * falhar, o mesmo id (reenvio do "Tentar de novo") retoma o acompanhamento.
     */
    suspend fun followRequest(
        id: String,
        requestId: String,
    ) {
        var elapsed = 0L
        var failures = 0
        var limit = polling.timeoutMs
        while (id in following) {
            visible.first { it }
            if (id !in following) return
            try {
                val view = repository.request(requestId)
                failures = 0
                // O turno do Claude Code da assinatura roda ferramentas por até 30 minutos (ADR 0037): o chat espera mais. O modelo no
                // computador da pessoa pode ser lento (ele abre, carrega e escreve palavra a palavra), e o programa dele também:
                // espera como o Claude Code.
                val onComputer =
                    view.route == RequestRoute.Local || view.model?.let { isMachineProviderId(it.provider.code) } == true
                if (isClaudeCode(view.model) || onComputer) limit = polling.claudeCodeTimeoutMs
                if (id !in following) return
                if (!isTurnRunning(view.status, view.message)) {
                    readRun(id, view)
                    if (id !in following) return
                    finishRequest(id, view)
                    return
                }
                applyView(id, view)
                readRun(id, view)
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
            if (elapsed > limit) {
                fail(id, ChatFailureCode.ConnectionLost)
                return
            }
            delay(polling.intervalMs)
            elapsed += polling.intervalMs
        }
    }

    /**
     * Lê, do cursor, o log da execução do turno: é dele que vêm o aviso do computador e o atalho da tela. Uma leitura que
     * falha deixa o que havia, e a seguinte tenta de novo.
     */
    private suspend fun readRun(
        id: String,
        view: AgentRequest,
    ) {
        val turn = view.turns.firstOrNull { it.id == id } ?: view.turns.lastOrNull()
        val runId = turn?.runId ?: return
        val before = mutableState.value.run?.takeIf { it.runId == runId } ?: ChatRun(id, runId)
        val conversation =
            try {
                runLog.read(runId, before.conversation)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                return
            }
        if (id !in following) return
        store.commit { it.copy(run = ChatRun(id, runId, conversation, active = isTurnRunning(view.status, view.message))) }
    }

    /**
     * Mostra o estado do pedido na caixa de processo e no rastro da aba "Processo". O pedido por passos que o roteador não
     * reconhece vai ao Hermes: a caixa sai e a conversa segue como no `/hermes`, com os passos do rastro e a resposta. O
     * modo modelo segue do mesmo jeito.
     */
    fun applyView(
        id: String,
        view: AgentRequest,
    ) {
        val processId = "$id-process"
        val agent = ChatAgent.of(view.route)
        store.commit { current ->
            var messages =
                if (agent != null) {
                    current.messages.filter { it.id != processId }
                } else {
                    current.messages.map { if (it.id == processId) ChatMessage.Process(processId, view.currentTurn()) else it }
                }
            // O programa do computador relata aos poucos: o texto até agora entra na conversa como um balão que o fim troca pela
            // resposta. O balão só existe com o turno aberto.
            if (view.route == RequestRoute.Local) {
                val draftId = "$id-draft"
                val draft = if (isTurnRunning(view.status, view.message)) view.currentTurn().draft else null
                messages = messages.filter { it.id != draftId } + listOfNotNull(draft?.let { ChatMessage.Assistant(draftId, it) })
            }
            // O modelo não grava passos: os pensamentos e as ferramentas vêm do rastro, ao vivo e depois do fim.
            if (agent != null) {
                val steps = agentChatStepsOf(view.entries)
                if (steps.isNotEmpty()) {
                    val stepsId = "$id-steps"
                    val message = ChatMessage.AgentSteps(stepsId, steps, isTurnRunning(view.status, view.message))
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
            val label = agent?.let { store.pendingLabel(it, view) }
            current.copy(
                // A escolha de revisão da conversa vem do servidor (ele a muda também pelo detalhe da tarefa e pelo Hermes).
                review = if (current.savingReview) current.review else view.reviewChoice ?: current.review,
                messages = messages,
                turns =
                    current.turns.map {
                        if (it.id ==
                            id
                        ) {
                            it.copy(
                                route = agent?.route ?: RequestRoute.Steps,
                                running = isTurnRunning(view.status, view.message),
                                trace = view.trace,
                                cache = view.cache ?: it.cache,
                            )
                        } else {
                            it
                        }
                    },
                pending =
                    if (label != null && isTurnRunning(view.status, view.message) && pending?.id == id && pending.label != label) {
                        pending.copy(label = label)
                    } else {
                        pending
                    },
            )
        }
    }

    /**
     * O pedido terminou: feito (com a agenda atualizada se algo mudou), parado numa pergunta do agente (a pergunta é a fala
     * dele, e a mensagem seguinte responde), ou falhou / foi cancelado.
     */
    fun finishRequest(
        id: String,
        view: AgentRequest,
    ) {
        applyView(id, view)
        // O turno acabou (respondido, falho ou parado): o texto parcial do programa do computador cede lugar à resposta ou ao aviso.
        store.commit { current -> current.copy(messages = current.messages.filter { it.id != "$id-draft" }) }
        // O cartão novo vale o que o servidor diz: uma ativação feita num cartão anterior da mesma tarefa não o esconde.
        val carded = view.scheduledTasks.map { it.id }.toSet()
        if (carded.isNotEmpty()) store.commit { it.copy(activations = it.activations - carded) }
        // O pedido gastou (ou devolveu) um pedido grátis: o seletor lê o saldo de novo, por trás.
        if (store.models.state.value.free != null) refreshModels()
        if (isTurnAnswered(view.status, view.message)) {
            following -= id
            store.commit { current ->
                val answer =
                    if (ChatAgent.of(view.route) != null) {
                        listOf(
                            ChatMessage.Assistant(
                                "$id-answer",
                                view.message.orEmpty(),
                                model = answererOf(view.currentTurn().answeredBy, view.model),
                                project = view.project,
                                local = view.local.takeIf { view.route == RequestRoute.Local },
                                scheduledTasks = view.scheduledTasks,
                                runId = view.turns.firstOrNull { it.id == id }?.runId ?: view.currentTurn().runId,
                            ),
                        )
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
        // O agente desligado, a recusa por dado sensível e o conteúdo barrado: o servidor escreve o aviso, que diz mais. Na conversa local do modelo
        // do computador, que só se lê, o motivo está escrito na mensagem do turno.
        val agentOff = ChatAgent.of(view.route) != null && view.errorCode == "unavailable"
        val computerReason = view.route == RequestRoute.Local && !view.message.isNullOrBlank()
        val notice = if (agentOff || computerReason || explainedByServer(view.errorCode)) view.message else null
        fail(id, ChatFailureCode.fromCode(endCode(view.status) ?: view.errorCode), notice)
    }

    /**
     * [text] troca o texto do código pelo que o servidor escreveu (o aviso do agente desligado, o da recusa). Recusada por
     * dado sensível, a mensagem não tem "Tentar de novo": o que foi escrito volta ao campo, para a pessoa corrigir. [final]
     * também o tira, quando reenviar não adianta.
     */
    fun fail(
        id: String,
        code: ChatFailureCode,
        text: String? = null,
        final: Boolean = false,
    ) {
        if (id !in following) return
        following -= id
        // Cancelar ou parar o pedido não é falha da mensagem: ela segue sem a marca de "não enviada".
        val stopped = code == ChatFailureCode.Cancelled || code == ChatFailureCode.Interrupted
        val refused = code == ChatFailureCode.SensitiveData
        store.commit { current ->
            val request = current.messages.firstOrNull { it.id == id } as? ChatMessage.User
            current.copy(
                pending = if (current.pending?.id == id) null else current.pending,
                refusedText = if (refused && request != null) store.typedAs(request.text) else current.refusedText,
                messages =
                    current.messages.map {
                        if (it.id == id && it is ChatMessage.User && !stopped) it.copy(failed = true) else it
                    } +
                        ChatMessage.Error(
                            id = "$id-error",
                            text = text ?: chatFailureText(code),
                            retryText = if (final) "" else request?.text.orEmpty(),
                            messageId = id,
                            reuseMessageId = code.resumable,
                            failureCode = code,
                        ),
                // O pedido acabou sem resposta: o rastro para de girar onde estava.
                turns = current.turns.map { if (it.id == id) it.copy(running = false) else it },
            )
        }
        if (code == ChatFailureCode.ConnectionLost) mutableEntitiesChanged.tryEmit(Unit)
        // O total grátis acabou: o seletor deixa de oferecê-lo, e quem já não tem provedor passa a ler o aviso certo.
        if (code == ChatFailureCode.FreeLimitReached) refreshModels()
    }

    /** Relê as opções do modelo por trás (o saldo grátis mudou); o seletor mantém o que já tinha até a resposta. */
    private fun refreshModels() {
        scope.launch { store.models.load() }
    }

    /** Cancela o pedido aberto pela API. O que já foi gravado continua gravado; o pedido termina como cancelado. */
    fun cancel() {
        val current = mutableState.value.pending ?: return
        val requestId = current.requestId ?: return
        scope.launch {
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
     * Acompanha por trás o turno de uma conversa deixada: a cada [ChatPolling.intervalMs] relê o pedido, avisa a agenda
     * quando ele grava um registro (ou, no Hermes e no modelo, quando responde) e mantém a faixa "Em andamento" com o
     * título e o status dele até o fim. Sem sessão ou depois de várias falhas seguidas, deixa de acompanhar.
     */
    fun watchInBackground(
        requestId: String,
        fallbackTitle: String,
    ) {
        if (!background.add(requestId)) return
        scope.launch {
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
    fun stopBackground() {
        background.clear()
        mutableState.update { it.copy(others = emptyList()) }
    }
}
