package app.braid.mobile.ui.providers

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import app.braid.mobile.core.designsystem.Motion

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private const val VEIL_ALPHA = 0.5f
private const val WIDE_SCREEN_DP = 768
private val Corner = 18.dp

/** Um diálogo curto com título: folha no celular, caixa no meio da tela larga, sempre acima do teclado. Tocar fora chama [onDismiss]. */
@Composable
internal fun SheetDialog(
    title: String,
    reduced: Boolean,
    onDismiss: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        // O véu é o da folha: sem o escurecimento da janela do diálogo por cima.
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        val scheme = MaterialTheme.colorScheme
        val wide = LocalConfiguration.current.screenWidthDp >= WIDE_SCREEN_DP
        val entrance = remember { Animatable(if (reduced) 1f else 0f) }
        LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut)) }
        val shape = if (wide) RoundedCornerShape(Corner) else RoundedCornerShape(topStart = Corner, topEnd = Corner)

        Box(Modifier.fillMaxSize()) {
            Box(
                Modifier
                    .fillMaxSize()
                    .drawBehind { drawRect(scheme.scrim.copy(alpha = VEIL_ALPHA * entrance.value)) }
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onDismiss)
                    .clearAndSetSemantics {},
            )
            Box(
                Modifier.fillMaxSize().statusBarsPadding().imePadding(),
                contentAlignment = if (wide) Alignment.Center else Alignment.BottomCenter,
            ) {
                Column(
                    Modifier
                        .widthIn(max = if (wide) 420.dp else 640.dp)
                        .fillMaxWidth()
                        .graphicsLayer { translationY = size.height * (1f - entrance.value) }
                        .clip(shape)
                        .background(scheme.surface)
                        .border(1.dp, scheme.outline, shape)
                        .pointerInput(Unit) { detectTapGestures { } }
                        .semantics { paneTitle = title }
                        .verticalScroll(rememberScrollState())
                        .navigationBarsPadding()
                        .padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        title,
                        color = scheme.onSurface,
                        style =
                            MaterialTheme.typography.headlineSmall.copy(
                                fontWeight = FontWeight.Medium,
                                fontSize = 20.sp,
                                lineHeight = 28.sp,
                            ),
                    )
                    content()
                }
            }
        }
    }
}
