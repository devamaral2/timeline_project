package app.braid.mobile.ui.tasks

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.RowWhen
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import java.time.Instant

/**
 * O card da tarefa na lista de Tarefas (ADR 0047, prancha Cards), sem botão de status: o status muda pelos gestos e pelo
 * detalhe. Duas linhas, com 6 dp entre elas e 11 dp de respiro em cima e embaixo; o desenho está em [TaskCardLines]. O toque
 * abre o detalhe da tarefa; sem [onClick] a linha é só leitura. O que ela mostra sai de [taskRowLayout].
 */
@Composable
fun TaskRow(
    card: TaskCard,
    now: Instant,
    modifier: Modifier = Modifier,
    /** O toque na linha abre o detalhe da tarefa; sem isso a linha é só leitura. */
    onClick: (() -> Unit)? = null,
    /** A lista pede a regra da série no lugar do horário, quando a ocorrência segue uma. */
    ruleInPlaceOfTime: Boolean = false,
    /** O respiro de baixo; a lista o zera quando a gaveta das subtarefas vem logo depois. */
    bottomPadding: Dp = TASK_ROW_BOTTOM_PADDING,
    /** A linha descansa no estado novo de Feito ou Cancelar: o título apaga e ganha o risco antes de ela sair. */
    struck: Boolean = false,
) {
    val layout = taskRowLayout(card, now, ruleInPlaceOfTime)
    val titleColor by animateColorAsState(
        targetValue = if (struck) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onBackground,
        animationSpec = tween(Motion.SWIPE_RELEASE_MS),
        label = "swipe-title",
    )
    TaskCardLines(
        title = layout.title,
        kind = layout.kind,
        kindName = layout.kindName,
        project = layout.project,
        whenText = layout.whenText,
        tags = layout.tags,
        titleColor = titleColor,
        struck = struck,
        modifier =
            modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 44.dp)
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .semantics(mergeDescendants = true) {}
                .padding(top = ROW_VERTICAL_PADDING, bottom = bottomPadding),
    ) {
        if (card.actor == TaskActor.Human) TaskStatusGlyph(actor = card.actor, status = layout.status, size = MARK_SIZE)
        layout.priority?.let { TaskPriorityMark(it) }
    }
}

/**
 * As duas linhas do card, de tarefa e de Agenda. A primeira leva o [title] (uma linha, reticências) e, na ponta, o nome do tipo
 * e o ícone dele; a segunda, o projeto, o [whenText] e as [tags] (que quebram linha) e, na ponta, as [marks] (o glifo de status
 * e a prioridade). [titleColor] apaga o título da tarefa que já passou na Agenda.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TaskCardLines(
    title: String,
    kind: TaskKind,
    kindName: String,
    project: Project,
    whenText: RowWhen?,
    tags: List<String>,
    modifier: Modifier = Modifier,
    titleColor: Color = MaterialTheme.colorScheme.onBackground,
    /** O título leva o risco (o descanso de Feito e Cancelar no gesto). */
    struck: Boolean = false,
    marks: @Composable () -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = braidTokens().faint
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 22.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = title,
                modifier = Modifier.weight(1f),
                color = titleColor,
                textDecoration = if (struck) TextDecoration.LineThrough else null,
                fontSize = 16.sp,
                fontWeight = FontWeight.Normal,
                lineHeight = 22.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = kindName,
                    modifier = Modifier.clearAndSetSemantics {},
                    color = muted,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    maxLines = 1,
                )
                TaskKindIcon(kind, kindName, size = MARK_SIZE)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
            FlowRow(
                Modifier.weight(1f),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                ProjectLine(project, markFirst = true)
                if (whenText != null) {
                    MonoMeta("·", faint)
                    Row {
                        whenText.relative?.let { relative ->
                            MonoMeta(relative, if (whenText.overdue) MaterialTheme.colorScheme.error else muted)
                        }
                        if (whenText.relative != null && whenText.detail != null) MonoMeta(" ", muted)
                        whenText.detail?.let { MonoMeta(it, muted) }
                    }
                }
                // As tags: neutras, sem cor; as cores de tag são dos filtros e da edição.
                tags.forEach { tag -> MonoMeta("#$tag", faint) }
            }
            Row(
                Modifier.height(18.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                marks()
            }
        }
    }
}

/** O texto em mono de 12 da segunda linha: o "quando", a duração e as tags. */
@Composable
private fun MonoMeta(
    text: String,
    color: Color,
) {
    Text(
        text = text,
        color = color,
        fontFamily = BraidMonoFont,
        fontSize = 12.sp,
        lineHeight = 18.sp,
        maxLines = 1,
        softWrap = false,
    )
}

private val MARK_SIZE = 18.dp
private val ROW_VERTICAL_PADDING = 11.dp

/** O respiro de baixo da linha, que a lista repete quando não há gaveta de subtarefas embaixo. */
val TASK_ROW_BOTTOM_PADDING = 11.dp
