package app.braid.mobile.ui.connections

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.connections.CustomProvider
import app.braid.mobile.domain.connections.CustomProviderTexts
import app.braid.mobile.domain.connections.asProvider
import app.braid.mobile.domain.connections.asService
import app.braid.mobile.domain.connections.customProviderStatus
import app.braid.mobile.domain.connections.customProviderSummary
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.providers.ConfirmRemoveDialog
import app.braid.mobile.ui.providers.ConfirmRemoveTexts
import app.braid.mobile.ui.providers.KeyFormFields
import app.braid.mobile.ui.taskdetail.Section

/**
 * "Outros provedores" de Conexões (ADR 0098): os serviços de modelos que a pessoa liga com o próprio endereço e a própria chave. Fica
 * na tela com ou sem a chave do Composio.
 */
@Composable
internal fun CustomProvidersSection(viewModel: CustomProvidersViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    val providers = state.providers
    Section(CustomProviderTexts.TITLE, count = providers?.size?.takeIf { it > 0 }?.toString()) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Line(CustomProviderTexts.INTRO)
            if (!state.canSave) EditorialNotice(ConnectionsNotice(ProvidersTexts.NOT_READY, ok = false))
            state.notice?.let { EditorialNotice(it) }
            when {
                providers == null && state.failed -> {
                    Line(CustomProviderTexts.LOAD_FAILED, alert = true)
                    EditorialActionButton(label = CustomProviderTexts.RETRY, enabled = true, onClick = viewModel::load)
                }
                providers == null -> Line(CustomProviderTexts.LOADING)
                else -> {
                    if (providers.isNotEmpty()) {
                        Column {
                            HorizontalDivider(color = hairlineColor())
                            providers.forEach { provider ->
                                ProviderItem(provider, state, viewModel)
                                HorizontalDivider(color = hairlineColor())
                            }
                        }
                    } else if (state.adding == null) {
                        Line(CustomProviderTexts.EMPTY)
                    }
                    state.adding?.let { CustomProviderFormFields(it, state.canSave, viewModel, onCancel = viewModel::cancelAdding) }
                    if (state.canAdd) {
                        EditorialActionButton(
                            label = CustomProviderTexts.ADD,
                            enabled = true,
                            tone = ActionTone.BrandOutline,
                            icon = BraidIcons.plus,
                            onClick = viewModel::startAdding,
                        )
                    }
                }
            }
        }
    }
    state.removal?.let { removal ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = CustomProviderTexts.removeQuestion(removal.provider.name),
                    warning = CustomProviderTexts.REMOVE_WARNING,
                    confirm = CustomProviderTexts.CONFIRM_REMOVE,
                    busy = CustomProviderTexts.REMOVING,
                    failed = CustomProviderTexts.REMOVE_FAILED,
                    cancel = CustomProviderTexts.CANCEL,
                ),
            busy = removal.busy,
            failed = removal.failed,
            reduced = rememberPickerReducedMotion(),
            onConfirm = viewModel::remove,
            onCancel = viewModel::cancelRemove,
        )
    }
}

@Composable
private fun Line(
    text: String,
    alert: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    Text(
        text,
        Modifier.semantics { if (alert) liveRegion = LiveRegionMode.Assertive },
        color = if (alert) scheme.error else scheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** Um provedor: a inicial, o nome, o endereço, a situação da chave e, aberto, o campo da chave, os dados dele e "Remover". */
@Composable
private fun ProviderItem(
    provider: CustomProvider,
    state: CustomProvidersUiState,
    viewModel: CustomProvidersViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    val status = customProviderStatus(provider)
    val form = state.editing?.takeIf { it.id == provider.id }
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(LogoListSize)
                    .background(scheme.surfaceVariant, EditorialCorner)
                    .border(1.dp, hairlineColor(), EditorialCorner)
                    .clearAndSetSemantics {},
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    provider.name.take(1).uppercase(),
                    color = scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(provider.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                Text(customProviderSummary(provider), color = scheme.onSurfaceVariant, fontSize = 12.5.sp, lineHeight = 18.sp)
                Text(
                    status.text,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = if (status.alert) scheme.error else scheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                )
            }
            EditorialActionButton(
                label = if (form == null) CustomProviderTexts.EDIT else CustomProviderTexts.CLOSE,
                enabled = true,
                description =
                    if (form ==
                        null
                    ) {
                        CustomProviderTexts.editLabel(provider.name)
                    } else {
                        CustomProviderTexts.closeLabel(provider.name)
                    },
                onClick = { viewModel.toggle(provider) },
            )
        }
        if (form != null) {
            KeyFormFields(
                service = provider.asService(),
                way = KeyWay.Key,
                entry = provider.asProvider(),
                form = state.keyForm,
                sent = state.sent == provider.id,
                canSave = state.canSave,
                onType = viewModel::typeKey,
                onSave = viewModel::saveKey,
            )
            CustomProviderFormFields(form, state.canSave, viewModel, onCancel = null)
            EditorialActionButton(
                label = CustomProviderTexts.REMOVE,
                enabled = true,
                tone = ActionTone.Danger,
                onClick = viewModel::askRemove,
            )
        }
    }
}
