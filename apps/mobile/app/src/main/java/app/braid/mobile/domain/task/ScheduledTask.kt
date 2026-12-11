package app.braid.mobile.domain.task

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.agentLabel
import java.time.Instant

/*
 * A tarefa agendada (`cron`, ADR 0036) e as execuções dela (`cron_run`), que são subtarefas: o que o detalhe lê de uma
 * vez e os textos que o app tira disso (port de `apps/web/src/lib/tasks/scheduled-task.ts`).
 */

private const val SECOND_MS = 1000.0
private const val MINUTE_SECONDS = 60L
private const val LAST_MONTH_DAY = 31

/** Onde o dia começa em `YYYY-MM-DD`. */
private const val DAY_OFFSET = 8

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

/** Quantas vezes, no máximo, uma execução é tentada quando falha (`SCHEDULED_RUN_MAX_ATTEMPTS` do contrato). */
private const val MAX_ATTEMPTS = 4

/** Qual tentativa uma execução é, entre as que ela pode ter. */
fun scheduledRunAttemptLabel(attempt: Int): String = "Tentativa $attempt de $MAX_ATTEMPTS"

/**
 * O agendamento gravado ([saved]) depois de uma mudança no editor. O que a pessoa mudou vale no fuso do aparelho dela
 * ([timeZone]); desfeita a mudança, volta a ser o gravado, no fuso em que foi salvo.
 */
fun editedSchedule(
    saved: Schedule,
    current: Schedule,
    change: (Schedule) -> Schedule,
    timeZone: String,
): Schedule {
    val next = change(current)
    return if (next.copy(timeZone = saved.timeZone) == saved) saved else next.copy(timeZone = timeZone)
}

/**
 * O agendamento já com o tipo ou a frequência trocados ([next]). O número do campo que sai da tela volta ao padrão quando
 * não é um que valha: escondido, não há como consertá-lo. O que vale fica como foi digitado.
 */
fun switchedSchedule(next: Schedule): Schedule {
    val repeats = next.mode == ScheduleMode.Repeat
    val monthDayShown = repeats && next.frequency == ScheduleFrequency.Monthly
    return next.copy(
        interval = if (!repeats && next.interval < 1) 1 else next.interval,
        monthDay =
            if (!monthDayShown && next.monthDay !in 1..LAST_MONTH_DAY) {
                next.date
                    .drop(DAY_OFFSET)
                    .toIntOrNull()
                    ?.takeIf { it != 0 } ?: 1
            } else {
                next.monthDay
            },
    )
}

/** Uma execução no histórico da tarefa agendada. */
data class ScheduledRun(
    val id: String,
    val status: TaskStatus,
    val attempt: Int,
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
    /** O nome, a instrução e o projeto gravados: mais novos que os da tarefa que abriu a tela. */
    val name: String,
    val description: String,
    val project: Project,
    val updatedAt: Instant? = null,
    /** O perfil de agente que a executa direto (ADR 0038), pelo código; `null` quando a execução passa pelo roteador. */
    val agent: String? = null,
)

/** O que a criação e a edição gravam. A edição substitui tudo: sem [projectId] a tarefa vai para o `diario`. */
data class ScheduledTaskInput(
    val name: String,
    /** A instrução para a IA. */
    val description: String,
    val projectId: String?,
    val schedule: Schedule,
    /** O perfil de agente (ADR 0038), pelo código; `null` (Escolher pelo pedido) não vai no corpo, e a edição o apaga. */
    val agent: String? = null,
)

/** Um perfil de agente que a pessoa pode escolher: o código (`email`) e o rótulo que a API manda ("E-mail e treinos"). */
data class AgentOption(
    val name: String,
    val label: String,
)

/**
 * O nome do perfil que uma tarefa já guarda, como as telas o escrevem: o mapa de rótulos é o de `agentLabel` (o mesmo do
 * turno e do passo). A lista do que se pode escolher vem da API; um código desconhecido aparece como veio.
 */
fun agentProfileLabel(name: String): String = agentLabel(name) ?: name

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

    /**
     * Cria a tarefa agendada. A recusa sobe como [ScheduledLimitException], [ScheduledSendPendingException],
     * [ScheduledForbiddenException] ou [InvalidInputException]; a edição e a exclusão também.
     */
    suspend fun create(
        input: ScheduledTaskInput,
        idempotencyKey: String,
    )

    /** Edita por inteiro. A tarefa que já não existe sobe como [ScheduleNotFoundException]. */
    suspend fun update(
        taskId: String,
        input: ScheduledTaskInput,
    )

    /** Edita só o agendamento: nome, instrução e projeto ficam como estão gravados. Recusa como [update]. */
    suspend fun updateSchedule(
        taskId: String,
        schedule: Schedule,
    )

    /** Os perfis de agente que a pessoa pode escolher, na ordem das telas; vazia sem os agentes pi neste ambiente. */
    suspend fun agentOptions(): List<AgentOption>

    /** Exclui a tarefa agendada com as execuções; a que está em andamento é cancelada. */
    suspend fun delete(taskId: String)
}

/** Já há o máximo de tarefas agendadas ativas. */
class ScheduledLimitException(
    cause: Throwable? = null,
) : Exception("Teto de tarefas agendadas ativas.", cause)

/** A mesma `Idempotency-Key` ainda está sendo processada. */
class ScheduledSendPendingException(
    cause: Throwable? = null,
) : Exception("O envio anterior ainda está em andamento.", cause)

/** A `Idempotency-Key` já foi gasta por outro corpo (422): o envio anterior pode ter criado a tarefa. */
class ScheduledKeySpentException(
    cause: Throwable? = null,
) : Exception("A chave do envio já foi usada.", cause)

class ScheduledForbiddenException(
    cause: Throwable? = null,
) : Exception("Sem permissão para a tarefa agendada.", cause)

class ScheduleNotFoundException(
    cause: Throwable? = null,
) : Exception("Esta tarefa não tem agendamento.", cause)

class RunAlreadyOpenException(
    cause: Throwable? = null,
) : Exception("Já há uma execução em andamento.", cause)
