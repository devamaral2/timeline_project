package app.braid.mobile.ui.tasks

import app.braid.mobile.domain.chat.LOCAL_ROUTE_NAME
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.cardAgentLabel
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.cardDurationLabel
import app.braid.mobile.domain.task.cardIsOverdue
import app.braid.mobile.domain.task.cardWhenLabel
import app.braid.mobile.domain.task.scheduledTaskStatusName
import app.braid.mobile.domain.task.taskKindName
import app.braid.mobile.domain.task.visibleRowTags
import app.braid.mobile.domain.timeline.scheduleLabel
import java.time.Instant

/**
 * O que a Linha Pura da lista desenha, sem Compose (`task-row.tsx` do web): o ícone do tipo colado no título e, na ponta
 * direita da mesma linha, o "quando" com a duração, o ícone do status de agente e a marca do projeto. As tags descem para
 * uma segunda linha, até três e o `+N` do resto. O código do tipo, a prioridade e o provedor não aparecem na linha: ficam
 * no detalhe. [TaskRow] só pinta este modelo, e os testes o conferem na JVM.
 */
data class TaskRowLayout(
    val kind: TaskKind,
    /** O nome do tipo, a descrição do ícone para o leitor de tela. */
    val kindName: String,
    val title: String,
    /** Nulo na tarefa agendada, que não tem horário próprio: o status e a regra vão na segunda linha. */
    val whenText: String?,
    val overdue: Boolean,
    /** A duração depois do "quando" ("· 1h30"); nula quando a tarefa não tem. */
    val duration: String?,
    /** A tarefa é de agente: a linha leva o ícone quadrado do status à direita. */
    val isAgent: Boolean,
    /** O status da tarefa de agente; nulo na de pessoa ou quando a API não mandou. */
    val agentStatus: TaskStatus?,
    val project: Project,
    /** Só na tarefa agendada: o status por extenso, que abre a segunda linha e é o nome do ícone. */
    val scheduledStatus: String?,
    /** Só na tarefa agendada: a regra ("Todo dia · 07:00"), depois do status. */
    val scheduleText: String?,
    /** A rota do chat local ("Claude (local)"), que abre a segunda linha antes das tags; nula nas demais tarefas. */
    val routeName: String?,
    /** O rótulo de quem atende a conversa (spec #321): o perfil, ou o Hermes antigo; nulo sem agente. Vem depois da rota na segunda linha. */
    val agentName: String?,
    /** As tags da segunda linha; vazia quando a tarefa não tem (sem linha). */
    val tags: List<String>,
    /** Quantas tags não couberam: o `+N`. */
    val hiddenTags: Int,
)

fun taskRowLayout(
    card: TaskCard,
    now: Instant,
    ruleInPlaceOfTime: Boolean = false,
): TaskRowLayout {
    val (visible, hidden) = visibleRowTags(card.tags, ROW_TAG_LIMIT)
    val scheduled = card.kind == TaskKind.Cron
    return TaskRowLayout(
        kind = card.kind,
        kindName = taskKindName(card.kind),
        title = card.name,
        whenText = if (scheduled) null else cardWhenLabel(card, now, ruleInPlaceOfTime),
        overdue = cardIsOverdue(card, now),
        duration = cardDurationLabel(card),
        isAgent = card.actor == TaskActor.Agent,
        agentStatus = card.status.takeIf { card.actor == TaskActor.Agent },
        project = card.project,
        scheduledStatus = if (scheduled) scheduledTaskStatusName(card.status) else null,
        scheduleText = card.schedule?.takeIf { scheduled }?.let(::scheduleLabel),
        routeName = LOCAL_ROUTE_NAME.takeIf { card.local },
        agentName = cardAgentLabel(card.agent, card.hermes).takeIf { card.actor == TaskActor.Agent },
        tags = visible,
        hiddenTags = hidden,
    )
}

private const val ROW_TAG_LIMIT = 3
