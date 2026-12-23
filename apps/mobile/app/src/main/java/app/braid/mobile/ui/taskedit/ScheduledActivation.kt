package app.braid.mobile.ui.taskedit

import app.braid.mobile.domain.task.ScheduledTaskRepository
import kotlinx.coroutines.CancellationException

/** O que a tela e a thread dizem da tarefa agendada que aguarda a pessoa (ADR 0081). */
const val ACTIVATION_NOTICE_TEXT = "Um agente criou ou alterou esta tarefa. Ela só roda depois que você a ativar."

/** O "Ativar" de uma tarefa agendada: em voo, aceito ou recusado (com a frase do web). */
data class ScheduledActivation(
    val activating: Boolean = false,
    val activated: Boolean = false,
    val failure: String? = null,
)

/** Pede a ativação e diz no que deu. */
suspend fun ScheduledTaskRepository.activation(taskId: String): ScheduledActivation =
    try {
        activate(taskId)
        ScheduledActivation(activated = true)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        ScheduledActivation(failure = scheduledTaskFailure(failure, ScheduledAction.Activate))
    }
