package app.braid.mobile.domain.task

import app.braid.mobile.domain.project.Project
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
        TaskStatus.Running -> "Em execução"
        else -> agentStatusName(status) ?: "Agente"
    }

/** O nome do status de uma execução. Terminada, é "Concluída" ou o nome de agente ("Falhou"). */
fun scheduledRunStatusName(status: TaskStatus?): String =
    when (status) {
        TaskStatus.Queued -> "Aguardando execução"
        TaskStatus.Running -> "Em execução"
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

/** A leitura da tarefa agendada: o id, o status, o agendamento e as execuções recentes, da mais nova para a mais antiga. */
data class ScheduledTask(
    val id: String,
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
)

/** O que a criação e a edição gravam. A edição substitui tudo: sem [projectId] a tarefa vai para o `diario`. */
data class ScheduledTaskInput(
    val name: String,
    /** A instrução para a IA. */
    val description: String,
    val projectId: String?,
    val schedule: Schedule,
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
    /** Ativa a tarefa agendada que um agente criou ou alterou (ADR 0081); só a sessão da pessoa ativa. */
    suspend fun activate(taskId: String)

    /** A tarefa agendada pelo id. Sem agendamento (404) sobe como [ScheduleNotFoundException]. */
    suspend fun scheduled(taskId: String): ScheduledTask

    /** As tarefas agendadas do usuário (`GET /api/requests/scheduled`), com o agendamento e o próximo horário de cada uma. */
    suspend fun list(): List<ScheduledTask>

    /**
     * "Executar agora". Com uma execução já aberta sobe [RunAlreadyOpenException]; repetir a mesma [idempotencyKey]
     * não abre outra.
     */
    suspend fun runNow(
        taskId: String,
        idempotencyKey: String,
    ): String

    /**
     * Cria a tarefa agendada e devolve o id dela (a tela abre o detalhe). A recusa sobe como [ScheduledLimitException], [ScheduledSendPendingException],
     * [ScheduledForbiddenException] ou [InvalidInputException]; a edição e a exclusão também.
     */
    suspend fun create(
        input: ScheduledTaskInput,
        idempotencyKey: String,
    ): String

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

/**
 * "Executar agora" recusado pelo uso grátis (403 `free_limit_reached` ou `admin_only_model`, spec #436): [text] é o que o
 * servidor escreveu para a pessoa (com o total), e a tela leva a "Modelos e agentes".
 */
class RunFreeRefusedException(
    val text: String,
    cause: Throwable? = null,
) : Exception(text, cause)

/** "Executar agora" recusado porque há execuções abertas demais (429 `open_run_limit`): [text] é o que o servidor escreveu. */
class RunLimitRefusedException(
    val text: String,
    cause: Throwable? = null,
) : Exception(text, cause)
