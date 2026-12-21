package app.braid.mobile.ui.tasks

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.domain.task.REFERENCE_STATUS_NAME
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.agentStatusName
import app.braid.mobile.domain.task.humanStatusName
import app.braid.mobile.domain.task.taskKindCode
import app.braid.mobile.domain.task.taskKindName

/** O nome curto do status de agente, o de `agentStatusNames` do web ("Na fila"); o status desconhecido não tem. */
fun agentStatusLabel(status: TaskStatus?): String? = agentStatusName(status)

/** O nome que o leitor de tela anuncia para o glifo: o de `taskStatusName` do web. */
fun taskStatusName(
    actor: TaskActor,
    status: TaskStatus?,
): String =
    if (actor == TaskActor.Agent) {
        // O status desconhecido não tem nome próprio: o leitor de tela só diz quem executa.
        agentStatusLabel(status)?.let { "Agente, ${it.lowercase()}" } ?: "Agente"
    } else {
        when (status) {
            null -> REFERENCE_STATUS_NAME
            TaskStatus.Unknown -> "Tarefa"
            else -> humanStatusName(status) ?: "Em aberto"
        }
    }

private const val GLYPH_STROKE = 1.75f

/** O visto e o X soltos têm o traço um pouco mais forte (o `strokeWidth` 2 do glifo do web). */
private const val GLYPH_STROKE_STRONG = 2f

/** A cor do glifo de pessoa por status, a do `task-glyphs.module.css`. */
@Composable
private fun glyphColor(status: TaskStatus?): Color {
    val tokens = braidTokens()
    return when (status) {
        null -> tokens.routine
        TaskStatus.Reserved -> tokens.warning
        TaskStatus.Done -> tokens.success
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
}

/** O ponto azul da tarefa de pessoa Sem status: sem moldura nem círculo. */
private val ReferenceDot = listOf(SvgPart(svgCircle(12f, 12f, 4.5f), fill = true))

/**
 * O desenho do glifo de pessoa (caixa de 24, sem moldura nem fundo): Em aberto é o círculo com ponto; Reservada, o marcador; Feito,
 * o visto; Cancelada, o X (os três soltos, sem círculo); Sem status, o ponto azul. O status que o app não conhece vale Em aberto.
 */
internal fun humanGlyphParts(status: TaskStatus?): List<SvgPart> =
    when (status) {
        null -> ReferenceDot
        TaskStatus.Reserved -> BraidIcons.bookmark
        TaskStatus.Done -> BraidIcons.check
        TaskStatus.Cancel -> BraidIcons.close
        else -> BraidIcons.openMark
    }

/** O traço do glifo: o visto e o X levam 2; o resto, 1,75. */
internal fun humanGlyphStroke(status: TaskStatus?): Float =
    if (status == TaskStatus.Done ||
        status == TaskStatus.Cancel
    ) {
        GLYPH_STROKE_STRONG
    } else {
        GLYPH_STROKE
    }

/**
 * O glifo do status: o de pessoa é o desenho solto de [humanGlyphParts]; tarefa de pessoa sem status é o ponto azul "Sem status".
 * O de agente é o ícone quadrado ([AgentStatusIcon]), nos mesmos lugares em que o de pessoa seria desenhado.
 */
@Composable
fun TaskStatusGlyph(
    actor: TaskActor,
    status: TaskStatus?,
    modifier: Modifier = Modifier,
    size: Dp = 22.dp,
) {
    if (actor == TaskActor.Agent) {
        AgentStatusIcon(status = status, modifier = modifier, size = size)
        return
    }
    SvgIcon(
        parts = humanGlyphParts(status),
        size = size,
        color = glyphColor(status),
        strokeWidth = humanGlyphStroke(status),
        modifier = modifier.clearAndSetSemantics { contentDescription = taskStatusName(actor, status) },
    )
}

/**
 * A cor do símbolo de um tipo de tarefa de pessoa, a mesma dos tokens de refeição, sono, treino e do azul de rotina
 * (o "Só agenda"); o tipo de agente segue apagado, salvo o green da marca no detalhe. Nulo para os tipos sem cor.
 */
@Composable
internal fun taskKindColor(kind: TaskKind): Color? {
    if (kind.actor != TaskActor.Human) return null
    return when (kind) {
        TaskKind.Common -> braidTokens().routine
        TaskKind.Meal -> documentTokens().meal
        TaskKind.Sleep -> documentTokens().sleep
        TaskKind.Training -> documentTokens().training
        else -> null
    }
}

/** A cor do símbolo do tipo no tema: a do tipo de pessoa, ou o tom apagado do tipo de agente e dos tipos sem cor. */
@Composable
internal fun taskKindTone(kind: TaskKind): Color = taskKindColor(kind) ?: MaterialTheme.colorScheme.onSurfaceVariant

/** O ícone do tipo nas linhas de Tarefas e da Agenda: 16 (18 no card), na cor do tipo de pessoa; [name] é o que o leitor de tela anuncia. */
@Composable
fun TaskKindIcon(
    kind: TaskKind,
    name: String,
    modifier: Modifier = Modifier,
    size: Dp = 16.dp,
) {
    SvgIcon(
        BraidIcons.taskKind(kind.code),
        size = size,
        color = taskKindTone(kind),
        strokeWidth = 1.9f,
        modifier =
            modifier.semantics {
                contentDescription = name
                role = Role.Image
            },
    )
}

/**
 * O ícone do tipo com o código escrito em mono ao lado; o código é o que o leitor de tela anuncia. O de pessoa leva a
 * cor do tipo, como a cápsula dos artefatos; com [brand] (o detalhe), o de agente sai no contorno verde da marca, sem
 * borda e sem fundo. Sem [showCode] só o desenho fica, e o nome do tipo é o que o leitor de tela anuncia.
 */
@Composable
fun TaskKindMark(
    kind: TaskKind,
    modifier: Modifier = Modifier,
    brand: Boolean = false,
    showCode: Boolean = true,
) {
    val tone =
        if (brand && kind.actor == TaskActor.Agent) {
            braidTokens().brand
        } else {
            taskKindTone(kind)
        }
    if (!showCode) {
        SvgIcon(
            BraidIcons.taskKind(kind.code),
            size = 16.dp,
            color = tone,
            strokeWidth = 1.9f,
            modifier =
                modifier.semantics {
                    contentDescription = taskKindName(kind)
                    role = Role.Image
                },
        )
        return
    }
    Row(modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
        SvgIcon(BraidIcons.taskKind(kind.code), size = 14.dp, color = tone, modifier = Modifier.clearAndSetSemantics {})
        Spacer(Modifier.width(6.dp))
        // Na web só o desenho ganha o verde da marca; o código segue apagado.
        val codeColor = MaterialTheme.colorScheme.onSurfaceVariant
        Text(text = taskKindCode(kind), color = codeColor, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1)
    }
}
