package app.braid.mobile.ui.providers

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
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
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
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.machines.formatGb
import app.braid.mobile.domain.providers.CustomApiTexts
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.Service
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.taskdetail.DetailTopBar

private val SearchCorner = RoundedCornerShape(24.dp)

/**
 * "Provedores" (spec #509), como no web: os serviços ligados, todos os que dá para ligar, as ferramentas dos agentes, os
 * computadores e a busca no fundo, acima do teclado. O campo da chave fica à vista na linha aberta.
 */
@Composable
fun ProvidersScreen(
    onBack: () -> Unit,
    viewModel: ProvidersViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler {
        when {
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
                onType = viewModel::type,
                onSave = viewModel::save,
                onAskRemove = viewModel::askRemove,
                onFocused = viewModel::focused,
                onRequestModel = viewModel::requestModel,
                onModelFocused = viewModel::modelFocused,
                onEditApi = viewModel::editApi,
                onAskRemoveApi = viewModel::askRemoveApi,
                onApiFocused = viewModel::apiFocused,
                onDiscardModel = viewModel::discardModel,
                onDiscardFocused = viewModel::discardFocused,
                onSearchOllama = viewModel::searchOllama,
                onToggleOllamaFamily = viewModel::toggleOllamaFamily,
                onShowAllOllamaVersions = viewModel::showAllOllamaVersions,
                onChooseOllamaTarget = viewModel::chooseOllamaTarget,
                onDownloadOllama = viewModel::downloadOllama,
            )
        }
    val apiActions =
        remember(viewModel) {
            CustomApiFormActions(
                onChange = viewModel::changeApi,
                onTypeKey = viewModel::typeApiKey,
                onSave = viewModel::saveApi,
                onCancel = viewModel::cancelApi,
            )
        }

    @Composable
    fun apiFields(form: CustomApiForm) = CustomApiFields(form, state.catalog?.ready == true, apiActions)

    @Composable
    fun row(service: Service) {
        val open = state.open?.id == service.id
        ServiceRow(
            service = service,
            localWays = state.localWaysOf(service),
            now = state.now,
            open = open,
            forms = if (open) state.forms else emptyMap(),
            sent = state.sent.takeIf { open },
            onHost = state.onHost && service.id == "anthropic",
            canSave = state.catalog?.ready == true,
            computer =
                service.computer?.let {
                    ComputerRowState(
                        query = state.query.trim(),
                        sending = state.sending,
                        errors = state.modelErrors,
                        focus = state.modelFocus,
                        discardFocus = state.discardFocus,
                        online = state.computerOnline,
                        targets = state.targets,
                        target = state.ollamaTarget,
                        ollama = state.ollama,
                    )
                },
            custom =
                if (service.custom) {
                    val form = state.apiForm?.takeIf { it.id == service.id }
                    CustomApiRowState(state.apiFocus, form?.let { { apiFields(it) } })
                } else {
                    null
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
                    .semantics { paneTitle = ProvidersTexts.TITLE },
            ) {
                DetailTopBar(title = ProvidersTexts.SECTION.uppercase(), onBack = onBack, backDescription = ProvidersTexts.BACK)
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
                                state.phase == ProvidersPhase.Expired -> {
                                    Notice(ProvidersTexts.SESSION_EXPIRED, alert = true)
                                    ProvidersButton(ProvidersTexts.SIGN_IN_AGAIN, ButtonTone.Outline, onClick = viewModel::retry)
                                }
                                state.phase == ProvidersPhase.Failed -> {
                                    Notice(ProvidersTexts.LOAD_FAILED, alert = true)
                                    ProvidersButton(ProvidersTexts.RETRY, ButtonTone.Outline, onClick = viewModel::retry)
                                }
                                !state.loaded -> Notice(ProvidersTexts.LOADING)
                                else -> Overview(state, viewModel, apiFields = { apiFields(it) }) { row(it) }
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
        RemoveKeyDialog(removal, reduced, onConfirm = viewModel::remove, onCancel = viewModel::cancelRemove)
    }
    state.modelRemoval?.let { removal ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = ComputerModelTexts.deleteQuestion(removal.model.name),
                    warning = ComputerModelTexts.deleteWarning(formatGb(removal.model.bytes), removal.model.machineName),
                    confirm = ComputerModelTexts.DELETE_CONFIRM,
                    busy = ComputerModelTexts.DELETING,
                    failed = ComputerModelTexts.DELETE_FAILED,
                    cancel = ProvidersTexts.CANCEL,
                ),
            busy = removal.busy,
            failed = removal.failed,
            reduced = reduced,
            onConfirm = viewModel::confirmRemoveModel,
            onCancel = viewModel::cancelRemoveModel,
        )
    }
    state.apiRemoval?.let { removal ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = CustomApiTexts.removeQuestion(removal.name),
                    warning = CustomApiTexts.REMOVE_WARNING,
                    confirm = CustomApiTexts.CONFIRM_REMOVE,
                    busy = CustomApiTexts.REMOVING,
                    failed = CustomApiTexts.REMOVE_FAILED,
                    cancel = ProvidersTexts.CANCEL,
                ),
            busy = removal.busy,
            failed = removal.failed,
            reduced = reduced,
            onConfirm = viewModel::removeApi,
            onCancel = viewModel::cancelRemoveApi,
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
                    cancel = ProvidersTexts.CANCEL,
                ),
            busy = removal.busy,
            failed = removal.failed,
            reduced = reduced,
            onConfirm = viewModel::removeMachine,
            onCancel = viewModel::cancelRemoveMachine,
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
                ProvidersTexts.NO_RESULTS,
                Modifier.padding(vertical = 16.dp).semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        return
    }
    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 20.dp).semantics { contentDescription = ProvidersTexts.RESULTS },
        reverseLayout = true,
    ) {
        items(results, key = { it.id }) { row(it) }
    }
}

@Composable
private fun Overview(
    state: ProvidersUiState,
    viewModel: ProvidersViewModel,
    apiFields: @Composable (CustomApiForm) -> Unit,
    row: @Composable (Service) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.padding(top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            ProvidersTexts.TITLE,
            Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(ProvidersTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 16.sp, lineHeight = 24.sp)
    }
    if (state.catalog?.ready == false) Warning(ProvidersTexts.NOT_READY, alert = true)
    if (state.catalog?.published == false) Warning(ProvidersTexts.EMPTY_CATALOG)

    val linked = state.linked
    if (linked.isNotEmpty()) Section(ProvidersTexts.CONNECTED, linked, row)
    Section(ProvidersTexts.TO_CONNECT, state.toConnect, row)
    Section(CustomApiTexts.SECTION, state.customApis, row)
    val adding = state.apiForm?.takeIf { it.creating }
    if (adding != null) apiFields(adding) else AddCustomApi(state.apiFocus == CustomApiFocus.Add, viewModel)
    val tools = state.tools
    if (tools.isNotEmpty()) Section(ProvidersTexts.TOOLS, tools, row)

    MachinesSection(
        state = state,
        onRemove = viewModel::askRemoveMachine,
        onRetry = viewModel::retryMachines,
        onFocused = viewModel::machineFocused,
    )
}

/** O que são as APIs personalizadas (ADR 0098) e o botão que abre o cadastro de uma. */
@Composable
private fun AddCustomApi(
    takesFocus: Boolean,
    viewModel: ProvidersViewModel,
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(takesFocus) {
        if (!takesFocus) return@LaunchedEffect
        withFrameNanos {}
        focus.requestFocus()
        viewModel.apiFocused()
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            CustomApiTexts.INTRO,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        ProvidersButton(
            CustomApiTexts.ADD,
            ButtonTone.Outline,
            onClick = viewModel::addApi,
            modifier = Modifier.focusRequester(focus),
            icon = BraidIcons.plus,
        )
    }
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

@Composable
private fun SearchDock(
    state: ProvidersUiState,
    viewModel: ProvidersViewModel,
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
                    .semantics { contentDescription = ProvidersTexts.SEARCH },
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
                            Text(ProvidersTexts.SEARCH, Modifier.clearAndSetSemantics {}, color = tokens.faint, fontSize = 16.sp)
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
                                .semantics { contentDescription = ProvidersTexts.CLEAR_SEARCH },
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
