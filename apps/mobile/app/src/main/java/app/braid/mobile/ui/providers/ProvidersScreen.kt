package app.braid.mobile.ui.providers

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.providers.Provider
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.StatusTone
import app.braid.mobile.domain.providers.UsableModel
import app.braid.mobile.domain.providers.defaultModelBadge
import app.braid.mobile.domain.providers.defaultModelStatusTone
import app.braid.mobile.domain.providers.defaultStatusText
import app.braid.mobile.domain.providers.providerKeyStatusLabel
import app.braid.mobile.domain.providers.providerKeyStatusTone
import app.braid.mobile.domain.providers.routerModelBadge
import app.braid.mobile.domain.providers.routerModelStatusTone
import app.braid.mobile.domain.providers.routerStatusText
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.FreeUsageState
import app.braid.mobile.domain.request.FreeUsageTexts
import app.braid.mobile.domain.request.FreeUsageTone
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.freeUsageView
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.domain.vault.VaultStatusTone
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.connections.UnderlineSearchField
import app.braid.mobile.ui.secret.SecretKeyField
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import kotlinx.coroutines.launch

/** O que a tela pede ao ViewModel. */
data class ProvidersActions(
    val onSearch: (String) -> Unit,
    val onType: (String, String) -> Unit,
    val onSave: (String) -> Unit,
    val onAskDelete: (String) -> Unit,
    val onCancelDelete: () -> Unit,
    val onDelete: (String) -> Unit,
    val onPickDefault: (String) -> Unit,
    val onPickEffort: (ModelEffort) -> Unit,
    val onSaveDefault: () -> Unit,
    val onPickRouter: (String) -> Unit,
    val onSaveRouter: () -> Unit,
    val onUseAppRouter: () -> Unit,
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
)

/** "Provedores" (Configurações > Provedores): a pessoa liga os provedores com a própria chave e escolhe o modelo padrão e o do roteador, como no web. */
@Composable
fun ProvidersScreen(
    onBack: () -> Unit,
    onOpenAgents: () -> Unit,
    viewModel: ProvidersViewModel = hiltViewModel(),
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
    ProvidersContent(
        state = state,
        onBack = onBack,
        onOpenAgents = onOpenAgents,
        actions =
            ProvidersActions(
                onSearch = viewModel::search,
                onType = viewModel::type,
                onSave = viewModel::save,
                onAskDelete = viewModel::askDelete,
                onCancelDelete = viewModel::cancelDelete,
                onDelete = viewModel::delete,
                onPickDefault = viewModel::pickDefault,
                onPickEffort = viewModel::pickEffort,
                onSaveDefault = viewModel::saveDefault,
                onPickRouter = viewModel::pickRouter,
                onSaveRouter = viewModel::saveRouter,
                onUseAppRouter = viewModel::useAppRouterModel,
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
            ),
    )
}

@Composable
fun ProvidersContent(
    state: ProvidersUiState,
    onBack: () -> Unit,
    onOpenAgents: () -> Unit,
    actions: ProvidersActions,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding()
            .semantics { contentDescription = ProvidersTexts.TITLE },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase == ProvidersPhase.Ready || state.phase == ProvidersPhase.Failed,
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
                EditorialActionButton(label = AgentTexts.TITLE, enabled = true, onClick = onOpenAgents)
                Announcement(state.announcement)
                when (state.phase) {
                    ProvidersPhase.Loading -> Message(ProvidersTexts.LOADING)
                    ProvidersPhase.Expired -> {
                        Message(ProvidersTexts.SESSION_EXPIRED, alert = true)
                        EditorialActionButton(label = ProvidersTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onRetry)
                    }
                    ProvidersPhase.Failed -> {
                        Message(ProvidersTexts.LIST_FAILURE, alert = true)
                        EditorialActionButton(label = ProvidersTexts.RETRY, enabled = true, onClick = actions.onRetry)
                    }
                    ProvidersPhase.Ready -> Body(state, actions)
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
            text = ProvidersTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = ProvidersTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(ProvidersTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** Só para o leitor de tela: o que mudou (salva, conferida, recusada, apagada, modelos salvos). */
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
private fun Body(
    state: ProvidersUiState,
    actions: ProvidersActions,
) {
    val catalog = state.catalog
    val defaultModel = state.defaultModel
    val routerModel = state.routerModel
    if (catalog == null || defaultModel == null || routerModel == null) return
    state.listError?.let { NoticeLine(it) }
    if (!catalog.ready) StatusBox(StatusTone.Warning, badge = null, text = ProvidersTexts.NOT_READY)
    // "Ligar um provedor", com o total grátis esgotado, leva à lista dos provedores (o foco da lista, no web).
    val list = remember { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    state.freeUsage?.let { FreeUsageSection(it, onConnect = { scope.launch { list.bringIntoView() } }) }
    DefaultSection(state, actions)
    RouterSection(state, actions)
    Box(Modifier.bringIntoViewRequester(list)) { ProvidersSection(state, actions) }
}

/** "Uso grátis": quanto do total de pedidos grátis a pessoa já usou, o que resta e, esgotado, o caminho para ligar um provedor. */
@Composable
private fun FreeUsageSection(
    usage: FreeUsage,
    onConnect: () -> Unit,
) {
    val view = freeUsageView(usage) ?: return
    Section(FreeUsageTexts.TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusBox(
                    tone = if (view.tone == FreeUsageTone.Warning) StatusTone.Warning else StatusTone.Ok,
                    badge = view.badge,
                    text = view.text,
                )
                val used = view.used
                val limit = view.limit
                if (used != null && limit != null) FreeUsageMeter(used, limit)
            }
            view.hint?.let { Fact(it) }
            Fact(FreeUsageTexts.INTRO)
            if (view.state == FreeUsageState.Spent) {
                EditorialActionButton(label = FreeUsageTexts.CONNECT, enabled = true, tone = ActionTone.PrimarySolid, onClick = onConnect)
            }
        }
    }
}

/** A barra de pedidos grátis usados (o `role="progressbar"` do web): preenche `used` de `limit`. */
@Composable
private fun FreeUsageMeter(
    used: Int,
    limit: Int,
) {
    val tokens = braidTokens()
    val shown = used.coerceIn(0, limit)
    Box(
        Modifier
            .fillMaxWidth()
            .height(4.dp)
            .background(hairlineColor())
            .semantics {
                contentDescription = FREE_USAGE_METER_LABEL
                progressBarRangeInfo = ProgressBarRangeInfo(shown.toFloat(), 0f..limit.toFloat())
            },
    ) {
        Box(Modifier.fillMaxWidth(shown.toFloat() / limit).fillMaxHeight().background(tokens.brandAccent))
    }
}

private const val FREE_USAGE_METER_LABEL = "Pedidos grátis usados"

@Composable
private fun DefaultSection(
    state: ProvidersUiState,
    actions: ProvidersActions,
) {
    val model = checkNotNull(state.defaultModel)
    val options = state.defaultOptions
    val picked = state.pickedDefault
    val effort = state.defaultEffort
    val idle = !state.working
    Section(ProvidersTexts.DEFAULT_TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            StatusBox(
                tone = defaultModelStatusTone(model.status),
                badge = defaultModelBadge(model.status),
                text = defaultStatusText(model, state.providers),
            )
            Fact(ProvidersTexts.DEFAULT_INTRO)
            if (options.isEmpty()) {
                Fact(ProvidersTexts.DEFAULT_NO_MODELS)
            } else {
                ModelSelect(
                    label = ProvidersTexts.DEFAULT_SELECT_LABEL,
                    placeholder = ProvidersTexts.DEFAULT_SELECT_PLACEHOLDER,
                    options = options,
                    selected = picked,
                    enabled = idle,
                    onPick = actions.onPickDefault,
                )
                if (picked != null && picked.efforts.isNotEmpty() && effort != null) {
                    EffortSelect(picked.efforts, effort, enabled = idle, onPick = actions.onPickEffort)
                }
                state.defaultFormError?.let { NoticeLine(it) }
                EditorialActionButton(
                    label = if (state.choiceBusy == ChoiceBusy.Default) ProvidersTexts.SAVING_DEFAULT else ProvidersTexts.DEFAULT_SAVE,
                    enabled = idle,
                    tone = ActionTone.PrimarySolid,
                    onClick = actions.onSaveDefault,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RouterSection(
    state: ProvidersUiState,
    actions: ProvidersActions,
) {
    val model = checkNotNull(state.routerModel)
    val options = state.routerOptions
    val idle = !state.working
    Section(ProvidersTexts.ROUTER_TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            StatusBox(
                tone = routerModelStatusTone(model.status),
                badge = routerModelBadge(model.status),
                text = routerStatusText(model, state.providers),
            )
            Fact(ProvidersTexts.ROUTER_INTRO)
            if (options.isEmpty()) {
                Fact(ProvidersTexts.ROUTER_NO_MODELS)
            } else {
                ModelSelect(
                    label = ProvidersTexts.ROUTER_SELECT_LABEL,
                    placeholder = ProvidersTexts.ROUTER_SELECT_PLACEHOLDER,
                    options = options,
                    selected = state.pickedRouter,
                    enabled = idle,
                    onPick = actions.onPickRouter,
                )
                state.routerFormError?.let { NoticeLine(it) }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (options.isNotEmpty()) {
                    EditorialActionButton(
                        label = if (state.choiceBusy == ChoiceBusy.Router) ProvidersTexts.SAVING_ROUTER else ProvidersTexts.ROUTER_SAVE,
                        enabled = idle,
                        tone = ActionTone.PrimarySolid,
                        onClick = actions.onSaveRouter,
                    )
                }
                if (model.choice != null) {
                    EditorialActionButton(label = ProvidersTexts.ROUTER_USE_APP, enabled = idle, onClick = actions.onUseAppRouter)
                }
            }
            // Sem modelo para escolher, o erro de "voltar ao modelo do app" ainda precisa de um lugar.
            if (options.isEmpty()) state.routerFormError?.let { NoticeLine(it) }
        }
    }
}

@Composable
private fun ProvidersSection(
    state: ProvidersUiState,
    actions: ProvidersActions,
) {
    val catalog = checkNotNull(state.catalog)
    Section(ProvidersTexts.PROVIDERS_TITLE, count = catalog.providers.size.toString()) {
        Column {
            if (catalog.providers.isEmpty()) {
                Fact(if (catalog.published) ProvidersTexts.EMPTY else ProvidersTexts.EMPTY_CATALOG, Modifier.padding(vertical = 8.dp))
            } else {
                UnderlineSearchField(
                    query = state.query,
                    placeholder = ProvidersTexts.SEARCH_PLACEHOLDER,
                    contentDescriptionText = ProvidersTexts.SEARCH_LABEL,
                    onQuery = actions.onSearch,
                )
                val shown = state.filteredProviders
                if (shown.isEmpty()) Fact(ProvidersTexts.noResults(state.query.trim()), Modifier.padding(vertical = 8.dp))
                HorizontalDivider(color = hairlineColor())
                shown.forEach { provider ->
                    key(provider.id) {
                        ProviderRow(provider, state, actions)
                        HorizontalDivider(color = hairlineColor())
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProviderRow(
    provider: Provider,
    state: ProvidersUiState,
    actions: ProvidersActions,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val id = provider.id
    val name = provider.name
    val ready = state.catalog?.ready == true
    val idle = state.busy == null
    val current = provider.current
    Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                current?.let { key ->
                    Text(
                        text = key.lastFour?.let(ProvidersTexts::lastFour) ?: ProvidersTexts.LAST_FOUR_HIDDEN,
                        color = tokens.faint,
                        fontFamily = BraidMonoFont,
                        fontSize = 12.sp,
                        lineHeight = 20.sp,
                    )
                }
            }
            current?.let { CurrentFacts(it) }
            provider.candidate?.let { CandidateFacts(it, hasCurrent = current != null) }
            if (!provider.hasKey) Fact(ProvidersTexts.NO_KEY_SAVED)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Fact(ProvidersTexts.keyField(name))
            SecretKeyField(
                value = state.draft(id),
                onValueChange = { actions.onType(id, it) },
                description = ProvidersTexts.keyField(name),
                onDone = { actions.onSave(id) },
                placeholder = ProvidersTexts.KEY_PLACEHOLDER.takeIf { ready },
                enabled = ready && idle,
            )
        }
        state.formErrors[id]?.let { NoticeLine(it) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            EditorialActionButton(
                label =
                    when {
                        state.busy == ProviderBusy(ProviderAction.Save, id) -> ProvidersTexts.SAVING
                        current != null -> ProvidersTexts.REPLACE
                        else -> ProvidersTexts.SAVE
                    },
                description = ProvidersTexts.saveLabel(name, current != null),
                enabled = ready && idle,
                tone = ActionTone.PrimarySolid,
                onClick = { actions.onSave(id) },
            )
            if (provider.hasKey && state.confirming != id) {
                EditorialActionButton(
                    label = ProvidersTexts.DELETE,
                    description = ProvidersTexts.deleteLabel(name),
                    enabled = idle,
                    tone = ActionTone.Danger,
                    onClick = { actions.onAskDelete(id) },
                )
            }
        }
        if (state.confirming == id) DeleteConfirmation(id, name, state, actions)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DeleteConfirmation(
    id: String,
    name: String,
    state: ProvidersUiState,
    actions: ProvidersActions,
) {
    val idle = state.busy == null
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            ProvidersTexts.deleteConfirmation(name),
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 13.5.sp,
            lineHeight = 19.sp,
        )
        state.deleteError?.let { NoticeLine(it) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            EditorialActionButton(
                label =
                    if (state.busy == ProviderBusy(ProviderAction.Delete, id)) ProvidersTexts.DELETING else ProvidersTexts.DELETE_NOW,
                enabled = idle,
                tone = ActionTone.Danger,
                confirming = true,
                onClick = { actions.onDelete(id) },
            )
            EditorialActionButton(label = ProvidersTexts.CANCEL, enabled = idle, onClick = actions.onCancelDelete)
        }
    }
}

@Composable
private fun CurrentFacts(key: VaultKey) {
    StatusFact(ProvidersTexts.currentLine(providerKeyStatusLabel(key)), key)
    if (key.status == VaultKeyStatus.Rejected) Fact(ProvidersTexts.CURRENT_REJECTED)
    if (key.status == VaultKeyStatus.Checking && key.checkFailed) Fact(ProvidersTexts.CHECK_FAILED)
}

@Composable
private fun CandidateFacts(
    key: VaultKey,
    hasCurrent: Boolean,
) {
    StatusFact(ProvidersTexts.candidateLine(key.lastFour?.let(ProvidersTexts::lastFour), providerKeyStatusLabel(key)), key)
    when {
        key.status == VaultKeyStatus.Rejected ->
            Fact(if (hasCurrent) ProvidersTexts.CANDIDATE_REJECTED_KEEPING_PREVIOUS else ProvidersTexts.CANDIDATE_REJECTED)
        key.status == VaultKeyStatus.Checking && key.checkFailed ->
            Fact(if (hasCurrent) ProvidersTexts.CHECK_FAILED_KEEPING_PREVIOUS else ProvidersTexts.CHECK_FAILED)
        key.status == VaultKeyStatus.Checking && hasCurrent -> Fact(ProvidersTexts.SWAP_KEEPING_PREVIOUS)
    }
}

/** A linha da situação da chave, na cor dela. */
@Composable
private fun StatusFact(
    text: String,
    key: VaultKey,
) {
    val color =
        when (providerKeyStatusTone(key)) {
            VaultStatusTone.Valid -> braidTokens().brandAccent
            VaultStatusTone.Rejected, VaultStatusTone.Failed -> MaterialTheme.colorScheme.error
            VaultStatusTone.Checking -> MaterialTheme.colorScheme.onSurfaceVariant
        }
    Text(text, color = color, fontSize = 13.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold)
}

/** O quadro do estado do padrão ou do roteador: um fio de 2dp na cor do tom, o selo e o texto. */
@Composable
private fun StatusBox(
    tone: StatusTone,
    badge: String?,
    text: String,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val accent =
        when (tone) {
            StatusTone.Ok -> tokens.brandAccent
            StatusTone.Warning -> scheme.error
            StatusTone.Neutral -> hairlineColor()
        }
    val fill =
        when (tone) {
            StatusTone.Ok -> tokens.brandSoft
            StatusTone.Warning -> scheme.error.copy(alpha = 0.12f)
            StatusTone.Neutral -> scheme.surfaceVariant
        }
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .background(fill)
            .semantics { liveRegion = if (tone == StatusTone.Warning) LiveRegionMode.Assertive else LiveRegionMode.Polite },
    ) {
        Box(Modifier.width(2.dp).fillMaxHeight().background(accent))
        Column(Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            badge?.let {
                Text(
                    text = it.uppercase(),
                    color = if (tone == StatusTone.Neutral) scheme.onSurfaceVariant else accent,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.sp,
                    lineHeight = 14.sp,
                    letterSpacing = 0.06.em,
                    fontWeight = if (tone == StatusTone.Neutral) FontWeight.Normal else FontWeight.SemiBold,
                )
            }
            Text(text, color = scheme.onBackground, fontSize = 13.5.sp, lineHeight = 19.sp)
        }
    }
}

/** O seletor de modelo: o campo mostra a escolha e abre a lista dos modelos usáveis, agrupados pelo provedor. */
@Composable
private fun ModelSelect(
    label: String,
    placeholder: String,
    options: List<UsableModel>,
    selected: UsableModel?,
    enabled: Boolean,
    onPick: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Fact(label)
        SelectField(
            text = selected?.let { "${it.modelName} · ${it.providerName}" } ?: placeholder,
            description = label,
            placeholder = selected == null,
            enabled = enabled,
            onClick = { open = true },
        ) {
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                options.groupBy { it.provider }.forEach { (_, models) ->
                    Text(
                        models.first().providerName,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp).semantics { heading() },
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontFamily = BraidMonoFont,
                        fontSize = 11.sp,
                        letterSpacing = 0.06.em,
                    )
                    models.forEach { model ->
                        DropdownMenuItem(
                            text = { Text(model.modelName, fontSize = 15.sp) },
                            trailingIcon = {
                                if (model.key == selected?.key) {
                                    SvgIcon(BraidIcons.check, size = 16.dp, strokeWidth = 2f, modifier = Modifier.clearAndSetSemantics {})
                                }
                            },
                            onClick = {
                                open = false
                                onPick(model.key)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun EffortSelect(
    efforts: List<ModelEffort>,
    selected: ModelEffort,
    enabled: Boolean,
    onPick: (ModelEffort) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Fact(ProvidersTexts.EFFORT_LABEL)
        SelectField(
            text = selected.label,
            description = ProvidersTexts.EFFORT_LABEL,
            placeholder = false,
            enabled = enabled,
            onClick = { open = true },
        ) {
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                efforts.forEach { effort ->
                    DropdownMenuItem(
                        text = { Text(effort.label, fontSize = 15.sp) },
                        trailingIcon = {
                            if (effort == selected) {
                                SvgIcon(BraidIcons.check, size = 16.dp, strokeWidth = 2f, modifier = Modifier.clearAndSetSemantics {})
                            }
                        },
                        onClick = {
                            open = false
                            onPick(effort)
                        },
                    )
                }
            }
        }
    }
}

/** A caixa de 4dp que abre uma lista, como o `<select>` do web; [menu] é o `DropdownMenu`, ancorado a ela. */
@Composable
private fun SelectField(
    text: String,
    description: String,
    placeholder: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    menu: @Composable () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Box {
        Surface(
            onClick = onClick,
            enabled = enabled,
            shape = RoundedCornerShape(4.dp),
            color = scheme.surface,
            border = BorderStroke(1.dp, scheme.outline),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .alpha(if (enabled) 1f else 0.6f)
                    .semantics {
                        role = Role.DropdownList
                        contentDescription = "$description: $text"
                    },
        ) {
            Row(
                Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text,
                    modifier = Modifier.weight(1f),
                    color = if (placeholder) tokens.faint else scheme.onBackground,
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    maxLines = 2,
                )
                SvgIcon(BraidIcons.chevronDown, size = 16.dp, color = scheme.onSurfaceVariant, modifier = Modifier.clearAndSetSemantics {})
            }
        }
        menu()
    }
}

@Composable
private fun Fact(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, modifier = modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
}
