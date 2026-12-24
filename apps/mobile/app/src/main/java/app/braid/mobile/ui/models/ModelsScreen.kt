package app.braid.mobile.ui.models

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.providers.CurrentModel
import app.braid.mobile.domain.providers.ModelsTexts
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.ui.picker.AgentIcon
import app.braid.mobile.ui.picker.EmbeddedModelPicker
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.taskdetail.DetailTopBar

private val CardCorner = RoundedCornerShape(14.dp)
private val PlateCorner = RoundedCornerShape(10.dp)
private val SearchCorner = RoundedCornerShape(24.dp)

/**
 * "Modelos e agentes" (spec #509), como no web: o modelo em uso, o saldo grátis, a entrada dos agentes, os serviços ligados,
 * os que dá para ligar e a busca no fundo, acima do teclado.
 */
@Composable
fun ModelsScreen(
    onBack: () -> Unit,
    onOpenAgents: () -> Unit,
    viewModel: ModelsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler {
        when {
            state.form != null -> viewModel.closeForm()
            state.searching -> viewModel.search("")
            else -> onBack()
        }
    }
    // A conferência só é acompanhada com a página à vista.
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    // Sair da página apaga o que foi digitado sem enviar; girar o aparelho não.
    val activity = LocalActivity.current
    DisposableEffect(viewModel, activity) {
        onDispose {
            if (activity?.isChangingConfigurations != true) viewModel.leave()
        }
    }
    val reduced = rememberPickerReducedMotion()
    val actions =
        remember(viewModel) {
            ServiceRowActions(
                onToggle = viewModel::toggle,
                onOpenForm = viewModel::openForm,
                onType = viewModel::type,
                onSave = viewModel::save,
                onCloseForm = viewModel::closeForm,
                onAskRemove = viewModel::askRemove,
                onFocused = viewModel::focused,
                onRequestModel = viewModel::requestModel,
                onModelFocused = viewModel::modelFocused,
            )
        }

    @Composable
    fun row(service: Service) {
        val open = state.open?.id == service.id
        ServiceRow(
            service = service,
            localWays = state.localWaysOf(service),
            now = state.now,
            open = open,
            form = state.form.takeIf { open },
            canSave = state.catalog?.ready == true,
            spent = state.spent,
            computer =
                service.computer?.let {
                    ComputerRowState(state.query.trim(), state.sending, state.modelErrors, state.modelFocus)
                },
            takesFocus = state.focusRow == service.id,
            reduced = reduced,
            actions = actions,
        )
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier
                    .widthIn(max = 640.dp)
                    .fillMaxSize()
                    .statusBarsPadding()
                    .imePadding()
                    .semantics { paneTitle = ModelsTexts.TITLE },
            ) {
                DetailTopBar(title = ModelsTexts.SECTION.uppercase(), onBack = onBack, backDescription = ModelsTexts.BACK)
                BraidPullToRefresh(
                    refreshing = state.refreshing,
                    onRefresh = viewModel::refresh,
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    enabled = state.loaded && !state.searching,
                ) {
                    if (state.loaded && state.searching) {
                        Results(state.results) { row(it) }
                    } else {
                        Column(
                            Modifier
                                .fillMaxSize()
                                .verticalScroll(rememberScrollState())
                                .padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 8.dp),
                        ) {
                            when {
                                state.phase == ModelsPhase.Expired -> {
                                    Notice(ModelsTexts.SESSION_EXPIRED, alert = true)
                                    ModelsButton(ModelsTexts.SIGN_IN_AGAIN, ButtonTone.Outline, onClick = viewModel::retry)
                                }
                                state.phase == ModelsPhase.Failed -> {
                                    Notice(ModelsTexts.LOAD_FAILED, alert = true)
                                    ModelsButton(ModelsTexts.RETRY, ButtonTone.Outline, onClick = viewModel::retry)
                                }
                                !state.loaded -> Notice(ModelsTexts.LOADING)
                                else -> Overview(state, viewModel, onOpenAgents) { row(it) }
                            }
                        }
                    }
                }
                if (state.loaded) SearchDock(state, viewModel)
            }
            Announcement(state.announcement)
        }
    }

    state.removal?.let { removal ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = ModelsTexts.removeQuestion(removal.of),
                    warning = ModelsTexts.REMOVE_WARNING,
                    confirm = ModelsTexts.CONFIRM_REMOVE,
                    busy = ModelsTexts.REMOVING,
                    failed = ModelsTexts.REMOVE_FAILED,
                    cancel = ModelsTexts.CANCEL,
                ),
            busy = removal.busy,
            failed = removal.failed,
            reduced = reduced,
            onConfirm = viewModel::remove,
            onCancel = viewModel::cancelRemove,
        )
    }
    state.machineRemoval?.let { removal ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = MachineTexts.removeQuestion(removal.machine.name),
                    warning = MachineTexts.REMOVE_WARNING,
                    confirm = MachineTexts.CONFIRM_REMOVE,
                    busy = MachineTexts.REMOVING,
                    failed = MachineTexts.REMOVE_FAILED,
                    cancel = ModelsTexts.CANCEL,
                ),
            busy = removal.busy,
            failed = removal.failed,
            reduced = reduced,
            onConfirm = viewModel::removeMachine,
            onCancel = viewModel::cancelRemoveMachine,
        )
    }
    // O seletor de "Trocar": o modelo padrão da pessoa, gravado só quando a folha fecha com uma escolha.
    val pick = state.picking
    val picker = state.selector.picker
    if (pick != null && picker != null) {
        EmbeddedModelPicker(
            key = "default",
            target = PickerTarget(PickerTargetKind.Default, ModelsTexts.IN_USE, "conversation"),
            pick = pick,
            picker = picker,
            privateProviders =
                state.agents.data
                    ?.privateProviders
                    .orEmpty(),
            onChange = viewModel::pick,
            onToggleFavorite = viewModel::toggleFavorite,
            onClose = viewModel::closePicker,
        )
    }
}

/** Com texto na busca, o melhor resultado fica junto do campo. */
@Composable
private fun Results(
    results: List<Service>,
    row: @Composable (Service) -> Unit,
) {
    if (results.isEmpty()) {
        Box(Modifier.fillMaxSize().padding(horizontal = 20.dp), contentAlignment = Alignment.BottomStart) {
            Text(
                ModelsTexts.NO_RESULTS,
                Modifier.padding(vertical = 16.dp).semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        return
    }
    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 20.dp).semantics { contentDescription = ModelsTexts.RESULTS },
        reverseLayout = true,
    ) {
        items(results, key = { it.id }) { row(it) }
    }
}

@Composable
private fun Overview(
    state: ModelsUiState,
    viewModel: ModelsViewModel,
    onOpenAgents: () -> Unit,
    row: @Composable (Service) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.padding(top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            ModelsTexts.TITLE,
            Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(ModelsTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 16.sp, lineHeight = 24.sp)
    }
    if (state.catalog?.ready == false) Warning(ModelsTexts.NOT_READY, alert = true)

    CurrentCard(state, viewModel)
    if (state.modelFailed) {
        Text(
            ModelsTexts.MODEL_FAILED,
            Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Assertive },
            color = scheme.error,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
    val free = state.free
    if (free is FreeUsage.Limited && free.remaining > 0) {
        Text(
            ModelsTexts.freeLeft(free.remaining, free.limit),
            Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp),
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }

    AgentsEntry(state, onOpenAgents)

    if (state.catalog?.published == false) Warning(ModelsTexts.EMPTY_CATALOG)

    val linked = state.linked
    if (linked.isNotEmpty()) Section(ModelsTexts.CONNECTED, linked, row)
    val suggested = state.suggested
    if (suggested.isNotEmpty()) {
        Section(ModelsTexts.TO_CONNECT, suggested, row)
        if (state.nextHidden != null) {
            Hairline()
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(56.dp)
                    .clickable(role = Role.Button, onClick = viewModel::showAll),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(ModelsTexts.SHOW_ALL, color = scheme.onBackground, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }

    MachinesSection(
        state = state,
        onRemove = viewModel::askRemoveMachine,
        onRetry = viewModel::retryMachines,
        onFocused = viewModel::machineFocused,
    )
}

@Composable
private fun Section(
    title: String,
    services: List<Service>,
    row: @Composable (Service) -> Unit,
) {
    Text(
        title,
        Modifier.padding(top = 32.dp, bottom = 8.dp).semantics { heading() },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
    )
    for (service in services) key(service.id) { row(service) }
}

/** O cartão "Em uso agora", ou o aviso de que o modelo em uso não atende mais. */
@Composable
private fun CurrentCard(
    state: ModelsUiState,
    viewModel: ModelsViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    val card = state.card ?: return
    val change: @Composable (Modifier) -> Unit = { modifier ->
        if (state.pickable) {
            ModelsButton(
                if (state.savingModel) ModelsTexts.CHANGING else ModelsTexts.CHANGE,
                ButtonTone.Outline,
                onClick = viewModel::openPicker,
                modifier = modifier,
                description = ModelsTexts.CHANGE_MODEL,
            )
        }
    }
    when (card) {
        is CurrentModel.Warning ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .border(1.dp, scheme.outlineVariant, CardCorner)
                    .padding(16.dp)
                    .semantics { contentDescription = ModelsTexts.IN_USE },
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                SvgIcon(TRIANGLE_ICON, Modifier.padding(top = 2.dp), size = 20.dp, color = braidTokens().warning)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    ModelName(card.title)
                    ModelDetail(card.text)
                    change(Modifier.padding(top = 10.dp))
                }
            }
        is CurrentModel.Model ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(scheme.surface, CardCorner)
                    .border(1.dp, scheme.outline, CardCorner)
                    .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(8.dp).background(braidTokens().brand, CircleShape))
                        ModelDetail(ModelsTexts.IN_USE)
                    }
                    ModelName(card.name)
                    ModelDetail(card.detail)
                }
                change(Modifier)
            }
    }
}

@Composable
private fun ModelName(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun ModelDetail(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
}

/** A entrada de "Agentes": o resumo e os ícones de quem recebe os pedidos. */
@Composable
private fun AgentsEntry(
    state: ModelsUiState,
    onOpenAgents: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val summary = state.agentsSummary
    val focus = remember { FocusRequester() }
    // Na volta da tela de agentes, o foco vai para a linha de onde se saiu.
    var left by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!left) return@LaunchedEffect
        left = false
        focus.requestFocus()
    }
    val open = {
        left = true
        onOpenAgents()
    }
    Column(Modifier.padding(top = 20.dp)) {
        Hairline()
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 72.dp)
                .focusRequester(focus)
                .clickable(role = Role.Button, onClick = open)
                .clearAndSetSemantics {
                    contentDescription = ModelsTexts.agentsLabel(summary)
                    role = Role.Button
                    onClick {
                        open()
                        true
                    }
                },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(40.dp).background(scheme.surface, PlateCorner).border(1.dp, scheme.outlineVariant, PlateCorner),
                contentAlignment = Alignment.Center,
            ) {
                AgentIcon("router", size = 22.dp, color = scheme.onBackground)
            }
            Column(Modifier.weight(1f)) {
                Text(ModelsTexts.AGENTS, color = scheme.onBackground, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                ModelDetail(summary)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for (agent in state.receivers) AgentIcon(agent.icon, size = 20.dp, color = scheme.onSurfaceVariant)
            }
            SvgIcon(BraidIcons.chevronRight, size = 20.dp, color = scheme.onSurfaceVariant)
        }
        Hairline()
    }
}

@Composable
private fun SearchDock(
    state: ModelsUiState,
    viewModel: ModelsViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val focus = LocalFocusManager.current
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    Column(Modifier.fillMaxWidth().background(scheme.background)) {
        Hairline()
        BasicTextField(
            value = state.query,
            onValueChange = viewModel::search,
            singleLine = true,
            interactionSource = interaction,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
            keyboardActions =
                KeyboardActions(
                    onSearch = {
                        focus.clearFocus()
                        viewModel.openFirstResult()
                    },
                ),
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = scheme.onBackground),
            cursorBrush = SolidColor(tokens.brandAccent),
            modifier =
                Modifier
                    .navigationBarsPadding()
                    .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp)
                    .fillMaxWidth()
                    .semantics { contentDescription = ModelsTexts.SEARCH },
            decorationBox = { field ->
                Row(
                    Modifier
                        .height(48.dp)
                        .background(scheme.surface, SearchCorner)
                        .border(1.dp, if (focused) tokens.brand else scheme.outlineVariant, SearchCorner)
                        .padding(start = 16.dp, end = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SvgIcon(BraidIcons.search, size = 20.dp, color = scheme.onSurfaceVariant)
                    Box(Modifier.weight(1f)) {
                        if (state.query.isEmpty()) {
                            Text(ModelsTexts.SEARCH, Modifier.clearAndSetSemantics {}, color = tokens.faint, fontSize = 16.sp)
                        }
                        field()
                    }
                    if (state.searching) {
                        Text(
                            state.resultCount.toString(),
                            Modifier.clearAndSetSemantics {},
                            color = scheme.onSurfaceVariant,
                            fontSize = 14.sp,
                        )
                        Box(
                            Modifier
                                .size(44.dp)
                                .clip(CircleShape)
                                .clickable(role = Role.Button) { viewModel.search("") }
                                .semantics { contentDescription = ModelsTexts.CLEAR_SEARCH },
                            contentAlignment = Alignment.Center,
                        ) {
                            SvgIcon(BraidIcons.close, size = 18.dp, color = scheme.onSurfaceVariant)
                        }
                    }
                }
            },
        )
    }
}

/** Só para o leitor de tela: o que a página acabou de fazer ou de saber. */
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
private fun Notice(
    text: String,
    alert: Boolean = false,
) {
    Text(
        text,
        Modifier.padding(vertical = 16.dp).semantics { liveRegion = if (alert) LiveRegionMode.Assertive else LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

@Composable
private fun Warning(
    text: String,
    alert: Boolean = false,
) {
    Text(
        text,
        Modifier.padding(bottom = 16.dp).semantics { if (alert) liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
