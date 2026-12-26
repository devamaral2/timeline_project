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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.domain.providers.ProvidersTexts

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private const val VEIL_ALPHA = 0.5f
private const val WIDE_SCREEN_DP = 768
private val Corner = 18.dp

/** Os textos de uma confirmação de remover: o da chave e o do computador usam a mesma folha. */
internal data class ConfirmRemoveTexts(
    val title: String,
    val warning: String,
    val confirm: String,
    val busy: String,
    val failed: String,
    val cancel: String,
)

/** A confirmação de remover uma chave, a mesma em Provedores, no Vault e em Conexões. */
@Composable
internal fun RemoveKeyDialog(
    removal: KeyRemoval,
    reduced: Boolean,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) = ConfirmRemoveDialog(
    texts =
        ConfirmRemoveTexts(
            title = ProvidersTexts.removeQuestion(removal.of),
            warning = ProvidersTexts.REMOVE_WARNING,
            confirm = ProvidersTexts.CONFIRM_REMOVE,
            busy = ProvidersTexts.REMOVING,
            failed = ProvidersTexts.REMOVE_FAILED,
            cancel = ProvidersTexts.CANCEL,
        ),
    busy = removal.busy,
    failed = removal.failed,
    reduced = reduced,
    onConfirm = onConfirm,
    onCancel = onCancel,
)

/** A confirmação de remover algo: folha no celular, caixa no meio da tela larga. O foco começa em "Cancelar". */
@Composable
internal fun ConfirmRemoveDialog(
    texts: ConfirmRemoveTexts,
    busy: Boolean,
    failed: Boolean,
    reduced: Boolean,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) {
    Dialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        // O véu é o da folha: sem o escurecimento da janela do diálogo por cima.
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        val scheme = MaterialTheme.colorScheme
        val wide = LocalConfiguration.current.screenWidthDp >= WIDE_SCREEN_DP
        val cancel = remember { FocusRequester() }
        val entrance = remember { Animatable(if (reduced) 1f else 0f) }
        LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut)) }
        LaunchedEffect(Unit) { cancel.requestFocus() }
        val title = texts.title
        val shape = if (wide) RoundedCornerShape(Corner) else RoundedCornerShape(topStart = Corner, topEnd = Corner)

        Box(Modifier.fillMaxSize(), contentAlignment = if (wide) Alignment.Center else Alignment.BottomCenter) {
            Box(
                Modifier
                    .fillMaxSize()
                    .drawBehind { drawRect(scheme.scrim.copy(alpha = VEIL_ALPHA * entrance.value)) }
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onCancel)
                    .clearAndSetSemantics {},
            )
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
                Text(
                    texts.warning,
                    Modifier.padding(bottom = 8.dp),
                    color = scheme.onSurfaceVariant,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                )
                if (failed) {
                    Text(
                        texts.failed,
                        Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                        color = scheme.error,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                    )
                }
                ProvidersButton(
                    if (busy) texts.busy else texts.confirm,
                    ButtonTone.Destructive,
                    onClick = onConfirm,
                    modifier = Modifier.fillMaxWidth(),
                )
                ProvidersButton(
                    texts.cancel,
                    ButtonTone.Ghost,
                    onClick = onCancel,
                    modifier = Modifier.fillMaxWidth().focusRequester(cancel),
                )
            }
        }
    }
}
