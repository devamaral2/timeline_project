package app.braid.mobile.ui.agenda

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidSansFont
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agenda.FreeSlot
import app.braid.mobile.domain.agenda.freeWindowGrade
import app.braid.mobile.domain.time.hoursAndMinutes

/**
 * Uma janela livre na grade do livro-razão (`.freeRow` de `agenda.module.css`): o início e o fim na coluna da esquerda,
 * o fio tracejado na cor da janela, "Livre" com "Janela livre · planejar com o Hermes" embaixo, e a duração em destaque
 * na serifa. A cor anda na régua de [freeWindowGrade] (apagada aos 15 minutos, verde-água dali em diante). Tocar entrega
 * a janela à tela, que a leva ao chat (ticket 12).
 */
@Composable
fun FreeTimeRow(
    slot: FreeSlot,
    onPlan: () -> Unit,
) {
    val tokens = braidTokens()
    val grade = freeWindowGrade(slot.minutes)
    val faint = MaterialTheme.colorScheme.outline
    val tone = lerp(lerp(faint, tokens.brand, grade.low / PERCENT), tokens.brandAccent, grade.high / PERCENT)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val start = freeStartLabel(slot)
    val end = freeEndLabel(slot)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onPlan)
                .semantics(mergeDescendants = true) { contentDescription = "Planejar com o Hermes a janela livre das $start às $end" }
                .padding(horizontal = 6.dp, vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            Modifier
                .width(44.dp)
                .height(ROW_HEIGHT)
                .padding(vertical = 1.dp)
                .clearAndSetSemantics {},
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(start, color = muted, fontFamily = BraidMonoFont, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp, lineHeight = 19.sp)
            Text(end, color = muted, fontFamily = BraidMonoFont, fontSize = 11.sp, lineHeight = 16.sp)
        }
        Box(Modifier.width(1.5.dp).height(ROW_HEIGHT).dashedLine(tone))
        Column(Modifier.weight(1f).clearAndSetSemantics {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                text = if (slot.endsAtMidnight) "Livre até o fim do dia" else "Livre",
                color = muted,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                lineHeight = 21.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = "Janela livre · planejar com o Hermes",
                color = muted,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        DurationFigure(slot.minutes, tone, muted, Modifier.clearAndSetSemantics {})
    }
}

private val ROW_HEIGHT = 46.dp

/** As horas e os minutos na serifa, na cor da janela, com a unidade pequena ao lado (o `DurationFigure` do web). */
@Composable
private fun DurationFigure(
    minutes: Int,
    tone: Color,
    muted: Color,
    modifier: Modifier = Modifier,
) {
    val (hours, rest) = hoursAndMinutes(minutes)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        if (hours > 0) {
            Figure(hours, tone)
            UnitLabel("h", muted)
        }
        if (rest > 0) {
            Figure(rest, tone, Modifier.padding(start = if (hours > 0) 4.dp else 0.dp))
            UnitLabel("min", muted)
        }
    }
}

@Composable
private fun RowScope.Figure(
    value: Int,
    tone: Color,
    modifier: Modifier = Modifier,
) {
    Text(
        text = value.toString(),
        modifier = modifier.alignByBaseline(),
        color = tone,
        fontFamily = BraidDisplayFont,
        fontSize = 22.sp,
        lineHeight = 24.sp,
        style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
        maxLines = 1,
    )
}

@Composable
private fun RowScope.UnitLabel(
    text: String,
    muted: Color,
) {
    Text(
        text = text,
        modifier = Modifier.alignByBaseline(),
        color = muted,
        fontFamily = BraidSansFont,
        fontSize = 12.sp,
        maxLines = 1,
    )
}

private const val PERCENT = 100f

/** O fio vertical tracejado (3 de traço, 3 de vão), na largura do próprio elemento. */
private fun Modifier.dashedLine(color: Color): Modifier =
    drawBehind {
        drawLine(
            color = color,
            start = Offset(size.width / 2, 0f),
            end = Offset(size.width / 2, size.height),
            strokeWidth = size.width,
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx())),
        )
    }
