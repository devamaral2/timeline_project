package app.braid.mobile.ui.vault

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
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
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.chat.GENERIC_MARK
import app.braid.mobile.domain.chat.providerMarkId
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.keyOwner
import app.braid.mobile.domain.vault.SavedKey
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultStatusTone
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.domain.vault.vaultKeyPlace
import app.braid.mobile.domain.vault.vaultStatusLabel
import app.braid.mobile.domain.vault.vaultStatusTone
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.connections.LogoListSize
import app.braid.mobile.ui.picker.BrandMark
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.providers.RemoveKeyDialog
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section

/** O que a tela pede ao ViewModel e à navegação. */
data class VaultActions(
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
    val onOpenProviders: () -> Unit,
    val onOpenConnections: () -> Unit,
    val onAskRemove: (String) -> Unit,
)

/** "Vault" (Configurações > Vault): as chaves salvas, com "Remover" em cada uma, como no web. Salvar e trocar é em Provedores; a do Composio e as dos outros provedores, em Conexões. */
@Composable
fun VaultScreen(
    onBack: () -> Unit,
    onOpenProviders: () -> Unit,
    onOpenConnections: () -> Unit,
    viewModel: VaultViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    // A conferência só é acompanhada com a tela à vista; voltar de Provedores relê a lista.
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    VaultContent(
        state = state,
        onBack = onBack,
        actions =
            VaultActions(
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
                onOpenProviders = onOpenProviders,
                onOpenConnections = onOpenConnections,
                onAskRemove = viewModel::askRemove,
            ),
    )
    state.removal?.let {
        RemoveKeyDialog(it, rememberPickerReducedMotion(), onConfirm = viewModel::remove, onCancel = viewModel::cancelRemove)
    }
}

@OptIn(ExperimentalLayoutApi::class)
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
                        EditorialActionButton(label = VaultTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onRetry)
                    }
                    VaultPhase.Failed -> {
                        Message(VaultTexts.LIST_FAILURE, alert = true)
                        EditorialActionButton(label = VaultTexts.RETRY, enabled = true, onClick = actions.onRetry)
                    }
                    VaultPhase.Ready -> {
                        Keys(state, actions.onAskRemove)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            EditorialActionButton(label = VaultTexts.OPEN_PROVIDERS, enabled = true, onClick = actions.onOpenProviders)
                            EditorialActionButton(label = VaultTexts.OPEN_CONNECTIONS, enabled = true, onClick = actions.onOpenConnections)
                        }
                    }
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
private fun Keys(
    state: VaultUiState,
    onAskRemove: (String) -> Unit,
) {
    state.listError?.let { NoticeLine(it) }
    Section(VaultTexts.KEYS_TITLE, count = state.keys.size.toString()) {
        Column {
            if (state.keys.isEmpty()) Fact(VaultTexts.EMPTY, Modifier.padding(vertical = 8.dp))
            HorizontalDivider(color = hairlineColor())
            state.keys.forEach { saved ->
                key(saved.name) {
                    SavedKeyRow(saved, onRemove = { onAskRemove(saved.name) })
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SavedKeyRow(
    saved: SavedKey,
    onRemove: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val current = saved.current
    val place = vaultKeyPlace(saved.name)
    Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        KeyPlate(saved.name)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(saved.label, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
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
            current?.let { CurrentFacts(it, place) }
            saved.candidate?.let { CandidateFacts(it, hasCurrent = current != null, place) }
        }
        EditorialActionButton(
            label = ProvidersTexts.REMOVE,
            enabled = true,
            tone = ActionTone.Danger,
            description = ProvidersTexts.removeLabel(keyOwner(saved.name, saved.label)),
            onClick = onRemove,
        )
    }
}

/** O logo do serviço num quadro; sem logo conhecido, uma chave. */
@Composable
internal fun KeyPlate(service: String) {
    val shape = RoundedCornerShape(4.dp)
    Box(Modifier.size(LogoListSize).border(1.dp, hairlineColor(), shape), contentAlignment = Alignment.Center) {
        val mark = providerMarkId(service, BRAND_ART.keys)
        if (mark == GENERIC_MARK) {
            SvgIcon(SettingsIcons.key, size = 20.dp, color = MaterialTheme.colorScheme.onBackground)
        } else {
            BrandMark(mark, 20.dp)
        }
    }
}

@Composable
private fun CurrentFacts(
    key: VaultKey,
    place: String,
) {
    StatusFact(VaultTexts.currentLine(vaultStatusLabel(key)), key)
    if (key.status == VaultKeyStatus.Rejected) Fact(VaultTexts.currentRejected(place))
    if (key.status == VaultKeyStatus.Checking && key.checkFailed) Fact(VaultTexts.checkFailed(place))
}

@Composable
private fun CandidateFacts(
    key: VaultKey,
    hasCurrent: Boolean,
    place: String,
) {
    StatusFact(VaultTexts.candidateLine(key.lastFour?.let(VaultTexts::lastFour), vaultStatusLabel(key)), key)
    when {
        key.status == VaultKeyStatus.Rejected ->
            Fact(if (hasCurrent) VaultTexts.CANDIDATE_REJECTED_KEEPING_PREVIOUS else VaultTexts.candidateRejected(place))
        key.status == VaultKeyStatus.Checking && key.checkFailed ->
            Fact(if (hasCurrent) VaultTexts.checkFailedKeepingPrevious(place) else VaultTexts.checkFailed(place))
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
