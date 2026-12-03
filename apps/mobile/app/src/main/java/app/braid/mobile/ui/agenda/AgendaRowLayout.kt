package app.braid.mobile.ui.agenda

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskPriority
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.cardDurationLabel
import app.braid.mobile.domain.task.taskKindName
import app.braid.mobile.domain.task.visibleRowTags
import app.braid.mobile.domain.timeline.formatTime
import app.braid.mobile.domain.timeline.longDate
import app.braid.mobile.domain.timeline.weekday
import java.time.Instant

/** Onde a tarefa está no relógio: já passou (o horário e o título apagam), está correndo ou ainda vem. */
enum class AgendaRowPosition { Past, Running, Upcoming }

/**
 * O que a linha da Agenda desenha no livro-razão (`agenda-row.tsx` do web), sem Compose: o horário de início e de fim na
 * coluna da esquerda; no primeiro andar o título e a duração; no segundo o tipo (ícone e nome) e as tags e, na ponta
 * direita, a prioridade, o status e o projeto. [AgendaLedgerRow] só pinta este modelo.
 */
data class AgendaRowLayout(
    val title: String,
    /** "09:00": o início no fuso da timeline. */
    val start: String,
    /** "10:30": o fim planejado; nulo quando a tarefa não tem. */
    val end: String?,
    val duration: String?,
    val kind: TaskKind,
    val kindName: String,
    val actor: TaskActor,
    /** O status que a linha mostra (`agendaRowStatus` do web): o de agente sem status da API sai "na fila". */
    val status: TaskStatus?,
    /** A prioridade só aparece quando não é baixa, de pessoa ou de agente. */
    val priority: TaskPriority?,
    val project: Project,
    val position: AgendaRowPosition,
    /** As duas primeiras tags; o resto conta em [hiddenTags]. */
    val tags: List<String>,
    val hiddenTags: Int,
)

fun agendaRowLayout(
    card: TaskCard,
    now: Instant,
): AgendaRowLayout {
    val (visible, hidden) = visibleRowTags(card.tags, AGENDA_TAG_LIMIT)
    return AgendaRowLayout(
        title = card.name,
        start = formatTime(card.startedAt ?: now),
        end = card.estimatedFinishAt?.let(::formatTime),
        duration = cardDurationLabel(card),
        kind = card.kind,
        kindName = taskKindName(card.kind),
        actor = card.actor,
        status = agendaRowStatus(card.actor, card.status),
        priority = card.priority.takeIf { it != TaskPriority.Low },
        project = card.project,
        position = agendaRowPosition(card, now),
        tags = visible,
        hiddenTags = hidden,
    )
}

/** A posição no relógio (`agendaCardPosition` do web): sem início conta agora; sem fim, o fim é o início. */
fun agendaRowPosition(
    card: TaskCard,
    now: Instant,
): AgendaRowPosition {
    val started = card.startedAt ?: now
    val finished = card.estimatedFinishAt ?: started
    return when {
        !finished.isAfter(now) -> AgendaRowPosition.Past
        !started.isAfter(now) -> AgendaRowPosition.Running
        else -> AgendaRowPosition.Upcoming
    }
}

/** O status da linha (`agendaRowStatus` do web): a tarefa de agente sem status aparece na fila; a de pessoa fica como veio. */
fun agendaRowStatus(
    actor: TaskActor,
    status: TaskStatus?,
): TaskStatus? = if (actor == TaskActor.Agent) status ?: TaskStatus.Queued else status

/** O topo da Agenda: o dia escolhido como "Quarta-feira, 2 de dezembro", sem o ano. */
fun agendaHeading(dayKey: String): String = "${weekday(dayKey)}, ${longDate(dayKey).replace(YEAR_SUFFIX, "")}"

private val YEAR_SUFFIX = Regex(" de \\d{4}$")

private const val AGENDA_TAG_LIMIT = 2
