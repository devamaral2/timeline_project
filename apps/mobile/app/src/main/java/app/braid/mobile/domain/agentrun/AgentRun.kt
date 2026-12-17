package app.braid.mobile.domain.agentrun

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskSituation
import java.time.Instant

/*
 * A execução de agente (`agent_runs`, spec 346): o que cada trabalho do agente é, desde o deploy até o turno de conversa.
 * Port de `apps/web/src/lib/agent-runs` (`run-list`, `run-kinds`, `run-extras`); as saídas das funções do web são conferidas
 * pelas fixtures `agent-runs-*`.
 */

/**
 * O estado da execução; [label] é o nome que a lista e o detalhe mostram (`agentRunStatusName`). Copia a tabela `runStatusView`
 * do web (nome curto e longo, desenho do ícone e tom); a cópia é conferida contra `agent-runs-status-model`. Aguardando resposta
 * (ADR 0046) é o agente parado numa pergunta: não é "Esperando" (o status das tarefas de agente) nem "Aguardando revisão"
 * (a situação, decisão da pessoa).
 */
enum class AgentRunStatus(
    val code: String,
    val label: String,
    /** Na fila ou em andamento: o servidor ainda trabalha nela (`isOpenAgentRun`): é o que se relê a cada 3 s e se cancela. */
    val active: Boolean,
    /** Na faixa Em andamento (`isActiveAgentRun`): aberta, ou aguardando a resposta da pessoa. */
    val ongoing: Boolean,
    /** O nome por extenso, na linha Status das Informações. */
    val longLabel: String,
    /** O desenho do ícone (`RunStatusIconKind` do web) e a cor (`RunStatusTone`). */
    val icon: String,
    val tone: String,
) {
    Queued("queued", "Na fila", true, true, "Na fila", "dot", "muted"),
    Running("running", "Em andamento", true, true, "Em andamento", "pulse", "accent"),
    AwaitingUser("awaiting_user", "Aguardando resposta", false, true, "Aguardando resposta do usuário", "dots", "warning"),
    Succeeded("succeeded", "Concluída", false, false, "Concluída", "tick", "success"),
    Failed("failed", "Falhou", false, false, "Falhou", "alert", "danger"),
    Cancelled("cancelled", "Cancelada", false, false, "Cancelada", "cross", "muted"),
    ;

    /** O agente parou numa pergunta e só continua quando a pessoa responder: o "Responder" da linha e da conversa. */
    val awaitsReply: Boolean get() = this == AwaitingUser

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
    /** A situação da thread da execução, na escolha antiga (`meta.situation`, ADR 0045); o servidor só a manda na que não anda. */
    val situation: TaskSituation? = null,
    /** A pergunta em que o agente parou (execução Aguardando resposta, ADR 0046). */
    val askUser: String? = null,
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
    /** O texto da resposta (`result.text`), quando a execução acabou com uma; a nota de uma linha do detalhe da thread lê dele. */
    val resultText: String? = null,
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
        "toolkit-guide" to "Guia de conexão",
    )

/** `false` é o registro automático (conteúdo salvo, chat local): não tem situação. Um tipo que o app não conhece vale como revisável (`runKindMeta`). */
fun runKindReviewable(kind: String): Boolean = kind !in NOT_REVIEWABLE_KINDS

private val NOT_REVIEWABLE_KINDS = setOf("save-content", "local-chat-turn", "toolkit-guide")

/**
 * As três opções do seletor de situação do detalhe da execução, na ordem do web (`RUN_SITUATION_OPTIONS`): Para revisar espera
 * revisão na thread, Reservadas a reserva e Revisadas a deixa sem situação. Conferido contra o fixture `run-situation-model`.
 */
val RUN_SITUATIONS: List<TaskSituation> = listOf(TaskSituation.ToReview, TaskSituation.Bookmarked, TaskSituation.Reviewed)

/** O nome da opção, o do web (`RUN_SITUATION_NAMES`); o que o app não conhece diz só "Situação". */
fun runSituationName(situation: TaskSituation): String =
    when (situation) {
        TaskSituation.ToReview -> "Para revisar"
        TaskSituation.Bookmarked -> "Reservadas"
        TaskSituation.Reviewed -> "Revisadas"
        TaskSituation.Unknown -> "Situação"
    }

/** A execução tem situação: a que o worker não conduz mais (nem fila nem rodando) e que não é registro automático (`hasSituation`). */
fun hasSituation(run: AgentRun): Boolean = !run.status.active && runKindReviewable(run.kind)

/**
 * A situação que o seletor mostra, ou `null` quando a execução não tem. O servidor a manda lida da thread; sem ela, ou com um
 * código que o app não conhece, vale Revisadas, o que a thread sem situação (e a Finalizada, e a Rotinas) lê na escolha antiga.
 */
fun runSituationOf(run: AgentRun): TaskSituation? {
    if (!hasSituation(run)) return null
    val sent = run.meta.situation
    return if (sent == null || sent == TaskSituation.Unknown) TaskSituation.Reviewed else sent
}

/** O nome do tipo; o que o app não nomeia aparece com o próprio código, sem quebrar a tela (`runKindMeta`). */
fun runKindLabel(kind: String): String = KIND_LABELS[kind] ?: kind

private val KIND_ICONS =
    mapOf(
        "chat-turn" to "chat",
        "general-agent" to "agent",
        KIND_DEPLOY to "deploy",
        KIND_SCHEDULED_RUN to "scheduled",
        "transcription" to "audio",
        "transcription-format" to "audio",
        "save-content" to "bookmark",
        "local-chat-turn" to "desktop",
        "voice" to "audio",
        "entity-edit" to "edit",
        "agent-file-edit" to "file",
        "food-generation" to "food",
        "toolkit-guide" to "file",
    )

/** O desenho do tipo (`runKindMeta().icon` do web, o `RunKindMark`); o tipo que o app não conhece desenha o agente. */
fun runKindIcon(kind: String): String = KIND_ICONS[kind] ?: "agent"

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

    /**
     * Grava a situação da thread da execução (`PUT /api/agent-runs/{id}/situation`) e devolve a execução como o servidor a leu, sem
     * o projeto; 404 e 403 sobem como [AgentRunNotFoundException], e a execução que ainda anda (409) como a falha do servidor.
     */
    suspend fun setSituation(
        runId: String,
        situation: TaskSituation,
    ): AgentRun
}
