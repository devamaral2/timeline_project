package app.braid.mobile.ui.agenda

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.TaskPriorityMark
import app.braid.mobile.ui.tasks.TaskStatusGlyph
import java.time.Instant

/**
 * A linha da Agenda no livro-razão (`agenda-row.tsx` do web): o horário numa coluna de 44 à esquerda, um fio vertical, e
 * o conteúdo em dois andares. O primeiro leva o título e a duração; o segundo, o tipo (ícone e nome) com até duas tags e,
 * na ponta direita, a prioridade, o status e o projeto. O toque na linha abre a tarefa; o glifo de status de qualquer
 * tarefa de pessoa é um alvo próprio, que abre a escolha de status. A tarefa que já passou apaga o horário e o título.
 */
@Composable
fun AgendaLedgerRow(
    card: TaskCard,
    now: Instant,
    onClick: () -> Unit,
    onStatusClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val layout = agendaRowLayout(card, now)
    val ink = MaterialTheme.colorScheme.onBackground
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = braidTokens().faint
    val past = layout.position == AgendaRowPosition.Past

    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .semantics(mergeDescendants = true) {}
                .padding(horizontal = 6.dp, vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            Modifier.width(44.dp).height(ROW_HEIGHT).padding(vertical = 1.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = layout.start,
                color = if (past) muted else ink,
                fontFamily = BraidMonoFont,
                fontWeight = FontWeight.SemiBold,
                fontSize = 12.5.sp,
                lineHeight = 19.sp,
                maxLines = 1,
            )
            Text(text = layout.end.orEmpty(), color = muted, fontFamily = BraidMonoFont, fontSize = 11.sp, lineHeight = 16.sp, maxLines = 1)
        }
        Box(
            Modifier
                .width(1.5.dp)
                .height(ROW_HEIGHT)
                .background(MaterialTheme.colorScheme.outline, RoundedCornerShape(2.dp)),
        )
        Column(Modifier.weight(1f).height(ROW_HEIGHT), verticalArrangement = Arrangement.SpaceBetween) {
            Row(
                Modifier.fillMaxWidth().height(21.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = layout.title,
                    modifier = Modifier.weight(1f),
                    color = if (past) muted else ink,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    lineHeight = 21.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                layout.duration?.let { duration ->
                    Text(text = duration, color = muted, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1)
                }
            }
            Row(
                Modifier.fillMaxWidth().height(20.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // O tipo e as tags encolhem e somem à direita antes de encostar nas marcas.
                Row(
                    Modifier.weight(1f).clipToBounds(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SvgIcon(
                        BraidIcons.taskKind(layout.kind.code),
                        size = 16.dp,
                        color = muted,
                        strokeWidth = 1.9f,
                        modifier =
                            Modifier.semantics {
                                contentDescription = layout.kindName
                                role = Role.Image
                            },
                    )
                    Text(
                        text = layout.kindName,
                        modifier = Modifier.clearAndSetSemantics {},
                        color = muted,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis,
                    )
                    layout.tags.forEach { tag -> TagText("#$tag", faint) }
                    if (layout.hiddenTags > 0) TagText("+${layout.hiddenTags}", faint)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
                    layout.priority?.let { priority -> TaskPriorityMark(priority) }
                    StatusMark(card, onStatusClick)
                    ProjectMark(layout.project, labelled = true)
                }
            }
        }
    }
}

/** O status num quadrado de 20: o ícone quadrado do agente (16) ou o glifo de pessoa (17), que é um botão quando a tela deixa. */
@Composable
private fun StatusMark(
    card: TaskCard,
    onStatusClick: (() -> Unit)?,
) {
    if (card.actor == TaskActor.Agent) {
        // Sem status da API, a Agenda mostra "na fila", como o web.
        Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
            AgentStatusIcon(status = card.status ?: TaskStatus.Queued, size = 16.dp)
        }
        return
    }
    val target =
        if (onStatusClick == null) {
            Modifier.size(20.dp)
        } else {
            Modifier
                .size(20.dp)
                .clip(RoundedCornerShape(5.dp))
                .clickable(role = Role.Button, onClickLabel = "Mudar status de “${card.name}”", onClick = onStatusClick)
        }
    Box(target, contentAlignment = Alignment.Center) {
        TaskStatusGlyph(actor = card.actor, status = card.status, size = 17.dp)
    }
}

@Composable
private fun TagText(
    text: String,
    color: Color,
) {
    Text(text = text, color = color, fontFamily = BraidMonoFont, fontSize = 11.sp, lineHeight = 16.sp, maxLines = 1, softWrap = false)
}

private val ROW_HEIGHT = 46.dp
