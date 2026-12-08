package app.braid.mobile.domain.task

import java.time.Instant

/*
 * A tarefa agendada (`cron`, ADR 0035) e as execuções dela (`cron_run`), que são subtarefas: o que o detalhe lê de uma
 * vez e os textos que o app tira disso (port de `apps/web/src/lib/tasks/scheduled-task.ts`).
 */

private const val SECOND_MS = 1000.0
private const val MINUTE_SECONDS = 60L

/** Os três estados da tarefa agendada, sobre os status de agente; terminada de vez, o nome de agente. */
fun scheduledTaskStatusName(status: TaskStatus?): String =
    when (status) {
        TaskStatus.Preparing -> "Aguardando execução"
        TaskStatus.Queued, TaskStatus.Waiting -> "Aguardando próxima execução"
        TaskStatus.Starting, TaskStatus.Running -> "Em execução"
        else -> agentStatusName(status) ?: "Agente"
    }

/** O nome do status de uma execução. Terminada, é "Concluída" ou o nome de agente ("Falhou"). */
fun scheduledRunStatusName(status: TaskStatus?): String =
    when (status) {
        TaskStatus.Preparing, TaskStatus.Queued -> "Aguardando execução"
        TaskStatus.Starting, TaskStatus.Running -> "Em execução"
        TaskStatus.Completed -> "Concluída"
        else -> agentStatusName(status) ?: "Agente"
    }

/** Uma execução no histórico da tarefa agendada. */
data class ScheduledRun(
    val id: String,
    val status: TaskStatus,
    val startedAt: Instant?,
    val finishedAt: Instant?,
)

/** A leitura da tarefa agendada: o status, o agendamento e as execuções recentes, da mais nova para a mais antiga. */
data class ScheduledTask(
    val status: TaskStatus?,
    /** `null` quando o app não entende o agendamento que a API mandou. */
    val schedule: Schedule?,
    val runs: List<ScheduledRun>,
    /** O próximo horário marcado; `null` quando não há mais nenhum. */
    val nextRunAt: Instant? = null,
)

/** Quanto a execução durou: "42 s", "3 min". Sem o começo e o fim, nada. */
fun runDurationLabel(
    startedAt: Instant?,
    finishedAt: Instant?,
): String? {
    if (startedAt == null || finishedAt == null) return null
    val seconds = Math.round((finishedAt.toEpochMilli() - startedAt.toEpochMilli()) / SECOND_MS)
    return if (seconds < MINUTE_SECONDS) "$seconds s" else "${Math.round(seconds / MINUTE_SECONDS.toDouble())} min"
}

interface ScheduledTaskRepository {
    /** A tarefa agendada pelo id. Sem agendamento (404) sobe como [ScheduleNotFoundException]. */
    suspend fun scheduled(taskId: String): ScheduledTask

    /**
     * "Executar agora". Com uma execução já aberta sobe [RunAlreadyOpenException]; repetir a mesma [idempotencyKey]
     * não abre outra.
     */
    suspend fun runNow(
        taskId: String,
        idempotencyKey: String,
    )
}

class ScheduleNotFoundException(
    cause: Throwable? = null,
) : Exception("Esta tarefa não tem agendamento.", cause)

class RunAlreadyOpenException(
    cause: Throwable? = null,
) : Exception("Já há uma execução em andamento.", cause)
