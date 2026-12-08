package app.braid.mobile.domain.task

import app.braid.mobile.domain.transcription.isDailyReading
import java.time.Instant

enum class RequestRelation { Generates, Updates }

/** Um pedido ao agente que criou ou alterou a tarefa; [id] é a tarefa do pedido, que abre o detalhe dele. */
data class TaskRequest(
    val id: String,
    val name: String,
    val relation: RequestRelation,
    val at: Instant,
    /** O tipo da tarefa do pedido, que o detalhe desenha; a resposta antiga da API não o traz e vale `request`. */
    val kind: TaskKind = TaskKind.Request,
)

/**
 * A tarefa do detalhe (`TaskDto`): o [card] que as listas leem mais o que só o detalhe mostra. Os artefatos
 * (`artifacts`) vêm junto.
 */
data class TaskDetail(
    val card: TaskCard,
    val priority: TaskPriority,
    val description: String,
    val location: String?,
    val finishedAt: Instant?,
    val notifyOffsetsMinutes: List<Int>,
    val parentTaskId: String?,
    val recurrence: TaskRecurrence?,
    val subtaskIds: List<String>,
    val requests: List<TaskRequest>,
    /** Os artefatos ligados, na ordem da API (ticket 16). */
    val artifacts: List<TaskArtifact> = emptyList(),
    /** Quando a tarefa nasceu e foi alterada pela última vez; o detalhe da tarefa `chat` os mostra em "Informações". */
    val createdAt: Instant? = null,
    val updatedAt: Instant? = null,
    /** Só na execução agendada: qual tentativa ela é. */
    val attempt: Int? = null,
) {
    val id: String get() = card.id
    val actor: TaskActor get() = card.actor
    val status: TaskStatus? get() = card.status

    /** A tarefa "Leitura diária": o detalhe dela tem "Adicionar vídeo", que pede a transcrição de um vídeo do YouTube. */
    val isDailyReading: Boolean get() = isDailyReading(card.actor, card.name)

    /** Só a tarefa de pessoa com status mostra e troca status e prioridade no topo; a de referência e a de agente não. */
    val hasHumanControls: Boolean get() = card.actor == TaskActor.Human && card.status != null
}
