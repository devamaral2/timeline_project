package app.braid.mobile.ui.project

import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.artifactTypeLabel
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.cardWhenLabel
import app.braid.mobile.ui.tasks.agentStatusLabel
import app.braid.mobile.ui.tasks.taskStatusName
import java.time.Instant

// A linha de baixo de cada item das listas do projeto, como o `ProjectDetailScreen.tsx` a escreve.

/** "Em aberto · Hoje, 09:00"; na tarefa de agente, o nome curto do status ("Trabalhando · há 12 min"). */
internal fun projectTaskLine(
    card: TaskCard,
    now: Instant,
): String {
    val agent = card.actor == TaskActor.Agent && card.status != null
    val status = if (agent) agentStatusLabel(card.status) ?: "Agente" else taskStatusName(TaskActor.Human, card.status)
    return "$status · ${cardWhenLabel(card, now)}"
}

/** "Nota · hoje, 09:12": o tipo e quando o artefato mudou por último. */
internal fun projectArtifactLine(
    artifact: Artifact,
    now: Instant,
): String = "${artifactTypeLabel(artifact.type)} · ${whenLabel(artifact.updatedAt, now)}"
