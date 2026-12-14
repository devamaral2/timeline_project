package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.RowWhen
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.cardRowWhen
import app.braid.mobile.domain.task.taskKindName
import java.time.Instant

/**
 * O que o card da tarefa desenha, sem Compose (ADR 0047, prancha Cards): na primeira linha o título e, na ponta direita, o
 * nome do tipo e o ícone dele; na segunda o projeto, o quando e as tags (que quebram linha se não couberem) e, na ponta
 * direita, o glifo do status e a prioridade. [TaskRow] só pinta este modelo, e os testes o conferem na JVM.
 */
data class TaskRowLayout(
    val kind: TaskKind,
    /** O nome do tipo ("Treino"), que também descreve o ícone para o leitor de tela. */
    val kindName: String,
    val title: String,
    /** O quando ("atrasada 1 dia 13/12, 18:00"); nulo sem data. */
    val whenText: RowWhen?,
    val project: Project,
    /** Todas as tags, na ordem; a segunda linha as quebra em vez de cortar. */
    val tags: List<String>,
    /** O status de pessoa; nulo é "Sem status". */
    val status: TaskStatus?,
    /** A prioridade só aparece quando não é baixa. */
    val priority: TaskPriority?,
)

fun taskRowLayout(
    card: TaskCard,
    now: Instant,
    ruleInPlaceOfTime: Boolean = false,
): TaskRowLayout =
    TaskRowLayout(
        kind = card.kind,
        kindName = taskKindName(card.kind),
        title = card.name,
        whenText = cardRowWhen(card, now, ruleInPlaceOfTime),
        project = card.project,
        tags = card.tags,
        status = card.status,
        priority = card.priority.takeIf { it != TaskPriority.Low },
    )
