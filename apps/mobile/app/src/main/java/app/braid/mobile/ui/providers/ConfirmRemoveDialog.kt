package app.braid.mobile.ui.providers

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.providers.ProvidersTexts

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

/** A confirmação de remover algo. O foco começa em "Cancelar". */
@Composable
internal fun ConfirmRemoveDialog(
    texts: ConfirmRemoveTexts,
    busy: Boolean,
    failed: Boolean,
    reduced: Boolean,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) {
    SheetDialog(texts.title, reduced, onDismiss = onCancel) {
        val scheme = MaterialTheme.colorScheme
        val cancel = remember { FocusRequester() }
        LaunchedEffect(Unit) { cancel.requestFocus() }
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
