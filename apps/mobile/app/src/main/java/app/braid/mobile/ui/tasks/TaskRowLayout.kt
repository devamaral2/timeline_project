package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.RowTagPartition
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.agentKindHue
import app.braid.mobile.domain.task.cardDurationLabel
import app.braid.mobile.domain.task.cardIsOverdue
import app.braid.mobile.domain.task.cardRunDurationLabel
import app.braid.mobile.domain.task.cardWhenCompactLabel
import app.braid.mobile.domain.task.cardWhenLabel
import app.braid.mobile.domain.task.visibleRowTags
import java.time.Instant

/**
 * O que a Linha Pura desenha, sem Compose: o título, o tipo na frente dele (com o matiz quando é de agente), o quando
 * completo e o compacto, a duração, e as tags já particionadas em visíveis + `+N`. [TaskRow] só pinta este modelo, e os
 * testes o conferem na JVM contra as fixtures geradas pelas funções do web.
 */
data class TaskRowLayout(
    val title: String,
    val kind: TaskKind,
    val isAgent: Boolean,
    /** O quando completo (`Hoje, 09:00`), nas larguras padrão. */
    val whenText: String,
    /** O quando abreviado (`08:00`, `Ontem`, `há 3d`), nas telas estreitas. */
    val whenCompact: String,
    val overdue: Boolean,
    /** Na tarefa de agente, a duração de execução; na de pessoa, a planejada. Nula quando não há. */
    val duration: String?,
    /** O status que vira o ícone quadrado na ponta direita; nulo na tarefa de pessoa. */
    val status: TaskStatus?,
    /** A marca do projeto: o nome só serve de descrição para o leitor de tela. */
    val project: Project,
    /** As tags da Linha 2: as que cabem na fileira e a contagem das que sobraram. */
    val tags: RowTagPartition,
    /** O matiz OKLCH do símbolo, só nos tipos de agente; nulo no símbolo neutro de pessoa. */
    val kindHue: Float?,
)

fun taskRowLayout(
    card: TaskCard,
    now: Instant,
    ruleInPlaceOfTime: Boolean = false,
): TaskRowLayout {
    val isAgent = card.actor == TaskActor.Agent
    val duration = if (isAgent) cardRunDurationLabel(card, now) else cardDurationLabel(card)
    // Enquanto o agente corre, o quando já é o tempo decorrido; repetir a duração ao lado seria dizer a mesma coisa.
    val runningNow = isAgent && (card.status == TaskStatus.Starting || card.status == TaskStatus.Running)
    return TaskRowLayout(
        title = card.name,
        kind = card.kind,
        isAgent = isAgent,
        whenText = cardWhenLabel(card, now, ruleInPlaceOfTime),
        whenCompact = cardWhenCompactLabel(card, now, ruleInPlaceOfTime),
        overdue = cardIsOverdue(card, now),
        duration = duration.takeUnless { runningNow },
        status = card.status.takeIf { isAgent },
        project = card.project,
        tags = visibleRowTags(card.tags),
        kindHue = agentKindHue(card.kind),
    )
}
