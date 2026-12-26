package app.braid.mobile.ui.connections

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.domain.connections.ComposioKeyTexts
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.serviceList
import app.braid.mobile.ui.documents.openOutside
import app.braid.mobile.ui.providers.KeyFormFields
import app.braid.mobile.ui.taskdetail.Message

/** No lugar da tela, sem chave do Composio em uso: o campo para colá-la e onde pegá-la. Aceita, [onReady] lê as contas e o catálogo. */
@Composable
internal fun ComposioKeySetup(
    onReady: () -> Unit,
    viewModel: ComposioKeyViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    LaunchedEffect(state.accepted) { if (state.accepted) onReady() }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Message(ComposioKeyTexts.MISSING)
        state.refusal?.let { Message(it, alert = true) }
        if (!state.canSave) Message(ProvidersTexts.NOT_READY, alert = true)
        val provider = state.provider
        val service = provider?.let { serviceList(listOf(it), emptyList()).firstOrNull() }
        if (provider != null && service != null) {
            KeyFormFields(
                service = service,
                way = KeyWay.Key,
                entry = provider,
                form = state.form,
                sent = true,
                canSave = state.canSave,
                onType = viewModel::type,
                onSave = viewModel::save,
            )
        } else if (state.failed) {
            Message(ComposioKeyTexts.LOAD_FAILED, alert = true)
            EditorialActionButton(label = ComposioKeyTexts.RETRY, enabled = true, onClick = viewModel::load)
        }
        EditorialActionButton(
            label = ComposioKeyTexts.GET_KEY,
            enabled = true,
            tone = ActionTone.BrandOutline,
            onClick = { openOutside(context, ComposioKeyTexts.URL) },
        )
    }
}
