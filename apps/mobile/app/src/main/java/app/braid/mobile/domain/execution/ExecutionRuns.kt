package app.braid.mobile.domain.execution

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.task.IN_PROGRESS_AGENT_STATUSES
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.isInProgressAgentStatus
import kotlinx.coroutines.flow.Flow
import java.time.Instant

/*
 * O que a gaveta de execução lê: as execuções de agente em andamento (a lista de tarefas acompanhadas e, para as conversas,
 * a lista de pedidos), da mais recente para a mais antiga, e quantas linhas cada altura da gaveta deixa à mostra. É a cópia, no app, de
 * `apps/web/src/lib/tasks/execution-runs.ts`; as fixtures geradas por ele conferem as duas.
 */

/** As alturas da gaveta: uma linha (o padrão), três linhas ou todas. [code] é o que fica guardado no aparelho. */
enum class ExecutionDrawerMode(
    val code: String,
    /** Da menor para a maior: a gaveta cresce quando a nova altura tem posto maior. */
    private val rank: Int,
) {
    One("one", 1),
    Three("three", 2),
    All("all", 3),
    ;

    /** A gaveta cresce ao ir deste modo para [to]? Abrir é mais lento e as linhas que entram chegam uma depois da outra. */
    fun growsTo(to: ExecutionDrawerMode): Boolean = to.rank > rank

    companion object {
        val Default = One

        /** O modo com este código; qualquer outro valor (inclusive `null`) vale o padrão. */
        fun fromCode(code: String?): ExecutionDrawerMode = entries.firstOrNull { it.code == code } ?: Default
    }
}

/** Quantas execuções a altura de três mostra. */
const val EXECUTION_PEEK = 3

/** Os status que a consulta pede: o grupo "em andamento", nunca uma lista solta. */
val EXECUTION_STATUS_FILTER = IN_PROGRESS_AGENT_STATUSES

/** Aonde a linha da gaveta leva: o resumo da conversa ou o detalhe da tarefa. */
enum class ExecutionTarget { Conversation, Task }

/** Uma linha da gaveta: o que há de comum entre o cartão de uma tarefa e uma conversa. [startedAt] ausente manda a linha para o fim. */
data class ExecutionRun(
    val id: String,
    val name: String,
    val status: TaskStatus,
    val project: Project,
    val startedAt: Instant?,
    val target: ExecutionTarget,
)

/** O máximo que a lista de pedidos devolve (`limit` da API): a conversa aberta fora dos 50 mais novos não entra na gaveta. */
const val EXECUTION_REQUEST_LIMIT = 50

private fun TaskCard.toRun() = ExecutionRun(id, name, status ?: TaskStatus.Unknown, project, startedAt, ExecutionTarget.Task)

private fun AgentRequest.toRun() = ExecutionRun(id, title, status, project, createdAt, ExecutionTarget.Conversation)

/**
 * As execuções que a gaveta mostra, da que começou há menos tempo para a que começou há mais; sem início, vai para o fim e o
 * desempate é o id, do maior para o menor. De [cards] (as tarefas acompanhadas) entra a tarefa de agente em andamento que não é
 * passo, tarefa agendada, execução dela nem conversa; de [requests] (a lista de pedidos), a conversa com turno em andamento (a
 * que espera a pessoa não é trabalho), que abre o resumo da conversa. Um id nas duas fontes vira uma linha só, a da conversa.
 * É a cópia de `executionRunsOf` do web (S22d, spec 346).
 */
fun executionRunsOf(
    cards: List<TaskCard>,
    requests: List<AgentRequest> = emptyList(),
): List<ExecutionRun> {
    val conversations = requests.filter { it.kind == TaskKind.Chat && isInProgressAgentStatus(it.status) }.map { it.toRun() }
    val taken = conversations.map { it.id }.toSet()
    val tasks =
        cards
            .filter {
                it.actor == TaskActor.Agent &&
                    isInProgressAgentStatus(it.status) &&
                    it.kind != TaskKind.Chat &&
                    it.kind != TaskKind.Step &&
                    it.kind != TaskKind.Cron &&
                    it.kind != TaskKind.CronRun &&
                    it.id !in taken
            }.map { it.toRun() }
    return (conversations + tasks).sortedWith(
        compareByDescending<ExecutionRun> { it.startedAt ?: Instant.MIN }.thenByDescending { it.id },
    )
}

/** Quantas linhas a altura deixa à mostra. */
fun shownRowCount(
    mode: ExecutionDrawerMode,
    total: Int,
): Int =
    when (mode) {
        ExecutionDrawerMode.One -> minOf(total, 1)
        ExecutionDrawerMode.Three -> minOf(total, EXECUTION_PEEK)
        ExecutionDrawerMode.All -> total
    }

/** A altura que a pessoa escolheu para a gaveta, guardada no aparelho: vale nas três abas e sobrevive a fechar o app. */
interface ExecutionDrawerModeRepository {
    val mode: Flow<ExecutionDrawerMode>

    suspend fun select(mode: ExecutionDrawerMode)
}
