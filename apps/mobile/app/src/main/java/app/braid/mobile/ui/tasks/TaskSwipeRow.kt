package app.braid.mobile.ui.tasks

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.TaskSwipeContext
import app.braid.mobile.domain.task.TaskSwipeStop
import app.braid.mobile.domain.task.taskSwipeTargets
import app.braid.mobile.ui.threads.SwipeStop
import app.braid.mobile.ui.threads.SwipeVisual
import app.braid.mobile.ui.threads.SwipeableRow

/** O símbolo da parada que leva a tarefa a [stop]: Feito (visto), Cancelar (X), Reservar (marcador) ou Em aberto (círculo com ponto). */
@Composable
internal fun taskSwipeVisual(stop: TaskSwipeStop): SwipeVisual {
    val tokens = braidTokens()
    return when (stop.status) {
        TaskStatus.Done -> SwipeVisual(stop.label, BraidIcons.check, tokens.success, strokeWidth = 2f)
        TaskStatus.Cancel -> SwipeVisual(stop.label, BraidIcons.close, MaterialTheme.colorScheme.error, strokeWidth = 2f)
        TaskStatus.Reserved -> SwipeVisual(stop.label, BraidIcons.bookmark, tokens.warning)
        else -> SwipeVisual(stop.label, BraidIcons.openMark, MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * A linha de tarefa que desliza num trilho com paradas (ADR 0047). As paradas saem de [taskSwipeTargets], a regra de cada status,
 * calculadas do [card] que a lista põe na linha: o de antes do gesto, para elas não mudarem no meio da animação. A tarefa de
 * agente passa sem deslizar. Na lista de Tarefas toda ação faz a linha fechar de volta já no estado novo e sair; na Agenda
 * ([inAgenda]) o Feito e o "voltar a Em aberto" deixam a linha no lugar, que continua no dia com o glifo novo, e só Reservar e
 * Cancelar a fazem sumir. [onCommit] parte ao soltar (a tela grava), [onChange] quando a linha passa a mostrar o estado novo e
 * [onLeave] quando ela terminou. [content] recebe o status confirmado do fechar de gaveta ao fim da saída: Feito e Cancelar
 * apagam e riscam o título (só na lista; a Agenda não risca).
 */
@Composable
internal fun TaskSwipeRow(
    card: TaskCard,
    onCommit: (TaskCard, TaskStatus) -> Unit,
    modifier: Modifier = Modifier,
    onChange: (TaskCard, TaskStatus) -> Unit = { _, _ -> },
    onLeave: (TaskCard, TaskStatus) -> Unit = { _, _ -> },
    inAgenda: Boolean = false,
    content: @Composable (struck: Boolean) -> Unit,
) {
    val targets = taskSwipeTargets(card, if (inAgenda) TaskSwipeContext.Agenda else TaskSwipeContext.Tasks)
    if (targets == null) {
        content(false)
        return
    }
    // `map` é inline: o símbolo de cada parada sai da composição, com as cores do tema.
    val right = listOfNotNull(targets.right, targets.rightSecond).map { SwipeStop(it.status, taskSwipeVisual(it), it.stays) }
    val left = listOfNotNull(targets.left).map { SwipeStop(it.status, taskSwipeVisual(it), it.stays) }

    key(card.id) {
        SwipeableRow(
            right = right,
            left = left,
            onCommit = { status -> onCommit(card, status) },
            modifier = modifier,
            onChange = { status -> onChange(card, status) },
            onLeave = { status -> onLeave(card, status) },
        ) { leaving ->
            content(!inAgenda && (leaving == TaskStatus.Done || leaving == TaskStatus.Cancel))
        }
    }
}
