package app.braid.mobile.ui.tasks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import java.time.Instant

/**
 * A Linha Pura das listas (`task-row.tsx` do web). À esquerda, o glifo de status (ou, na tarefa de agente, o de situação
 * ou um ponto inerte), sempre na altura da linha do título; no resto, o ícone do tipo colado no título e, na ponta
 * direita, o "quando" com a duração, o ícone do status de agente e a marca do projeto. As tags, quando há, descem para
 * uma segunda linha neutra, até três e o `+N` do resto. O que a linha mostra sai de [taskRowLayout].
 */
@Composable
fun TaskRow(
    card: TaskCard,
    now: Instant,
    modifier: Modifier = Modifier,
    /** O toque na linha abre o detalhe da tarefa; sem isso a linha é só leitura. */
    onClick: (() -> Unit)? = null,
    /** Quando a tela deixa o glifo de status ser tocado, o que acontece com o toque; sem isso o glifo é só leitura. */
    onStatusClick: (() -> Unit)? = null,
    /**
     * Na tarefa de agente que terminou, o toque no glifo da esquerda, que mostra a situação; sem isso ou sem situação
     * (esperando você, tarefa agendada) o glifo é o ponto inerte.
     */
    onSituationClick: (() -> Unit)? = null,
    /** A lista pede a regra da série no lugar do horário, quando a ocorrência segue uma. */
    ruleInPlaceOfTime: Boolean = false,
    /** O respiro de baixo; a lista o zera quando a gaveta das subtarefas vem logo depois. */
    bottomPadding: Dp = TASK_ROW_BOTTOM_PADDING,
) {
    val isAgent = card.actor == TaskActor.Agent
    val layout = taskRowLayout(card, now, ruleInPlaceOfTime)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = braidTokens().faint

    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 44.dp)
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .semantics(mergeDescendants = true) {}
                .padding(top = ROW_TOP_PADDING, bottom = bottomPadding),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (isAgent) {
            AgentLead(card, onSituationClick)
        } else {
            val glyphBox =
                if (onStatusClick == null) {
                    Modifier.size(GLYPH_SLOT_WIDTH, HEAD_HEIGHT)
                } else {
                    Modifier.size(GLYPH_SLOT_WIDTH, HEAD_HEIGHT).clickable(role = Role.Button, onClick = onStatusClick)
                }
            Box(glyphBox, contentAlignment = Alignment.Center) {
                TaskStatusGlyph(actor = card.actor, status = card.status, size = GLYPH_SIZE)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Row(
                Modifier.fillMaxWidth().defaultMinSize(minHeight = HEAD_HEIGHT),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TaskKindIcon(layout.kind, layout.kindName)
                Text(
                    text = layout.title,
                    modifier = Modifier.weight(1f),
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    lineHeight = 21.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    layout.whenText?.let { whenText ->
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                            MonoMeta(whenText, if (layout.overdue) MaterialTheme.colorScheme.error else muted)
                            layout.duration?.let { duration -> MonoMeta("· $duration", muted) }
                        }
                    }
                    if (layout.isAgent) AgentStatusIcon(status = layout.agentStatus, size = 16.dp, label = layout.scheduledStatus)
                    ProjectMark(layout.project, labelled = true)
                }
            }
            // As tags: uma fileira neutra na coluna do título, sem cor; as cores de tag são dos filtros e da edição.
            if (layout.scheduledStatus != null || layout.routeName != null || layout.agentName != null || layout.tags.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().clipToBounds(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    // Na tarefa agendada, o status por extenso e a regra.
                    layout.scheduledStatus?.let { status -> MonoMeta(status, muted) }
                    layout.scheduleText?.let { rule -> MonoMeta(rule, faint) }
                    // A rota do chat local ("Claude (local)") abre a fileira: de onde veio a conversa.
                    layout.routeName?.let { name -> MonoMeta(name, muted) }
                    // Quem atende a conversa (spec #321): o rótulo do perfil, ou "Hermes" na conversa antiga.
                    layout.agentName?.let { name -> MonoMeta(name, muted) }
                    layout.tags.forEach { tag -> MonoMeta("#$tag", faint) }
                    if (layout.hiddenTags > 0) MonoMeta("+${layout.hiddenTags}", faint)
                }
            }
        }
    }
}

/** O texto em mono de 11,5 da linha: o "quando", a duração e as tags. */
@Composable
private fun MonoMeta(
    text: String,
    color: Color,
) {
    Text(
        text = text,
        color = color,
        fontFamily = BraidMonoFont,
        fontSize = 11.5.sp,
        lineHeight = 16.sp,
        maxLines = 1,
        softWrap = false,
    )
}

/** O que ocupa a esquerda da tarefa de agente: o glifo de situação que abre as três opções (tarefa que terminou, na lista) ou o ponto inerte (18 dp, a 40%). */
@Composable
private fun AgentLead(
    card: TaskCard,
    onSituationClick: (() -> Unit)?,
) {
    val situation = card.situation
    if (situation != null && onSituationClick != null) {
        Box(
            Modifier.size(GLYPH_SLOT_WIDTH, HEAD_HEIGHT).clickable(role = Role.Button, onClick = onSituationClick),
            contentAlignment = Alignment.Center,
        ) {
            TaskSituationGlyph(situation, size = GLYPH_SIZE, description = "${situationName(situation)}. Mudar situação de “${card.name}”")
        }
        return
    }
    Box(Modifier.size(GLYPH_SLOT_WIDTH, HEAD_HEIGHT).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        SvgIcon(
            listOf(SvgPart("M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z", fill = true)),
            size = GLYPH_SIZE,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = IDLE_DOT_ALPHA),
        )
    }
}

/** A caixa do glifo: 24 de largura e a altura da linha do título, para o centro dos dois coincidir com ou sem tags. */
private val GLYPH_SLOT_WIDTH = 24.dp
private val HEAD_HEIGHT = 34.dp
private val GLYPH_SIZE = 18.dp
private val ROW_TOP_PADDING = 5.dp

/** O respiro de baixo da linha, que a lista repete quando não há gaveta de subtarefas embaixo. */
val TASK_ROW_BOTTOM_PADDING = 3.dp
private const val IDLE_DOT_ALPHA = 0.4f
