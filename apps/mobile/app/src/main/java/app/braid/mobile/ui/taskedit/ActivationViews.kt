package app.braid.mobile.ui.taskedit

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val ACTIVATING_ALPHA = 0.6f

/** "Ativar", cheio; com o pedido em voo, "Ativando…" e desligado. [description] diz de qual tarefa, numa lista. */
@Composable
internal fun ActivateButton(
    activating: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    description: String? = null,
    minHeight: Dp = 44.dp,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier
            .defaultMinSize(minHeight = minHeight)
            .alpha(if (activating) ACTIVATING_ALPHA else 1f)
            .clip(shape)
            .background(scheme.primary)
            .clickable(enabled = !activating, role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) { description?.let { contentDescription = it } }
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (activating) "Ativando…" else "Ativar",
            modifier = if (description == null) Modifier else Modifier.clearAndSetSemantics {},
            color = scheme.onPrimary,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/** Por que a ativação não passou. */
@Composable
internal fun ActivationFailure(text: String) {
    Text(
        text,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 12.sp,
        lineHeight = 18.sp,
    )
}
