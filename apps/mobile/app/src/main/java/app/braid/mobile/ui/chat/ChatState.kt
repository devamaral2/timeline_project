package app.braid.mobile.ui.chat

import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.agentrun.RunConversation
import app.braid.mobile.domain.chat.AgentChatStep
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ClaudeCommand
import app.braid.mobile.domain.chat.CommandProjects
import app.braid.mobile.domain.chat.CommandReader
import app.braid.mobile.domain.chat.LocalResponder
import app.braid.mobile.domain.chat.ModelPicker
import app.braid.mobile.domain.chat.ModelSelectorState
import app.braid.mobile.domain.chat.PersonCommand
import app.braid.mobile.domain.chat.isClaudeCode
import app.braid.mobile.domain.chat.localName
import app.braid.mobile.domain.chat.modelName
import app.braid.mobile.domain.chat.personCommandsFor
import app.braid.mobile.domain.externalwrite.CONTINUATION_PREFIX
import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AgentTrace
import app.braid.mobile.domain.request.AnswerTo
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestEntity
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.RequestScheduledTask
import app.braid.mobile.domain.request.TurnCacheSummary
import app.braid.mobile.domain.request.TurnResponder
import app.braid.mobile.domain.request.keepChatText
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.ui.externalwrite.ExternalWritesState
import app.braid.mobile.ui.taskedit.ScheduledActivation

/** Uma linha da conversa. */
sealed interface ChatMessage {
    val id: String

    data class User(
        override val id: String,
        val text: String,
        val failed: Boolean = false,
        /** A mensagem é o toque numa opção da pergunta do Roteador (spec #509). */
        val answerTo: AnswerTo? = null,
        /** A pessoa leu o aviso de dado sensível e enviou mesmo assim; o reenvio depois de uma falha leva o mesmo. */
        val allowSensitive: Boolean = false,
    ) : ChatMessage

    /** A resposta (ou um aviso do chat, como o do modo Hermes): markdown, sempre texto puro. */
    data class Assistant(
        override val id: String,
        val text: String,
        val entities: List<RequestEntity> = emptyList(),
        /** Quem respondeu (modo modelo): a conversa a encabeça como "Conversa" e o diz no rodapé dela. */
        val model: TurnResponder? = null,
        /** O projeto da conversa, ao lado de quem respondeu. */
        val project: Project? = null,
        /** No chat local, o programa do computador que respondeu. */
        val local: LocalResponder? = null,
        /** As tarefas agendadas que a resposta criou ou alterou. */
        val scheduledTasks: List<RequestScheduledTask> = emptyList(),
        /** A execução que respondeu: os pedidos de aprovação dela vão logo abaixo (ADR 0095). */
        val runId: String? = null,
    ) : ChatMessage

    /**
     * [messageId] é o id da mensagem que falhou (o que a API guarda como `clientMessageId`); [reuseMessageId] diz se "Tentar
     * de novo" reenvia com o mesmo id (a API devolve o pedido que já aceitou) ou abre um novo. Com [failureCode] de dado
     * sensível, reenviar é "Enviar mesmo assim".
     */
    data class Error(
        override val id: String,
        val text: String,
        val retryText: String,
        val messageId: String,
        val reuseMessageId: Boolean,
        /** Por que falhou; os erros do modelo da pessoa levam o atalho para Configurações. */
        val failureCode: ChatFailureCode? = null,
    ) : ChatMessage

    /** A caixa de processo: [request] é nulo até o servidor responder o primeiro estado. */
    data class Process(
        override val id: String,
        val request: AgentRequest?,
    ) : ChatMessage

    /** Os passos do modelo (ferramentas e pensamentos), ao vivo e depois do fim do turno. */
    data class AgentSteps(
        override val id: String,
        val steps: List<AgentChatStep>,
        val running: Boolean,
    ) : ChatMessage
}

/** O rastro de um pedido, para a aba "Processo": um por pedido enviado, na ordem da conversa. */
data class ChatTurn(
    /** O id da mensagem do usuário. */
    val id: String,
    val request: String,
    val route: RequestRoute,
    val running: Boolean,
    val trace: AgentTrace?,
    val cache: TurnCacheSummary? = null,
)

data class ChatPending(
    val id: String,
    val label: String?,
    /** O pedido aceito pela API (o que o botão de cancelar cancela); ausente até a API aceitar. */
    val requestId: String? = null,
)

/**
 * Uma conversa deixada com o "+" que ainda tem turno rodando: a faixa "Em andamento" da conversa nova mostra o [title] e o
 * [status]. [id] é o da conversa (a tarefa `chat`).
 */
data class ChatOther(
    val id: String,
    val title: String,
    val status: TaskStatus,
)

/**
 * A conversa (tarefa `chat`) que o chat abriu pelo detalhe: [model] é o que a conversa fixou no modo modelo (o nome dele é
 * o título do chat).
 */
data class OpenedConversation(
    val id: String,
    val title: String,
    val model: ModelSelection? = null,
    /** O chat local (rota `local`, ADR 0032): a conversa só se lê aqui; o campo fica desligado e só a situação muda. */
    val local: Boolean = false,
    /** No chat local, o programa do computador que respondeu. */
    val responder: LocalResponder? = null,
    /**
     * Na conversa com o modelo de um computador ligado (ADR 0093): o computador que guarda o histórico dela. Com ele a conversa
     * continua pelo app; sem ele (desligado, removido, outro programa) só se lê.
     */
    val machine: ConversationMachine? = null,
)

/** O computador da conversa `local-model` que continua: [name] é o que o chat mostra (o web guarda o do modelo escolhido). */
data class ConversationMachine(
    val id: String,
    val name: String,
)

/**
 * O que a tela faz uma vez depois de abrir a conversa (spec 364, ticket 367): rolar até o turno [turnId] e destacá-lo (nulo
 * quando a execução pedida não está entre os turnos lidos: a conversa fica no fim) e, com [focus], focar o campo de mensagem.
 * [nonce] distingue um pedido do outro sobre a mesma conversa.
 */
data class ChatOpenTarget(
    val turnId: String?,
    val focus: Boolean,
    val nonce: Int,
)

/** O estado do robô do botão do agente: segue o chat mesmo com ele fechado. */
enum class BotState { Idle, Listening, Thinking, Done, Error }

/** "Conversa" mostra as respostas; "Processo", a linha do tempo de cada pedido. */
enum class ChatPane { Conversation, Process }

/** A voz do chat: o microfone aberto, o que já foi ouvido e o que a pessoa precisa saber dele. */
data class VoiceUiState(
    /** O aparelho reconhece fala; sem isso o botão do microfone nem aparece. */
    val available: Boolean = false,
    val listening: Boolean = false,
    /** O que a sessão já ouviu (frases fechadas e a que ainda sai): aparece no campo enquanto o microfone está aberto. */
    val heard: String = "",
    /** O erro de voz que a pessoa vê: só quando foi ela quem tocou no microfone. */
    val notice: String? = null,
    /** A tela deve mostrar o pedido de permissão do sistema e devolver a resposta em `microphoneResult`. */
    val askPermission: Boolean = false,
)

/** A rota de uma conversa: o agente dela, ou nulo no assistente da agenda. */
data class ConversationRoute(
    val agent: ChatAgent?,
)

/** O log da execução do turno da mensagem [messageId], lido para o computador; [active] enquanto o turno anda. */
data class ChatRun(
    val messageId: String,
    val runId: String,
    val conversation: RunConversation = RunConversation.Empty,
    val active: Boolean = true,
)

data class ChatUiState(
    val open: Boolean = false,
    /** O turno que o chat acompanha ou acabou de acompanhar, para o aviso do computador e o atalho da tela. */
    val run: ChatRun? = null,
    val messages: List<ChatMessage> = emptyList(),
    val pending: ChatPending? = null,
    val turns: List<ChatTurn> = emptyList(),
    /**
     * O agente que recebe as mensagens: um comando de modelo (`/modelo`, `/claude`…) liga o modo até `/app`, ou
     * até começar de novo. `null` é o assistente da agenda.
     */
    val agentMode: ChatAgent? = null,
    /** A escolha de modelo do app: o que o servidor oferece e a escolha atual (cada troca vale já e fica no aparelho). */
    val model: ModelSelectorState = ModelSelectorState(),
    /** Há usuário: sem ele nada é enviado. */
    val ready: Boolean = false,
    val signedOut: Boolean = false,
    val bot: BotState = BotState.Idle,
    val pane: ChatPane = ChatPane.Conversation,
    /** A janela livre da Agenda que abriu o chat: vai anexada ao campo e ao próximo pedido. */
    val freeWindow: FreeWindow? = null,
    val todayKey: String = "",
    /** As outras conversas com turno rodando, que o chat acompanha por trás; vazia, a faixa "Em andamento" some. */
    val others: List<ChatOther> = emptyList(),
    /**
     * O id da conversa da tela (o `requestId` que a API aceitou: o da conversa, não o de uma tarefa), para identificar a conversa da tela;
     * nulo até a API aceitar a primeira mensagem (e depois do "+").
     */
    val taskId: String? = null,
    /** A conversa aberta pelo detalhe da tarefa; nula na que nasceu aqui. */
    val conversation: OpenedConversation? = null,
    /** O modelo que o servidor gravou na conversa da tela (o do último pedido); nulo enquanto não há conversa. */
    val conversationModel: ModelSelection? = null,
    val voice: VoiceUiState = VoiceUiState(),
    /**
     * A escolha da conversa da tela para os próximos turnos (Revisada, Guardada ou nenhuma), lida do servidor a cada vista do
     * pedido; nula enquanto a conversa não existe.
     */
    val review: TaskSituation? = null,
    /** Um toque nos ícones está sendo gravado: o ícone já mostra a escolha nova e uma vista atrasada não a desfaz. */
    val savingReview: Boolean = false,
    /** O "Ativar" dos cartões de tarefa agendada, pelo id da tarefa: em voo, aceito ou recusado. */
    val activations: Map<String, ScheduledActivation> = emptyMap(),
    /** Os comandos `/` do Claude Code da assinatura que a API anuncia (ADR 0037); a barra "/" só os mostra em [claudeCodeActive]. */
    val claudeCommands: List<ClaudeCommand> = emptyList(),
    /** Os comandos que a pessoa pode mandar como mensagem (ADR 0106); a barra "/" mostra os de [personCommandsShown]. */
    val personCommands: List<PersonCommand> = emptyList(),
    /** Os projetos da pessoa, para o `/projects`. */
    val commandProjects: CommandProjects = CommandProjects(),
    /**
     * O painel do assistente do celular: a mensagem fora de um modo fica no assistente da agenda mesmo com a assinatura do
     * Claude escolhida, porque o painel mostra um cartão por registro criado e o Claude Code não cria registros.
     */
    val agendaAssistantOnly: Boolean = false,
    /** A rota que a conversa da tela fixou no primeiro turno; nula sem conversa. */
    val conversationRoute: ConversationRoute? = null,
    /** O pedido de abrir a conversa num turno e/ou com o foco no campo; a tela o cumpre uma vez e o consome. */
    val openTarget: ChatOpenTarget? = null,
    /** O texto recusado por dado sensível, para voltar ao campo; a tela o põe lá uma vez e o consome. */
    val refusedText: String? = null,
    /** Os pedidos de aprovação da conversa da tela (ADR 0095). */
    val writes: ExternalWritesState = ExternalWritesState(),
) {
    private val runIds: Set<String> by lazy { messages.mapNotNull { it.runId() }.toSet() }

    /** Os cartões da execução da mensagem [message], logo abaixo dela. */
    fun writesOf(message: ChatMessage): List<ExternalWrite> {
        val runId = message.runId() ?: return emptyList()
        return writes.requests.filter { it.runId == runId }
    }

    /** Os pedidos de uma execução que não está entre as mensagens: vão no fim da conversa. */
    val unplacedWrites: List<ExternalWrite> get() = writes.requests.filter { it.runId !in runIds }

    /** Um turno parou esperando a pessoa (a pergunta do Roteador, com opções, não é um pedido): a falha ao ler aparece. */
    val awaitsApproval: Boolean
        get() =
            messages.any { message ->
                val request = (message as? ChatMessage.Process)?.request ?: return@any false
                request.status == TaskStatus.Waiting && request.options.isEmpty()
            }

    private fun ChatMessage.runId(): String? =
        when (this) {
            is ChatMessage.Process -> request?.runId
            is ChatMessage.Assistant -> runId
            else -> null
        }

    val isConversation: Boolean get() = messages.isNotEmpty()

    /** As perguntas do Roteador na conversa (spec #509), pelo id da caixa de processo de cada uma. */
    val questions: Map<String, QuestionState> by lazy { questionsOf(this) }

    /** Há uma pergunta do Roteador esperando: o campo convida a responder escrevendo. */
    val asking: Boolean get() = questions.values.any { it.waiting }

    /** A linha de status diz "Escolhendo o agente..." em vez do passo do pedido. */
    val choosing: Boolean get() = !voice.listening && pending != null && choosingAgent(messages, pending.id)

    /**
     * O [run] só vale enquanto a mensagem dele é a última da pessoa na conversa da tela (o "+" e outra conversa o escondem), e
     * anda enquanto o turno dela roda.
     */
    val shownRun: ChatRun?
        get() {
            // O turno que continua a conversa não tem mensagem da pessoa: vale ele enquanto é o último.
            val last =
                turns.lastOrNull()?.id?.takeIf { it.startsWith(CONTINUATION_PREFIX) }
                    ?: messages.lastOrNull { it is ChatMessage.User }?.id
            val shown = run?.takeIf { it.messageId == last } ?: return null
            return shown.copy(active = shown.active && turns.any { it.id == shown.messageId && it.running })
        }

    /**
     * O chat local só se lê: o campo de mensagem, o microfone e os botões de escolha ficam desligados. A conversa com o modelo de
     * um computador ligado (ADR 0093) continua pelo app: só ela sai daqui.
     */
    val readOnly: Boolean get() = conversation?.local == true && conversation.machine == null

    /** A conversa que continua no computador da pessoa: só texto, sem arquivos nem ferramentas. */
    val localContinues: Boolean get() = conversation?.local == true && conversation.machine != null

    /** A seta do campo vira o quadrado que cancela o pedido em curso; o chat local só se cancela no computador dele (a API responde 409). */
    val canCancel: Boolean get() = pending?.requestId != null && !readOnly

    /** A linha de status (o robô e o texto) some com a conversa parada: fica no início, ouvindo, com um pedido em curso ou com erro. */
    val statusShown: Boolean
        get() = !isConversation || voice.listening || pending != null || messages.lastOrNull() is ChatMessage.Error

    /** Os ícones Revisada e Guardada só existem numa conversa que já é tarefa `chat`, embaixo da última resposta e com o turno fechado. */
    val reviewMarksShown: Boolean
        get() =
            review != null &&
                pending == null &&
                (messages.lastOrNull() is ChatMessage.Assistant || messages.lastOrNull() is ChatMessage.Process)

    /** Quem responde: o assistente da agenda ou, no modo modelo de uma conversa que fixou um, o nome dele. */
    val responderName: String
        get() {
            val fixed = conversation?.model
            return when {
                readOnly -> localName(conversation?.responder)
                agentMode == null -> "Assistente"
                agentMode == ChatAgent.Model && fixed != null -> modelName(model.options, fixed)
                else -> agentMode.title
            }
        }

    /**
     * A próxima mensagem roda pelo Claude Code da assinatura (ADR 0037), pela mesma regra do envio: a conversa do assistente
     * segue nele fora de um modo, e nas demais rotas vale o que o seletor mostra (o modelo da conversa, ou o que a pessoa
     * trocou nela). A barra "/" oferece também os comandos dele. No painel do assistente ([agendaAssistantOnly]), nunca.
     */
    val claudeCodeActive: Boolean
        get() {
            // O chat local só se lê: não há próxima mensagem.
            if (readOnly || agendaAssistantOnly) return false
            // Um modelo do computador responde pelo computador, não pelo Claude Code.
            if (model.local != null || localContinues) return false
            val route = conversationRoute
            // Fora de um modo, a conversa do assistente segue nele, com o modelo dela ou sem nenhum.
            if (route != null && route.agent == null && agentMode == null) return false
            // O seletor mostra o modelo da conversa e a troca feita nela: é ele que o envio leva.
            return isClaudeCode(model.selection)
        }

    /** Os comandos do Claude Code que a barra "/" pode oferecer agora: nenhum fora da escolha da assinatura. */
    val claudeCommandsShown: List<ClaudeCommand> get() = if (claudeCodeActive) claudeCommands else emptyList()

    /** Quem lê a próxima mensagem: decide os comandos da pessoa que a barra "/" oferece. */
    val commandReader: CommandReader
        get() =
            when {
                model.local != null || localContinues -> CommandReader.Local
                claudeCodeActive -> CommandReader.Claude
                agentMode != null -> CommandReader.Model
                else -> CommandReader.Agents
            }

    val personCommandsShown: List<PersonCommand> get() = personCommandsFor(personCommands, commandReader)

    /**
     * O seletor de modelo do campo: existe com as opções do servidor lidas, no assistente da agenda (a escolha vai em cada
     * pedido) e no modo modelo.
     */
    val picker: ModelPicker? get() = model.picker
}

/**
 * O campo depois de "Tentar de novo" ou "Enviar mesmo assim" no erro [errorId]. Enviada mesmo assim, a mensagem recusada sai do
 * campo, para onde [restored] tinha voltado, se a pessoa não mexeu nela.
 */
internal fun fieldAfterRetry(
    field: String,
    restored: String?,
    messages: List<ChatMessage>,
    errorId: String,
): String {
    val error = messages.lastOrNull() as? ChatMessage.Error
    val sentAnyway = error?.id == errorId && error.failureCode == ChatFailureCode.SensitiveData
    return if (sentAnyway && restored != null && field == keepChatText(restored)) "" else field
}
