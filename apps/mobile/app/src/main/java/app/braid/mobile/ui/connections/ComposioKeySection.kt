package app.braid.mobile.ui.connections

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.domain.connections.ComposioKeyTexts
import app.braid.mobile.domain.providers.COMPOSIO_SERVICE
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.domain.providers.serviceList
import app.braid.mobile.domain.providers.wayStatus
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.providers.KeyFormFields
import app.braid.mobile.ui.providers.RemoveKeyDialog
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.vault.KeyPlate

/** O que a tela Conexões faz quando a chave do Composio passa a valer, muda ou sai. */
data class ComposioKeyActions(
    val onReady: () -> Unit,
    val onChanged: () -> Unit,
    val onRemoved: () -> Unit,
)

/**
 * A chave do Composio em uso, na própria tela Conexões: o final dela, "Trocar" e "Remover" (ADR 0094). Trocada, [onChanged] relê as
 * contas e o catálogo; removida, [onRemoved] volta a pedir uma chave.
 */
@Composable
internal fun ComposioKeySection(
    onChanged: () -> Unit,
    onRemoved: () -> Unit,
    viewModel: ComposioKeyViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    // Só o que muda com a seção à vista: o que mudou antes dela já está na lista de contas.
    val changesBefore = remember { state.changes }
    val removalsBefore = remember { state.removals }
    LaunchedEffect(state.changes) { if (state.changes != changesBefore) onChanged() }
    LaunchedEffect(state.removals) { if (state.removals != removalsBefore) onRemoved() }

    Section(ComposioKeyTexts.TITLE) {
        val provider = state.provider
        val service = provider?.let { serviceList(listOf(it), emptyList()).firstOrNull() }
        when {
            provider != null && service != null -> SavedKey(state, service, provider, viewModel)
            state.failed -> {
                Message(ComposioKeyTexts.LOAD_FAILED, alert = true)
                EditorialActionButton(label = ComposioKeyTexts.RETRY, enabled = true, onClick = viewModel::load)
            }
            else -> Message(ProvidersTexts.LOADING)
        }
    }
    state.removal?.let {
        RemoveKeyDialog(it, rememberPickerReducedMotion(), onConfirm = viewModel::remove, onCancel = viewModel::cancelRemove)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SavedKey(
    state: ComposioKeyUiState,
    service: Service,
    provider: Provider,
    viewModel: ComposioKeyViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    val status = wayStatus(KeyWay.Key, provider, tool = true)
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            KeyPlate(COMPOSIO_SERVICE)
            Column(Modifier.weight(1f)) {
                Text(service.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                Text(
                    status.text,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = if (status.alert) scheme.error else scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                )
            }
        }
        FlowRow(Modifier.padding(start = LogoListSize + 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            EditorialActionButton(
                label = if (state.swapping) ComposioKeyTexts.CLOSE_SWAP else ComposioKeyTexts.SWAP,
                enabled = true,
                onClick = viewModel::toggleSwap,
            )
            EditorialActionButton(
                label = ProvidersTexts.REMOVE,
                enabled = true,
                tone = ActionTone.Danger,
                description = ProvidersTexts.removeLabel(service.of),
                onClick = viewModel::askRemove,
            )
        }
        if (state.swapping) {
            KeyFormFields(
                service = service,
                way = KeyWay.Key,
                entry = provider,
                form = state.form,
                sent = state.sent,
                canSave = state.canSave,
                onType = viewModel::type,
                onSave = viewModel::save,
            )
        }
    }
}
