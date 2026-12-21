package app.braid.mobile.ui.vault

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.vault.VaultEntry
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultStatusTone
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.domain.vault.vaultServiceLabel
import app.braid.mobile.domain.vault.vaultStatusLabel
import app.braid.mobile.domain.vault.vaultStatusTone
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.ConnectionsNotice
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.connections.EditorialNotice
import app.braid.mobile.ui.secret.SecretKeyField
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section

/** O que a tela pede ao ViewModel. */
data class VaultActions(
    val onType: (String, String) -> Unit,
    val onSave: (String) -> Unit,
    val onAskDelete: (String) -> Unit,
    val onCancelDelete: () -> Unit,
    val onDelete: (String) -> Unit,
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
    val onSignIn: () -> Unit,
)

/** "Vault" (Configurações > Vault): a pessoa guarda as próprias chaves de IA e de serviços, como no web. */
@Composable
fun VaultScreen(
    onBack: () -> Unit,
    viewModel: VaultViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    // A conferência só é acompanhada com a tela à vista.
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    // Sair da tela apaga o que foi digitado sem enviar; girar o aparelho não.
    val activity = LocalActivity.current
    DisposableEffect(viewModel, activity) {
        onDispose {
            if (activity?.isChangingConfigurations != true) viewModel.forgetDrafts()
        }
    }
    VaultContent(
        state = state,
        onBack = onBack,
        actions =
            VaultActions(
                onType = viewModel::type,
                onSave = viewModel::save,
                onAskDelete = viewModel::askDelete,
                onCancelDelete = viewModel::cancelDelete,
                onDelete = viewModel::delete,
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
                onSignIn = viewModel::signInAgain,
            ),
    )
}

@Composable
fun VaultContent(
    state: VaultUiState,
    onBack: () -> Unit,
    actions: VaultActions,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding()
            .semantics { contentDescription = VaultTexts.TITLE },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase == VaultPhase.Ready || state.phase == VaultPhase.Failed,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Heading()
                Announcement(state.announcement)
                when (state.phase) {
                    VaultPhase.Loading -> Message(VaultTexts.LOADING)
                    VaultPhase.Expired -> {
                        Message(VaultTexts.SESSION_EXPIRED, alert = true)
                        EditorialActionButton(label = VaultTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onSignIn)
                    }
                    VaultPhase.Failed -> {
                        Message(VaultTexts.LIST_FAILURE, alert = true)
                        EditorialActionButton(label = VaultTexts.RETRY, enabled = true, onClick = actions.onRetry)
                    }
                    VaultPhase.Ready -> Services(state, actions)
                }
            }
        }
    }
}

@Composable
private fun Heading() {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = VaultTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = VaultTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(VaultTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** Só para o leitor de tela: o que mudou (salva, conferida, recusada, apagada). */
@Composable
private fun Announcement(text: String) {
    Box(
        Modifier.size(1.dp).semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = text
        },
    )
}

@Composable
private fun Services(
    state: VaultUiState,
    actions: VaultActions,
) {
    state.listError?.let { NoticeLine(it) }
    if (!state.ready) EditorialNotice(ConnectionsNotice(VaultTexts.NOT_READY, ok = true))
    Section(VaultTexts.SERVICES_TITLE, count = state.entries.size.toString()) {
        Column {
            if (!state.hasAnyStored) Fact(VaultTexts.EMPTY, Modifier.padding(vertical = 8.dp))
            HorizontalDivider(color = hairlineColor())
            state.entries.forEach { entry ->
                key(entry.name) {
                    ServiceRow(entry, state, actions)
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ServiceRow(
    entry: VaultEntry,
    state: VaultUiState,
    actions: VaultActions,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val name = entry.name
    val service = vaultServiceLabel(name)
    val idle = state.busy == null
    val current = entry.current
    Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(service, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                current?.let { key ->
                    Text(
                        text = key.lastFour?.let(VaultTexts::lastFour) ?: VaultTexts.LAST_FOUR_HIDDEN,
                        color = tokens.faint,
                        fontFamily = BraidMonoFont,
                        fontSize = 12.sp,
                        lineHeight = 20.sp,
                    )
                }
            }
            current?.let { CurrentFacts(it) }
            entry.candidate?.let { CandidateFacts(it, hasCurrent = current != null) }
            if (!entry.hasKey && state.hasAnyStored) Fact(VaultTexts.NO_KEY_SAVED)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Fact(VaultTexts.keyField(service))
            SecretKeyField(
                value = state.draft(name),
                onValueChange = { actions.onType(name, it) },
                description = VaultTexts.keyField(service),
                onDone = { actions.onSave(name) },
                placeholder = VaultTexts.KEY_PLACEHOLDER.takeIf { state.ready },
                enabled = state.ready && idle,
            )
        }
        state.formErrors[name]?.let { NoticeLine(it) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            EditorialActionButton(
                label =
                    when {
                        state.busy == VaultBusy(VaultAction.Save, name) -> VaultTexts.SAVING
                        current != null -> VaultTexts.REPLACE
                        else -> VaultTexts.SAVE
                    },
                description = VaultTexts.saveLabel(service, current != null),
                enabled = state.ready && idle,
                tone = ActionTone.PrimarySolid,
                onClick = { actions.onSave(name) },
            )
            if (entry.hasKey && state.confirming != name) {
                EditorialActionButton(
                    label = VaultTexts.DELETE,
                    description = VaultTexts.deleteLabel(service),
                    enabled = idle,
                    tone = ActionTone.Danger,
                    onClick = { actions.onAskDelete(name) },
                )
            }
        }
        if (state.confirming == name) DeleteConfirmation(name, service, state, actions)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DeleteConfirmation(
    name: String,
    service: String,
    state: VaultUiState,
    actions: VaultActions,
) {
    val idle = state.busy == null
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            VaultTexts.deleteConfirmation(service),
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 13.5.sp,
            lineHeight = 19.sp,
        )
        state.deleteError?.let { NoticeLine(it) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            EditorialActionButton(
                label =
                    if (state.busy == VaultBusy(VaultAction.Delete, name)) VaultTexts.DELETING else VaultTexts.DELETE_NOW,
                enabled = idle,
                tone = ActionTone.Danger,
                confirming = true,
                onClick = { actions.onDelete(name) },
            )
            EditorialActionButton(label = VaultTexts.CANCEL, enabled = idle, onClick = actions.onCancelDelete)
        }
    }
}

@Composable
private fun CurrentFacts(key: VaultKey) {
    StatusFact(VaultTexts.currentLine(vaultStatusLabel(key)), key)
    if (key.status == VaultKeyStatus.Rejected) Fact(VaultTexts.CURRENT_REJECTED)
    if (key.status == VaultKeyStatus.Checking && key.checkFailed) Fact(VaultTexts.CHECK_FAILED)
}

@Composable
private fun CandidateFacts(
    key: VaultKey,
    hasCurrent: Boolean,
) {
    StatusFact(VaultTexts.candidateLine(key.lastFour?.let(VaultTexts::lastFour), vaultStatusLabel(key)), key)
    when {
        key.status == VaultKeyStatus.Rejected ->
            Fact(if (hasCurrent) VaultTexts.CANDIDATE_REJECTED_KEEPING_PREVIOUS else VaultTexts.CANDIDATE_REJECTED)
        key.status == VaultKeyStatus.Checking && key.checkFailed ->
            Fact(if (hasCurrent) VaultTexts.CHECK_FAILED_KEEPING_PREVIOUS else VaultTexts.CHECK_FAILED)
        key.status == VaultKeyStatus.Checking && hasCurrent -> Fact(VaultTexts.SWAP_KEEPING_PREVIOUS)
    }
}

/** A linha da situação, na cor dela. */
@Composable
private fun StatusFact(
    text: String,
    key: VaultKey,
) {
    val color =
        when (vaultStatusTone(key.status, key.checkFailed)) {
            VaultStatusTone.Valid -> braidTokens().brandAccent
            VaultStatusTone.Rejected, VaultStatusTone.Failed -> MaterialTheme.colorScheme.error
            VaultStatusTone.Checking -> MaterialTheme.colorScheme.onSurfaceVariant
        }
    Text(text, color = color, fontSize = 13.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun Fact(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, modifier = modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
}
