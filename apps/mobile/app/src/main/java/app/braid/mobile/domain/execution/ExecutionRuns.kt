package app.braid.mobile.domain.execution

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.isInProgressAgentStatus
import kotlinx.coroutines.flow.Flow
import java.time.Instant

/*
 * O que a gaveta de execução lê: as conversas em andamento (a lista de pedidos), da mais recente para a mais antiga, e quantas linhas cada altura da gaveta deixa à mostra. É a cópia, no app, de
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

/** Uma linha da gaveta: a conversa com turno em andamento. Toda linha abre o resumo da conversa pelo id dela. */
data class ExecutionRun(
    val id: String,
    val name: String,
    val status: TaskStatus,
    val project: Project,
    val startedAt: Instant,
)

/** O máximo que a lista de pedidos devolve (`limit` da API): a conversa aberta fora dos 50 mais novos não entra na gaveta. */
const val EXECUTION_REQUEST_LIMIT = 50

/**
 * As conversas que a gaveta mostra, da que começou há menos tempo para a que começou há mais; o desempate é o id, do maior para
 * o menor. Uma só fonte, a lista de pedidos (`GET /api/requests`): entra a conversa com turno em andamento (a que espera a
 * pessoa não é trabalho); o pedido avulso, a execução agendada e a conversa terminada ficam de fora. É a cópia de `executionRunsOf`
 * do web (S29a, spec 346).
 */
fun executionRunsOf(requests: List<AgentRequest>): List<ExecutionRun> =
    requests
        .filter { it.kind == TaskKind.Chat && isInProgressAgentStatus(it.status) }
        .map { ExecutionRun(it.id, it.title, it.status, it.project, it.createdAt) }
        .sortedWith(compareByDescending<ExecutionRun> { it.startedAt }.thenByDescending { it.id })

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

/** A altura que a pessoa escolheu para a gaveta, guardada no aparelho: vale nas abas das seções e sobrevive a fechar o app. */
interface ExecutionDrawerModeRepository {
    val mode: Flow<ExecutionDrawerMode>

    suspend fun select(mode: ExecutionDrawerMode)
}
