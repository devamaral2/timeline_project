package app.braid.mobile.domain.request

import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.chat.LocalResponder
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.TaskStatus
import java.time.Instant

/** O tipo de uma entrada do rastro do pedido; [code] é o nome do contrato. */
enum class TraceKind(
    val code: String,
) {
    Request("request"),
    Routing("routing"),
    Thought("thought"),
    Agent("agent"),
    Round("round"),
    Tool("tool"),
    Message("message"),
    Answer("answer"),
    Compaction("compaction"),
    ExternalWrite("external_write"),
    ;

    companion object {
        fun fromCodeOrNull(code: String): TraceKind? = entries.firstOrNull { it.code == code }
    }
}

/** O estado de uma entrada do rastro; [text] é o que o leitor de tela ouve. */
enum class TraceStatus(
    val code: String,
    val text: String,
) {
    Pending("pending", "aguardando"),
    Running("running", "em andamento"),
    Done("done", "concluído"),
    Failed("failed", "falhou"),
    ;

    companion object {
        fun fromCode(code: String): TraceStatus = entries.firstOrNull { it.code == code } ?: Pending
    }
}

/** Um par "Modelo: gpt-x" do resumo de um passo ou do pedido inteiro. */
data class TraceField(
    val label: String,
    val value: String,
)

/** Um bloco de texto do passo (a entrada, o resultado, o raciocínio); [code] pede fonte mono. */
data class TraceSection(
    val title: String,
    val text: String,
    val code: Boolean,
)

/**
 * Uma entrada do rastro: o que o agente fez, em ordem; o texto da tela é o [summary] ou, sem ele, o [label]. A aba "Processo"
 * do chat lê também o estado, a duração, os campos, os blocos de texto e o registro bruto ([rawJson], em JSON legível).
 */
data class TraceEntry(
    val id: String,
    val kind: TraceKind,
    val label: String,
    val source: String?,
    val summary: String?,
    val startedAt: Instant?,
    val status: TraceStatus = TraceStatus.Pending,
    val durationMs: Double? = null,
    val fields: List<TraceField> = emptyList(),
    val sections: List<TraceSection> = emptyList(),
    val rawJson: String = "",
)

enum class TraceRunStatus { Running, Done, Failed }

/** O rastro do pedido inteiro, para a aba "Processo" do chat; a rota por passos e a do modelo falam a mesma forma. */
data class AgentTrace(
    val status: TraceRunStatus,
    val startedAt: Instant?,
    val durationMs: Double?,
    val fields: List<TraceField>,
    val entries: List<TraceEntry>,
    /** Na conversa local, o programa do computador que respondeu. */
    val local: LocalResponder? = null,
)

/** As linhas de uma consulta, já como texto de célula. */
data class QueryTable(
    val columns: List<String>,
    val rows: List<List<String>>,
    val truncated: Boolean,
)

/** Um passo do pedido, com o agente interno que o executa; o [label] já é o texto da tela. */
data class RequestStep(
    val id: String,
    val agent: String,
    val label: String,
    val status: TaskStatus,
    /** As linhas da consulta, só no passo de consulta. */
    val result: QueryTable? = null,
)

/**
 * Por onde o pedido anda: `steps` desdobra em passos e `model` entrega ao modelo que a pessoa escolheu (ADR 0019); `local` é
 * o Claude Code da máquina de origem (ADR 0032), só para leitura; as outras duas o chat não mostra. Um código que o app não
 * conhece (a rota `hermes` das conversas antigas, que o servidor ainda devolve) vira `steps`: a conversa abre como a do
 * assistente, sem modo.
 */
enum class RequestRoute(
    val code: String,
) {
    Steps("steps"),
    Model("model"),
    Voice("voice"),
    Food("food"),

    /** A conversa com o Claude Code da máquina da pessoa (ADR 0032): a API só a registra; o app só a lê. */
    Local("local"),
    ;

    companion object {
        fun fromCode(code: String): RequestRoute = entries.firstOrNull { it.code == code } ?: Steps
    }
}

enum class RequestOperation(
    val code: String,
) {
    Create("create"),
    Update("update"),
    Delete("delete"),
    ;

    companion object {
        fun fromCode(code: String): RequestOperation = entries.firstOrNull { it.code == code } ?: error("Operação desconhecida: $code")
    }
}

enum class EntityKind { Task, Artifact }

/** Uma tarefa ou artefato que o pedido criou, alterou ou apagou. */
data class RequestEntity(
    val kind: EntityKind,
    val id: String,
    val name: String,
    /** Só no artefato; ausente, a tela escreve "Nota". */
    val artifactType: ArtifactType?,
    val operation: RequestOperation,
)

/** A tarefa agendada que o agente criou ou alterou no pedido: o cartão da resposta. */
data class RequestScheduledTask(
    val id: String,
    val name: String,
    /** Só roda depois que a pessoa a ativa (ADR 0081). */
    val awaitingActivation: Boolean,
)

/** O pedido ao agente (`RequestDto`): o que o detalhe da tarefa de agente lê. */
data class AgentRequest(
    val id: String,
    val kind: TaskKind,
    val status: TaskStatus,
    val title: String,
    /** O primeiro pedido da sessão; ausente quando este é o primeiro. */
    val sessionId: String?,
    val createdAt: Instant,
    val updatedAt: Instant,
    /** O que o agente faz agora; some quando o pedido termina. */
    val progress: String?,
    val errorCode: String?,
    val steps: List<RequestStep>,
    val entities: List<RequestEntity>,
    val entries: List<TraceEntry>,
    /** A resposta do agente quando o pedido termina; ausente nos pedidos que só mexem na agenda. */
    val message: String? = null,
    val route: RequestRoute = RequestRoute.Steps,
    /** O que o usuário escreveu ou falou. */
    val text: String? = null,
    /** O rastro com os totais, para a aba "Processo"; [entries] é a lista dele. */
    val trace: AgentTrace? = null,
    /** O provedor, o modelo e o esforço escolhidos para o pedido; ausente quando ele não levou escolha. */
    val model: ModelSelection? = null,
    /** Consumo, cache e economia acumulados no pedido. */
    val cache: TurnCacheSummary? = null,
    /** O projeto do pedido e da tarefa dele; só leitura. */
    val project: Project = Project.Personal,
    /** A situação do pedido que terminou, que o usuário muda; ausente enquanto o pedido está aberto. */
    val situation: TaskSituation? = null,
    /** Só na conversa (`chat`): os turnos em ordem; `text`, `status` e o resto espelham o último. */
    val turns: List<RequestTurn> = emptyList(),
    /** Só na conversa: o turno que o topo do pedido espelha. */
    val turnId: String? = null,
    /** A pergunta do Roteador em que o turno parou: as respostas prontas. */
    val options: List<TurnOption> = emptyList(),
    /** Só na vista de um turno ([asTurn]): a execução que o rodou, quem atendeu e quem respondeu. */
    val runId: String? = null,
    val agent: TurnAgent? = null,
    val answeredBy: TurnResponder? = null,
    /**
     * Só na conversa (`chat`): "Pular revisão", que nasce ligada. Ligada, o turno que termina bem deixa a situação `reviewed`
     * (Finalizadas); desligada, e num turno que falhou ou foi interrompido, `to_review` (Para agora). Ausente no contrato vale ligada (conversas antigas, outros pedidos).
     */
    val skipReview: Boolean = true,
    /** Só na conversa (`chat`): "Guardada", que nasce desligada. Ligada, todo turno fecha `bookmarked` e [skipReview] fica desligado. */
    val bookmarked: Boolean = false,
    val scheduledTasks: List<RequestScheduledTask> = emptyList(),
    /** Na conversa local, o programa do computador que respondeu o último turno. */
    val local: LocalResponder? = null,
    /** Só com o turno do modelo do computador aberto (ADR 0093): o texto parcial da resposta até agora. */
    val draft: String? = null,
    /** Na conversa `local-model`: o computador que guarda o histórico dela; ausente quando a API já não o conhece. */
    val localMachine: LocalMachine? = null,
) {
    /**
     * A escolha da conversa para os próximos turnos: Revisada ([TaskSituation.Reviewed], o padrão), Guardada ([TaskSituation.Bookmarked]) ou os
     * dois desligados ([TaskSituation.ToReview]); Guardada ligada vence. Nula no pedido que não é uma conversa.
     */
    val reviewChoice: TaskSituation?
        get() =
            when {
                kind != TaskKind.Chat -> null
                bookmarked -> TaskSituation.Bookmarked
                skipReview -> TaskSituation.Reviewed
                else -> TaskSituation.ToReview
            }
}

/**
 * Um turno da conversa: a mensagem da pessoa, quando ele começou e terminou (ainda aberto: [finishedAt] nulo) e o que ele
 * fez, na forma do pedido (`requestTurnSchema`): o chat monta a conversa carregada com isso.
 */
data class RequestTurn(
    val id: String,
    val text: String,
    val createdAt: Instant,
    val finishedAt: Instant?,
    /** A execução de agente que rodou o turno; é por ela que a thread leva ao turno no chat. Nula quando a API não a diz. */
    val runId: String? = null,
    val route: RequestRoute = RequestRoute.Steps,
    val status: TaskStatus = TaskStatus.Completed,
    val steps: List<RequestStep> = emptyList(),
    val entities: List<RequestEntity> = emptyList(),
    val message: String? = null,
    val errorCode: String? = null,
    val progress: String? = null,
    val trace: AgentTrace? = null,
    /** Quem respondeu o turno; nulo quando nenhum modelo respondeu ou o turno ainda não tem destino. */
    val answeredBy: TurnResponder? = null,
    /** O agente da pessoa que atendeu; nulo quando foi a Conversa ou um destino do app. */
    val agent: TurnAgent? = null,
    /** Só no turno em que o Roteador perguntou (a pergunta está em [message]). */
    val options: List<TurnOption> = emptyList(),
    /** Só no turno que nasceu de uma opção tocada: a pergunta que ele responde, para "Tentar de novo" mandá-la de volta. */
    val answerTo: AnswerTo? = null,
    /** Consumo, cache e economia acumulados no turno. */
    val cache: TurnCacheSummary? = null,
    val scheduledTasks: List<RequestScheduledTask> = emptyList(),
    /** Só no turno aberto do modelo do computador (ADR 0093): o texto parcial da resposta até agora. */
    val draft: String? = null,
    /** O produto abriu o turno depois da decisão nos pedidos de aprovação (ADR 0095): o [text] não é mensagem da pessoa. */
    val continuation: Boolean = false,
)

/** O computador a quem pertence a conversa do modelo local: ela continua se ele está ligado e só se lê se não (`LocalMachineDto`). */
data class LocalMachine(
    val id: String,
    val name: String,
    val online: Boolean,
)

enum class CacheTtlKind(
    val code: String,
) {
    Guaranteed("guaranteed"),
    Estimated("estimated"),
    ProviderManaged("provider_managed"),
    ;

    companion object {
        fun fromCodeOrNull(code: String?): CacheTtlKind? = entries.firstOrNull { it.code == code }
    }
}

data class TurnCacheSummary(
    val rounds: Int,
    val inputTokens: Int,
    val uncachedInputTokens: Int,
    val outputTokens: Int,
    val cacheReadTokens: Int,
    val cacheWriteTokens: Int,
    val cacheWrite1hTokens: Int,
    val cachedTokens: Int,
    val hitRate: Double? = null,
    val costUsd: Double,
    val savingsUsd: Double? = null,
    val readSavingsUsd: Double? = null,
    val writePremiumUsd: Double? = null,
    val ttlSeconds: Int? = null,
    val expiresAt: String? = null,
    val ttlKind: CacheTtlKind? = null,
)

/** Quem respondeu um turno: o provedor e, quando se sabe qual foi, o id do modelo nele e o esforço. */
data class TurnResponder(
    val provider: ModelProvider,
    val model: String? = null,
    val effort: ModelEffort? = null,
)

/** O agente da pessoa que atendeu um turno (spec #509): o nome e o ícone que tinha quando foi escolhido. */
data class TurnAgent(
    val id: String,
    val name: String,
    val icon: String,
)

/** Uma resposta pronta da pergunta do Roteador: o que fazer e quem atende (nulo é a Conversa). */
data class TurnOption(
    val id: String,
    val text: String,
    val agent: TurnAgent? = null,
)

/** A opção tocada: a execução que perguntou (`RequestTurn.runId`) e o id da opção. */
data class AnswerTo(
    val runId: String,
    val optionId: String,
)

/** O primeiro pedido da sessão, que a seção "Sessão" mostra e abre. */
sealed interface PreviousRequest {
    /** O pedido é o primeiro da sessão: a seção não aparece. */
    data object None : PreviousRequest

    data object Loading : PreviousRequest

    data class Found(
        val id: String,
        val title: String,
        val createdAt: Instant,
    ) : PreviousRequest

    data object NotFound : PreviousRequest
}

interface AgentRequestRepository {
    /** O pedido pelo id. Não existe ou é de outro usuário (o mesmo 404) sobe como [RequestNotFoundException]. */
    suspend fun request(id: String): AgentRequest

    /**
     * Abre um pedido na sessão [sessionId] (`null`: um pedido sem sessão, como o do seletor de tarefas) e devolve o id
     * dele; reenviar o mesmo [clientMessageId] não abre outro.
     */
    suspend fun start(
        userId: String,
        text: String,
        sessionId: String?,
        clientMessageId: String,
    ): String

    /**
     * Abre um pedido de edição da entidade aberta na tela (`POST /api/requests/edit`) e devolve o id dele. Com
     * [selection] (a escolha que o campo mostra), a edição roda com esse provedor, modelo e esforço.
     */
    suspend fun startEdit(
        userId: String,
        text: String,
        entityType: EditEntityType,
        entityId: String,
        selection: ModelSelection?,
    ): String

    /**
     * Os [limit] pedidos mais novos do usuário (`GET /api/requests?limit=`), do mais novo para o mais antigo, sem o rastro: as
     * conversas do `agents.db`, as locais e as que ainda são tarefa vêm juntas, e a API trava em 50.
     */
    suspend fun list(limit: Int): List<AgentRequest>

    /**
     * Grava a escolha da conversa (`PUT /api/requests/{id}/skip-review`): Revisada, Guardada ou os dois desligados. Com o turno
     * terminado a situação muda no servidor na hora; quem chama já mostrou isso e desfaz se a chamada falhar.
     */
    suspend fun setReviewChoice(
        id: String,
        choice: TaskSituation,
    )

    /** Cancela o que o agente não terminou e devolve o pedido. O 409 sobe como [RequestCancelRefusedException]: [FoodRequestCancelException] (alimento), [LocalChatCancelException] (chat local) ou o genérico. */
    suspend fun cancel(id: String): AgentRequest
}

/** O modo modelo está desligado nesta API (nenhum provedor com chave): as rotas dele respondem não encontrado. */
class ModelOffException(
    cause: Throwable? = null,
) : Exception("O modo modelo está desligado nesta API.", cause)

class RequestNotFoundException(
    cause: Throwable? = null,
) : Exception("Pedido não encontrado.", cause)

/** A API recusou o cancelamento (409): a mensagem já é o texto da tela, escolhido pelo motivo que o corpo da resposta deu. */
open class RequestCancelRefusedException(
    message: String,
    cause: Throwable? = null,
) : Exception(message, cause)

/** O pedido de alimento (`Delete the food artifact to stop its generation`): o cálculo para ao apagar o alimento. */
class FoodRequestCancelException(
    cause: Throwable? = null,
) : RequestCancelRefusedException(FOOD_CANCEL_TEXT, cause)

/** O turno de chat local (`A local chat turn is cancelled on the desktop only`): o app só o lê, quem o para é o computador. */
class LocalChatCancelException(
    cause: Throwable? = null,
) : RequestCancelRefusedException(LOCAL_CANCEL_TEXT, cause)

const val FOOD_CANCEL_TEXT = "Este pedido calcula um alimento: apague o alimento para parar o cálculo."

const val LOCAL_CANCEL_TEXT = "Esta conversa roda no computador: só se cancela por lá."

/** Um 409 sem o motivo conhecido (corpo vazio ou de outra mensagem): não se afirma o que não se sabe. */
const val CANCEL_REFUSED_TEXT = "Este pedido não pode ser cancelado agora."
