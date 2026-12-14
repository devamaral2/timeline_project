package app.braid.mobile.ui.agenda

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.domain.task.RowWhen
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.TaskCardLines
import app.braid.mobile.ui.tasks.TaskPriorityMark
import app.braid.mobile.ui.tasks.TaskStatusGlyph
import java.time.Instant

/**
 * A linha da Agenda (ADR 0047, prancha Cards): o horário numa coluna de 40 à esquerda (o início em negrito, o fim apagado em
 * mono), um fio vertical e, ao lado, o mesmo card da lista de Tarefas ([TaskCardLines]): título e tipo em cima; embaixo o
 * projeto, a duração e as tags e, na ponta, o glifo de status e a prioridade. O glifo não é botão: o status muda pelos
 * gestos da linha e pelo detalhe. O toque na linha abre a tarefa; a tarefa que já passou apaga o horário e o título.
 */
@Composable
fun AgendaLedgerRow(
    card: TaskCard,
    now: Instant,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val layout = agendaRowLayout(card, now)
    val ink = MaterialTheme.colorScheme.onBackground
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val past = layout.position == AgendaRowPosition.Past

    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics(mergeDescendants = true) {}
                .padding(horizontal = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Column(Modifier.width(TIME_COLUMN_WIDTH).padding(vertical = 11.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = layout.start,
                color = if (past) muted else ink,
                fontFamily = BraidMonoFont,
                fontWeight = FontWeight.SemiBold,
                fontSize = 14.sp,
                lineHeight = 22.sp,
                maxLines = 1,
            )
            layout.end?.let { end ->
                Text(text = end, color = muted, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 18.sp, maxLines = 1)
            }
        }
        Box(Modifier.width(1.dp).fillMaxHeight().background(MaterialTheme.colorScheme.outline))
        TaskCardLines(
            title = layout.title,
            kind = layout.kind,
            kindName = layout.kindName,
            project = layout.project,
            whenText = layout.duration?.let { RowWhen(relative = null, detail = it, overdue = false) },
            tags = layout.tags,
            modifier = Modifier.weight(1f).padding(vertical = 11.dp),
            titleColor = if (past) muted else ink,
        ) {
            if (card.actor == TaskActor.Agent) {
                AgentStatusIcon(status = layout.status, size = 18.dp)
            } else {
                TaskStatusGlyph(actor = card.actor, status = layout.status, size = 18.dp)
            }
            layout.priority?.let { TaskPriorityMark(it) }
        }
    }
}

/** A largura da coluna do horário; a [FreeTimeRow] usa a mesma. */
internal val TIME_COLUMN_WIDTH = 40.dp

/** A altura da grade da [FreeTimeRow]: o horário, o fio e a faixa tracejada. */
internal val LEDGER_ROW_HEIGHT = 46.dp
