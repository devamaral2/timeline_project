package app.braid.mobile.ui.tasks

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.taskSwipeTargets
import app.braid.mobile.domain.thread.SwipeDirection
import app.braid.mobile.ui.threads.HoldChoice
import app.braid.mobile.ui.threads.SwipeExit
import app.braid.mobile.ui.threads.SwipeReveal
import app.braid.mobile.ui.threads.SwipeVisual
import app.braid.mobile.ui.threads.SwipeableRow

/** O símbolo da ação que leva a tarefa a [target]: Feito (check), Cancelar (X), Reservar (marcador) ou Em aberto (círculo). */
@Composable
internal fun taskSwipeVisual(target: TaskStatus?): SwipeVisual {
    val tokens = braidTokens()
    return when (target) {
        TaskStatus.Done -> SwipeVisual("Feito", BraidIcons.check, tokens.success)
        TaskStatus.Cancel -> SwipeVisual("Cancelar", BraidIcons.close, MaterialTheme.colorScheme.error)
        TaskStatus.Reserved -> SwipeVisual("Reservar", BraidIcons.bookmark, tokens.warning)
        else -> SwipeVisual("Em aberto", listOf(SvgPart(svgCircle(12f, 12f, 9f))), MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * A linha de tarefa que desliza e segura (ADR 0047). Os gestos saem de [taskSwipeTargets], a regra de cada status; a tarefa de
 * agente passa sem deslizar. Na lista de Tarefas toda ação faz a linha sair voando e fechar; na Agenda ([inAgenda]) o Feito e o
 * "voltar a Em aberto" deixam a linha no lugar, que continua no dia com o glifo novo, e só Reservar e Cancelar a fazem sumir.
 * [onChange] recebe o status novo depois que a linha acabou de sair ou voltar.
 */
@Composable
internal fun TaskSwipeRow(
    card: TaskCard,
    arriving: Boolean,
    reveal: SwipeReveal,
    onChange: (TaskCard, TaskStatus) -> Unit,
    modifier: Modifier = Modifier,
    inAgenda: Boolean = false,
    content: @Composable () -> Unit,
) {
    val targets = taskSwipeTargets(card)
    if (targets == null) {
        content()
        return
    }

    fun exitOf(target: TaskStatus?): SwipeExit =
        if (inAgenda && (target == TaskStatus.Done || target == TaskStatus.Todo)) SwipeExit.Return else SwipeExit.Fly
    key(card.id) {
        SwipeableRow(
            right = targets.right?.let { taskSwipeVisual(it) },
            left = targets.left?.let { taskSwipeVisual(it) },
            arriving = arriving,
            onCommit = { direction ->
                val target = if (direction == SwipeDirection.Right) targets.right else targets.left
                if (target != null) onChange(card, target)
            },
            modifier = modifier,
            rightExit = exitOf(targets.right),
            hold = targets.hold.map { HoldChoice(taskSwipeVisual(it), exitOf(it)) },
            onChoose = { index -> onChange(card, targets.hold[index]) },
            key = card.id,
            reveal = reveal,
            labelled = true,
            content = content,
        )
    }
}
