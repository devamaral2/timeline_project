package app.braid.mobile.domain.agentrun

import app.braid.mobile.domain.project.Project
import java.time.Instant

/*
 * A execução de agente (`agent_runs`, spec 346): o que cada trabalho do agente é, desde o deploy até o turno de conversa.
 * Port de `apps/web/src/lib/agent-runs` (`run-list`, `run-kinds`, `run-extras`); as saídas das funções do web são conferidas
 * pelas fixtures `agent-runs-*`.
 */

/** O estado da execução; [label] é o nome que a lista e o detalhe mostram (`agentRunStatusName`). */
enum class AgentRunStatus(
    val code: String,
    val label: String,
    /** Na fila ou em andamento: o servidor ainda trabalha nela. */
    val active: Boolean,
) {
    Queued("queued", "Na fila", true),
    Running("running", "Em andamento", true),
    Succeeded("succeeded", "Concluída", false),
    Failed("failed", "Falhou", false),
    Cancelled("cancelled", "Cancelada", false),
    ;

    companion object {
        /** Um código que o app não conhece vale como terminada: a execução não fica "em andamento" para sempre. */
        fun fromCode(code: String): AgentRunStatus = entries.firstOrNull { it.code == code } ?: Succeeded
    }
}

/** Os metadados que a execução guarda além do pedido; o que o app não conhece fica de fora. */
data class AgentRunMeta(
    val title: String? = null,
    val url: String? = null,
    val scheduledTaskId: String? = null,
    val attempt: Int? = null,
)

data class AgentRun(
    val id: String,
    /** `agent_runs.kind`: `deploy`, `scheduled-run`, `chat-turn`... Um tipo novo do servidor chega como veio. */
    val kind: String,
    val status: AgentRunStatus,
    val prompt: String,
    val projectId: String?,
    val error: String?,
    val createdAt: Instant,
    val startedAt: Instant?,
    val finishedAt: Instant?,
    /** O refinamento do status (`awaiting_transcription`, `interrupted`...). */
    val phase: String?,
    val conversationId: String?,
    val meta: AgentRunMeta,
)

/** A execução com o projeto dela (`GET /api/agent-runs/{id}`). */
data class AgentRunDetail(
    val run: AgentRun,
    val project: Project?,
)

const val KIND_DEPLOY = "deploy"
const val KIND_SCHEDULED_RUN = "scheduled-run"

private val KIND_LABELS =
    mapOf(
        "chat-turn" to "Conversa",
        "general-agent" to "Agente",
        KIND_DEPLOY to "Deploy",
        KIND_SCHEDULED_RUN to "Agendada",
        "transcription" to "Transcrição",
        "transcription-format" to "Formatação",
        "save-content" to "Conteúdo",
        "local-chat-turn" to "Chat local",
        "voice" to "Voz",
        "entity-edit" to "Edição",
        "agent-file-edit" to "Arquivo do agente",
        "food-generation" to "Alimento",
    )

/** O nome do tipo; o que o app não nomeia aparece com o próprio código, sem quebrar a tela (`runKindMeta`). */
fun runKindLabel(kind: String): String = KIND_LABELS[kind] ?: kind

private const val TITLE_LIMIT = 90

/**
 * O título curto: o `meta.title` que o servidor guardou (a execução sem pedido, como o deploy, só tem esse), senão a primeira
 * linha do pedido, cortada (`runTitle`).
 */
fun runTitle(run: AgentRun): String {
    val given = run.meta.title.orEmpty()
    val base = given.ifEmpty { firstLine(run.prompt) }.ifEmpty { "Execução" }
    return if (base.length > TITLE_LIMIT) base.take(TITLE_LIMIT).trimEnd() + "…" else base
}

private fun firstLine(text: String): String = (text.lines().firstOrNull { it.isNotBlank() } ?: text).trim()

/** "42 s", "3 min": quanto durou, só depois de começar e terminar (`durationLabel`). */
fun runDuration(run: AgentRun): String? =
    app.braid.mobile.domain.task
        .runDurationLabel(run.startedAt, run.finishedAt)

class AgentRunNotFoundException(
    cause: Throwable? = null,
) : Exception("Execução não encontrada.", cause)

interface AgentRunRepository {
    /** As execuções do usuário, da mais nova para a mais antiga, até [limit]. */
    suspend fun list(limit: Int): List<AgentRun>

    /** A execução com o projeto; 404 e 403 sobem como [AgentRunNotFoundException]. */
    suspend fun get(runId: String): AgentRunDetail

    /** Uma página do log da execução depois de [after] (o `seq` da última atualização que o app já tem), com até [limit]. */
    suspend fun updates(
        runId: String,
        after: Long,
        limit: Int,
    ): RunUpdatesPage
}
