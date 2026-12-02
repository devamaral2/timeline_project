package app.braid.mobile.ui.tasks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import java.time.Instant

/** O corte em que a Linha 1 passa a usar o quando abreviado, o mesmo do web. */
private const val NARROW_WIDTH_DP = 420

/**
 * A Linha Pura das listas. Uma linha principal de 44dp com o glifo de status à esquerda, o símbolo do tipo na frente do
 * título (sem o código) e, na ponta direita em mono, o quando + duração, o ícone do status de agente e a marca do
 * projeto — os dois últimos em 16dp. A segunda linha só existe quando há subtarefas e/ou tags: o controle `N/M
 * subtarefas` e as tags neutras com `+N`, alinhados ao título. A árvore aberta vem dentro da mesma coluna, com o fio
 * contínuo descendo do glifo. O que a linha mostra sai de [taskRowLayout], a partir do cartão e de [now].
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
     * Na tarefa de agente que terminou, o toque no glifo da esquerda, que mostra a situação; sem isso (a Agenda) ou sem
     * situação (esperando você, execução agendada) o glifo é o ponto inerte.
     */
    onSituationClick: (() -> Unit)? = null,
    /** A lista pede a regra da série no lugar do horário, quando a ocorrência segue uma. */
    ruleInPlaceOfTime: Boolean = false,
    /** O respiro de baixo; a lista o zera quando a árvore das subtarefas vem logo depois. */
    bottomPadding: Dp = ROW_PADDING,
    /** O controle compacto das subtarefas (`[pizza] N/M ▾`), que abre a Linha 2. */
    subtaskToggle: (@Composable () -> Unit)? = null,
    /** A árvore aberta das subtarefas, dentro da mesma coluna de texto. */
    subtree: (@Composable () -> Unit)? = null,
) {
    val isAgent = card.actor == TaskActor.Agent
    val layout = taskRowLayout(card, now, ruleInPlaceOfTime)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val narrow = LocalConfiguration.current.screenWidthDp <= NARROW_WIDTH_DP
    val hasSecondLine = subtaskToggle != null || layout.tags.visible.isNotEmpty()

    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .semantics(mergeDescendants = true) {}
                .padding(bottom = bottomPadding),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (isAgent) {
            AgentLead(card, onSituationClick)
        } else {
            val glyphBox =
                if (onStatusClick == null) {
                    Modifier.size(width = GLYPH_SLOT, height = ROW_HEIGHT)
                } else {
                    Modifier.size(width = GLYPH_SLOT, height = ROW_HEIGHT).clickable(role = Role.Button, onClick = onStatusClick)
                }
            Box(glyphBox, contentAlignment = Alignment.Center) {
                TaskStatusGlyph(actor = card.actor, status = card.status)
            }
        }
        Column(Modifier.weight(1f)) {
            // Linha 1: o símbolo do tipo na frente do título e a ponta direita em mono.
            Row(
                Modifier.fillMaxWidth().height(ROW_HEIGHT),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TaskKindMark(kind = layout.kind, iconOnly = true)
                Text(
                    text = layout.title,
                    modifier = Modifier.weight(1f),
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 16.sp,
                    lineHeight = 22.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (narrow) layout.whenCompact else layout.whenText,
                        color = if (layout.overdue) MaterialTheme.colorScheme.error else muted,
                        fontFamily = BraidMonoFont,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        maxLines = 1,
                    )
                    layout.duration?.let { duration ->
                        Text(text = "·", color = muted, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 18.sp)
                        Text(
                            text = duration,
                            color = muted,
                            fontFamily = BraidMonoFont,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            maxLines = 1,
                        )
                    }
                    layout.status?.let { status -> AgentStatusIcon(status = status, size = 16.dp) }
                    ProjectMark(layout.project, labelled = true)
                }
            }
            // Linha 2: subtarefas e tags, alinhadas ao título (a coluna já começa a 38dp).
            if (hasSecondLine) {
                Row(
                    Modifier.fillMaxWidth().height(SECOND_LINE_HEIGHT),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    subtaskToggle?.invoke()
                    if (subtaskToggle != null && layout.tags.visible.isNotEmpty()) {
                        Text(text = "·", color = muted, fontSize = 13.sp, lineHeight = 18.sp)
                    }
                    Row(
                        modifier = Modifier.weight(1f),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        layout.tags.visible.forEach { tag ->
                            Text(
                                text = "#$tag",
                                color = muted,
                                fontSize = 13.sp,
                                lineHeight = 18.sp,
                                maxLines = 1,
                            )
                        }
                        if (layout.tags.hidden > 0) {
                            Text(
                                text = "+${layout.tags.hidden}",
                                color = muted,
                                fontFamily = BraidMonoFont,
                                fontSize = 13.sp,
                                lineHeight = 18.sp,
                                maxLines = 1,
                                modifier =
                                    Modifier.semantics {
                                        contentDescription =
                                            moreTagsDescription(
                                                layout.tags.hidden,
                                                card.tags.drop(layout.tags.visible.size),
                                            )
                                    },
                            )
                        }
                    }
                }
            }
            if (subtree != null) {
                // Mesmo recuo do web: a árvore começa no glifo (12dp), 26dp à esquerda da coluna.
                Box(Modifier.offset(x = (-26).dp)) { subtree() }
            }
        }
    }
}

/** O que ocupa a esquerda da tarefa de agente: o glifo de situação que abre as três opções ou o ponto inerte de [GLYPH_SLOT] (22 dp, a 40%). */
@Composable
private fun AgentLead(
    card: TaskCard,
    onSituationClick: (() -> Unit)?,
) {
    val situation = card.situation
    if (situation != null && onSituationClick != null) {
        val glyph =
            Modifier
                .size(width = GLYPH_SLOT, height = ROW_HEIGHT)
                .clickable(role = Role.Button, onClick = onSituationClick)
        Box(glyph, contentAlignment = Alignment.Center) {
            TaskSituationGlyph(situation, description = "${situationName(situation)}. Mudar situação de “${card.name}”")
        }
        return
    }
    Box(Modifier.size(width = GLYPH_SLOT, height = ROW_HEIGHT).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        SvgIcon(
            listOf(SvgPart("M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z", fill = true)),
            size = 22.dp,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = IDLE_DOT_ALPHA),
        )
    }
}

/** O que o leitor de tela anuncia no `+N`: quantas tags ficaram de fora e quais são. */
private fun moreTagsDescription(
    hidden: Int,
    tags: List<String>,
): String {
    val plural = if (hidden == 1) "tag" else "tags"
    return "Mais $hidden $plural: ${tags.joinToString(", ")}"
}

private val GLYPH_SLOT = 24.dp

/** A altura da Linha 1 e da Linha 2, as mesmas medidas do web. */
private val ROW_HEIGHT = 44.dp
private val SECOND_LINE_HEIGHT = 44.dp
private val ROW_PADDING = 16.dp
private const val IDLE_DOT_ALPHA = 0.4f
