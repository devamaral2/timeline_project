package app.braid.mobile.ui.taskedit

import app.braid.mobile.domain.task.InvalidInputException
import app.braid.mobile.domain.task.ScheduleNotFoundException
import app.braid.mobile.domain.task.ScheduledForbiddenException
import app.braid.mobile.domain.task.ScheduledKeySpentException
import app.braid.mobile.domain.task.ScheduledLimitException
import app.braid.mobile.domain.task.ScheduledSendPendingException

// A frase de cada recusa da API ao gravar a tarefa agendada (port de `scheduled-task-failure.ts` do web).

/** O teto de tarefas agendadas ativas (`MAX_ACTIVE_SCHEDULED_TASKS` do contrato; as frases geradas do web o conferem). */
private const val MAX_ACTIVE_SCHEDULED_TASKS = 20
private const val LIMIT_MESSAGE = "Você já tem $MAX_ACTIVE_SCHEDULED_TASKS tarefas agendadas ativas, o máximo permitido."
private const val PENDING_MESSAGE = "O envio anterior ainda está sendo processado. Tente salvar de novo em instantes."
private const val SENT_MESSAGE = "O envio anterior pode ter criado a tarefa. Confira a lista de tarefas antes de tentar de novo."
private const val GONE_MESSAGE = "Esta tarefa já não existe. Ela foi apagada em outro lugar."

/** O que a pessoa tentava fazer. */
enum class ScheduledAction(
    val forbidden: String,
    val failed: String,
) {
    Create("Você não tem permissão para criar tarefas agendadas.", "Não foi possível criar a tarefa agendada. Tente novamente."),
    Edit("Você não tem permissão para editar tarefas agendadas.", "Não foi possível salvar a tarefa agendada. Tente novamente."),
}

fun scheduledTaskFailure(
    cause: Exception,
    action: ScheduledAction,
): String =
    when (cause) {
        is ScheduledLimitException -> LIMIT_MESSAGE
        is ScheduledSendPendingException -> PENDING_MESSAGE
        is ScheduledForbiddenException -> action.forbidden
        is ScheduledKeySpentException -> if (action == ScheduledAction.Create) SENT_MESSAGE else REFUSED_FORM_NOTICE
        is ScheduleNotFoundException -> if (action == ScheduledAction.Edit) GONE_MESSAGE else action.failed
        is InvalidInputException -> cause.text ?: REFUSED_FORM_NOTICE
        else -> action.failed
    }
