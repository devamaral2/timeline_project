package app.braid.mobile.ui.machinefolders

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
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
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.machinefolders.MachineFolder
import app.braid.mobile.domain.machinefolders.folderFacts
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.providers.ConfirmRemoveDialog
import app.braid.mobile.ui.providers.ConfirmRemoveTexts
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section

/** O que a tela pede ao ViewModel e à navegação. */
data class FoldersActions(
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
    val onSelectMachine: (String) -> Unit,
    val onEnter: (String) -> Unit,
    val onGoTo: (String) -> Unit,
    val onRetryListing: () -> Unit,
    val onType: (String) -> Unit,
    val onSubmit: () -> Unit,
    val onSeeProject: (String) -> Unit,
)

/**
 * "Abrir pasta" (Configurações > Abrir pasta): escolhe o computador, navega pelas pastas dele e abre uma como projeto, como no
 * web (ADR 0102). O voltar do sistema sobe uma pasta e, na pasta pessoal, sai da tela; a seta do topo sempre sai.
 */
@Composable
fun FoldersScreen(
    onBack: () -> Unit,
    onOpenProject: (String) -> Unit,
    viewModel: FoldersViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler { if (state.canGoUp) viewModel.up() else onBack() }
    LifecycleResumeEffect(viewModel) {
        viewModel.resumed()
        onPauseOrDispose {}
    }
    val field = remember { FocusRequester() }
    FoldersContent(
        state = state,
        onBack = onBack,
        field = field,
        actions =
            FoldersActions(
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
                onSelectMachine = viewModel::selectMachine,
                onEnter = viewModel::enter,
                onGoTo = viewModel::goTo,
                onRetryListing = viewModel::retryListing,
                onType = viewModel::typeName,
                onSubmit = viewModel::submit,
                onSeeProject = { id ->
                    viewModel.projectViewed()
                    onOpenProject(id)
                },
            ),
    )
    if (state.form.replacing) {
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = FolderTexts.replaceTitle(state.form.name.trim()),
                    warning = FolderTexts.REPLACE_WARNING,
                    confirm = FolderTexts.REPLACE,
                    busy = FolderTexts.OPENING,
                    failed = FolderTexts.FAILED,
                    cancel = FolderTexts.CANCEL,
                ),
            busy = state.form.busy,
            failed = false,
            reduced = rememberPickerReducedMotion(),
            onConfirm = viewModel::confirmReplace,
            onCancel = {
                viewModel.cancelReplace()
                runCatching { field.requestFocus() }
            },
        )
    }
}

@Composable
fun FoldersContent(
    state: FoldersUiState,
    onBack: () -> Unit,
    actions: FoldersActions,
    field: FocusRequester = remember { FocusRequester() },
) {
    val settled = state.phase != FoldersPhase.Loading
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .semantics { contentDescription = FolderTexts.TITLE },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = settled,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .imePadding()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Heading()
                when (state.phase) {
                    FoldersPhase.Loading -> Message(FolderTexts.LOADING_MACHINES)
                    FoldersPhase.Expired -> {
                        Message(FolderTexts.SESSION_EXPIRED, alert = true)
                        EditorialActionButton(label = FolderTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onRetry)
                    }
                    FoldersPhase.Failed -> Unavailable(FolderTexts.MACHINES_FAILED, alert = true, onRetry = actions.onRetry)
                    FoldersPhase.NoMachines -> Unavailable(FolderTexts.NO_MACHINES, alert = false, onRetry = actions.onRetry)
                    FoldersPhase.AllOffline -> Unavailable(FolderTexts.ALL_OFFLINE, alert = false, onRetry = actions.onRetry)
                    FoldersPhase.Ready -> {
                        Machines(state, actions.onSelectMachine)
                        FolderArea(state, actions, field)
                    }
                }
            }
        }
    }
}

@Composable
private fun Unavailable(
    text: String,
    alert: Boolean,
    onRetry: () -> Unit,
) {
    Message(text, alert = alert)
    EditorialActionButton(label = FolderTexts.RETRY, enabled = true, onClick = onRetry)
}

@Composable
private fun Heading() {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = FolderTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = FolderTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(FolderTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** Os computadores: o desligado aparece com o "visto há" e não se escolhe. */
@Composable
private fun Machines(
    state: FoldersUiState,
    onSelect: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Section(FolderTexts.MACHINES) {
        Column {
            HorizontalDivider(color = hairlineColor())
            state.machines.forEach { machine ->
                key(machine.id) {
                    val chosen = machine.id == state.machineId
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .selectable(selected = chosen, enabled = machine.online, role = Role.Button) { onSelect(machine.id) }
                            .padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        SvgIcon(
                            SettingsIcons.monitor,
                            size = 18.dp,
                            color = if (machine.online) scheme.onBackground else scheme.onSurfaceVariant,
                            modifier = Modifier.clearAndSetSemantics {},
                        )
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                machine.name,
                                color = if (machine.online) scheme.onBackground else scheme.onSurfaceVariant,
                                fontSize = 15.sp,
                                lineHeight = 20.sp,
                                fontWeight = FontWeight.Medium,
                            )
                            Fact(machine.status)
                        }
                        if (chosen) {
                            SvgIcon(
                                BraidIcons.check,
                                size = 18.dp,
                                color = braidTokens().brand,
                                modifier = Modifier.clearAndSetSemantics {},
                            )
                        }
                    }
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

/** A trilha, o que se faz na pasta em que se está e as pastas dentro dela. */
@Composable
private fun FolderArea(
    state: FoldersUiState,
    actions: FoldersActions,
    field: FocusRequester,
) {
    Section(FolderTexts.FOLDERS) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Crumbs(state, actions.onGoTo)
            when (val listing = state.listing) {
                FolderListing.Loading -> Message(FolderTexts.LOADING)
                is FolderListing.Failed -> {
                    NoticeLine(listing.message)
                    EditorialActionButton(label = FolderTexts.RETRY, enabled = true, onClick = actions.onRetryListing)
                }
                is FolderListing.Ready -> {
                    val linked = state.opened ?: listing.data.project
                    if (linked != null) {
                        Linked(
                            text =
                                if (state.opened != null) {
                                    FolderTexts.opened(linked.name, state.machineName)
                                } else {
                                    FolderTexts.already(linked.name)
                                },
                            onSee = { actions.onSeeProject(linked.id) },
                        )
                    } else if (state.path.isNotEmpty()) {
                        key(state.machineId, state.path) { OpenForm(state, actions, field) }
                    }
                    Folders(listing.data.folders, actions.onEnter)
                    if (listing.data.truncated) Fact(FolderTexts.truncated(listing.data.folders.size))
                }
            }
        }
    }
}

/** A trilha até a pasta: tocar numa anterior volta a ela, e a última é onde se está. O foco vai para ela ao mudar de pasta. */
@Composable
private fun Crumbs(
    state: FoldersUiState,
    onGoTo: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val crumbs = state.crumbs
    val here = remember { FocusRequester() }
    // A pasta em que o foco já está: a primeira não o pede, para a tela não abrir no meio.
    val focusedPath = remember { mutableStateOf(state.path) }
    LaunchedEffect(state.path) {
        if (focusedPath.value == state.path) return@LaunchedEffect
        focusedPath.value = state.path
        runCatching { here.requestFocus() }
    }
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).semantics { contentDescription = FolderTexts.PATH },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        crumbs.forEachIndexed { index, crumb ->
            val last = index == crumbs.lastIndex
            if (index > 0) {
                SvgIcon(
                    BraidIcons.chevronRight,
                    size = 16.dp,
                    color = scheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 2.dp).clearAndSetSemantics {},
                )
            }
            Box(
                Modifier
                    .heightIn(min = 44.dp)
                    .then(
                        if (last) {
                            Modifier.focusRequester(here).focusable().semantics { selected = true }
                        } else {
                            Modifier.clickable(role = Role.Button) { onGoTo(crumb.path) }
                        },
                    ).padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    crumb.name,
                    color = if (last) scheme.onBackground else scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = if (last) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                )
            }
        }
    }
}

/** A pasta já é um projeto (ou acabou de virar um): o texto e a porta para o projeto. */
@Composable
private fun Linked(
    text: String,
    onSee: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            text,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        EditorialActionButton(label = FolderTexts.SEE_PROJECT, enabled = true, tone = ActionTone.PrimarySolid, onClick = onSee)
    }
}

/** Abrir a pasta em que se está: o nome do projeto, que já vem com o da pasta, e o botão. Nome vazio não sai do aparelho. */
@Composable
private fun OpenForm(
    state: FoldersUiState,
    actions: FoldersActions,
    field: FocusRequester,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val form = state.form
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            FolderTexts.NAME,
            modifier = Modifier.clearAndSetSemantics {},
            color = scheme.onBackground,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BasicTextField(
                value = form.name,
                onValueChange = actions.onType,
                singleLine = true,
                interactionSource = interaction,
                textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, color = scheme.onBackground),
                cursorBrush = SolidColor(tokens.brand),
                keyboardOptions =
                    KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        imeAction = ImeAction.Done,
                    ),
                keyboardActions = KeyboardActions(onDone = { actions.onSubmit() }),
                modifier =
                    Modifier
                        .weight(1f)
                        .focusRequester(field)
                        .semantics {
                            contentDescription = FolderTexts.NAME
                            form.problem?.let { error(it) }
                        },
                decorationBox = { inner ->
                    Box(Modifier.heightIn(min = 38.dp).padding(vertical = 6.dp), contentAlignment = Alignment.CenterStart) { inner() }
                },
            )
            EditorialActionButton(
                label = if (form.busy) FolderTexts.OPENING else FolderTexts.OPEN,
                enabled = !form.busy,
                tone = ActionTone.PrimarySolid,
                onClick = actions.onSubmit,
            )
        }
        HorizontalDivider(thickness = if (focused) 2.dp else 1.dp, color = if (focused) tokens.brand else scheme.outline)
        val problem = form.problem
        if (problem != null) NoticeLine(problem) else Fact(FolderTexts.OPEN_HINT)
    }
}

@Composable
private fun Folders(
    folders: List<MachineFolder>,
    onEnter: (String) -> Unit,
) {
    if (folders.isEmpty()) {
        Fact(FolderTexts.EMPTY, Modifier.padding(vertical = 8.dp))
        return
    }
    val scheme = MaterialTheme.colorScheme
    Column {
        HorizontalDivider(color = hairlineColor())
        folders.forEach { folder ->
            key(folder.name) {
                val facts = folderFacts(folder)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable(role = Role.Button) { onEnter(folder.name) }
                        .semantics(mergeDescendants = true) {
                            contentDescription = listOf(FolderTexts.enter(folder.name), facts).filter { it.isNotEmpty() }.joinToString(", ")
                        }.padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SvgIcon(
                        if (folder.repository) SettingsIcons.folderGit2 else SettingsIcons.folder,
                        size = 18.dp,
                        color = if (folder.repository) braidTokens().brand else scheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(folder.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                        if (facts.isNotEmpty()) Fact(facts)
                    }
                    SvgIcon(
                        BraidIcons.chevronRight,
                        size = 16.dp,
                        color = scheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

@Composable
private fun Fact(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, modifier = modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
}
