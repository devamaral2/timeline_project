package app.braid.mobile.ui.agents

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.agents.AgentTexts

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val Slide = 24.dp
private const val BUSY_ALPHA = 0.6f

/** Uma tela por cima da ficha ("Instalar skill", "Criar skill", os arquivos): ocupa a mesma folha e volta para ela. */
@Composable
internal fun SheetPanel(
    title: String,
    onClose: () -> Unit,
    wide: Boolean,
    reduced: Boolean,
    /** O que o botão de voltar diz. */
    closeLabel: String = AgentTexts.INSTALL_CLOSE,
    /** O que fica ao lado do voltar; [title] é também o nome da tela para o leitor de tela. */
    heading: @Composable RowScope.() -> Unit = { PanelTitle(title) },
    /** O que fica no fim da linha do título. */
    action: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val entrance = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut)) }
    Column(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                alpha = entrance.value
                translationX = Slide.toPx() * (1f - entrance.value)
            }.background(scheme.surface)
            .pointerInput(Unit) { detectTapGestures { } }
            .semantics { paneTitle = title }
            .then(if (wide) Modifier else Modifier.navigationBarsPadding()),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 8.dp, end = 20.dp, top = 16.dp, bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RoundButton(closeLabel, onClose) { SvgIcon(BraidIcons.chevronLeft, size = 22.dp, color = scheme.onBackground) }
            heading()
            action()
        }
        content()
    }
}

@Composable
private fun RowScope.PanelTitle(title: String) {
    Text(
        title,
        Modifier.weight(1f).semantics { heading() },
        color = MaterialTheme.colorScheme.onBackground,
        fontFamily = BraidDisplayFont,
        fontSize = 20.sp,
        lineHeight = 28.sp,
    )
}

/** O botão de texto no fim da linha do título, que troca o que a tela mostra. */
@Composable
internal fun PanelAction(
    label: String,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .height(44.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = MaterialTheme.colorScheme.onBackground, style = SmallText, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
internal fun RoundButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: @Composable () -> Unit,
) {
    Box(
        modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { icon() }
}

/** Sem `enabled = false`: o botão não muda de estado para quem tem o foco nele enquanto a rede responde. */
@Composable
internal fun ActionButton(
    label: String,
    busy: Boolean,
    color: Color = MaterialTheme.colorScheme.onBackground,
    description: String? = null,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier
            .height(44.dp)
            .alpha(if (busy) BUSY_ALPHA else 1f)
            .clip(shape)
            .border(1.dp, if (color == scheme.error) color else scheme.outlineVariant, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { if (description != null) contentDescription = description }
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = color, style = SmallText, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}
