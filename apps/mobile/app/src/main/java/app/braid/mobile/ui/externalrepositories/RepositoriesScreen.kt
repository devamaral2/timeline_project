package app.braid.mobile.ui.externalrepositories

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.externalrepositories.ChosenRepository
import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalrepositories.WritePermission
import app.braid.mobile.domain.externalrepositories.permissionDay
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
import java.time.ZoneId

/** O que a tela pede ao ViewModel e à navegação. */
data class RepositoriesActions(
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
    val onOpenProviders: () -> Unit,
    val onType: (String) -> Unit,
    val onSubmit: () -> Unit,
    val onRemove: (String) -> Unit,
    val onRevoke: (WritePermission) -> Unit,
)

/** "Repositórios" (Configurações > Repositórios): onde o agente trabalha sozinho e o que a pessoa sempre permitiu, como no web. */
@Composable
fun RepositoriesScreen(
    onBack: () -> Unit,
    onOpenProviders: () -> Unit,
    viewModel: RepositoriesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    RepositoriesContent(
        state = state,
        onBack = onBack,
        actions =
            RepositoriesActions(
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
                onOpenProviders = onOpenProviders,
                onType = viewModel::type,
                onSubmit = viewModel::submit,
                onRemove = viewModel::remove,
                onRevoke = viewModel::revoke,
            ),
    )
    state.warning?.let { warning ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = RepositoryTexts.confirmTitle(warning.repository),
                    warning =
                        when (warning.reason) {
                            RepositoryWarning.Public -> RepositoryTexts.PUBLIC_WARNING
                            RepositoryWarning.Unknown -> RepositoryTexts.UNKNOWN_WARNING
                        },
                    confirm = RepositoryTexts.CONFIRM,
                    busy = RepositoryTexts.ADDING,
                    failed = RepositoryTexts.ADD_FAILED,
                    cancel = RepositoryTexts.CANCEL,
                ),
            busy = warning.busy,
            failed = warning.failed,
            reduced = rememberPickerReducedMotion(),
            onConfirm = viewModel::confirm,
            onCancel = viewModel::cancelWarning,
        )
    }
}

@Composable
fun RepositoriesContent(
    state: RepositoriesUiState,
    onBack: () -> Unit,
    actions: RepositoriesActions,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .semantics { contentDescription = RepositoryTexts.TITLE },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase == RepositoriesPhase.Ready || state.phase == RepositoriesPhase.Failed,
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
                Announcement(state.announcement)
                when (state.phase) {
                    RepositoriesPhase.Loading -> Message(RepositoryTexts.LOADING)
                    RepositoriesPhase.Expired -> {
                        Message(RepositoryTexts.SESSION_EXPIRED, alert = true)
                        EditorialActionButton(label = RepositoryTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onRetry)
                    }
                    RepositoriesPhase.Failed -> {
                        Message(RepositoryTexts.LIST_FAILURE, alert = true)
                        EditorialActionButton(label = RepositoryTexts.RETRY, enabled = true, onClick = actions.onRetry)
                    }
                    RepositoriesPhase.Ready -> {
                        state.listError?.let { NoticeLine(it) }
                        Fact(RepositoryTexts.ADVICE)
                        EditorialActionButton(label = RepositoryTexts.OPEN_PROVIDERS, enabled = true, onClick = actions.onOpenProviders)
                        AddRepository(state, actions)
                        Repositories(state, actions.onRemove)
                        Permissions(state, actions.onRevoke)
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
            text = RepositoryTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = RepositoryTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(RepositoryTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** Só para o leitor de tela: o que foi escolhido ou removido. */
@Composable
private fun Announcement(text: String) {
    Box(
        Modifier.size(1.dp).semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = text
        },
    )
}

/** O campo `dono/nome`, sem caixa, com o traço embaixo, e o "Adicionar". */
@Composable
private fun AddRepository(
    state: RepositoriesUiState,
    actions: RepositoriesActions,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val problem = state.problem
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            RepositoryTexts.FIELD,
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
            SvgIcon(
                SettingsIcons.gitBranch,
                size = 17.dp,
                color = if (focused) tokens.brand else scheme.onSurfaceVariant,
                modifier = Modifier.clearAndSetSemantics {},
            )
            BasicTextField(
                value = state.draft,
                onValueChange = actions.onType,
                singleLine = true,
                interactionSource = interaction,
                textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, color = scheme.onBackground),
                cursorBrush = SolidColor(tokens.brand),
                keyboardOptions =
                    KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Done,
                    ),
                keyboardActions = KeyboardActions(onDone = { actions.onSubmit() }),
                modifier =
                    Modifier.weight(1f).semantics {
                        contentDescription = RepositoryTexts.FIELD
                        if (problem != null) error(problem)
                    },
                decorationBox = { inner ->
                    Box(Modifier.heightIn(min = 38.dp).padding(vertical = 6.dp), contentAlignment = Alignment.CenterStart) {
                        if (state.draft.isEmpty()) {
                            Text(
                                text = RepositoryTexts.PLACEHOLDER,
                                modifier = Modifier.clearAndSetSemantics {},
                                color = tokens.faint,
                                fontSize = 14.5.sp,
                                maxLines = 1,
                            )
                        }
                        inner()
                    }
                },
            )
            EditorialActionButton(
                label = if (state.adding) RepositoryTexts.ADDING else RepositoryTexts.ADD,
                enabled = !state.adding && state.draft.isNotBlank(),
                tone = ActionTone.BrandOutline,
                onClick = actions.onSubmit,
            )
        }
        HorizontalDivider(
            thickness = if (focused) 2.dp else 1.dp,
            color = if (focused) tokens.brand else scheme.outline,
        )
        problem?.let { NoticeLine(it) }
    }
}

@Composable
private fun Repositories(
    state: RepositoriesUiState,
    onRemove: (String) -> Unit,
) {
    Section(RepositoryTexts.LIST_TITLE, count = state.repositories.size.toString()) {
        state.removeProblem?.let { NoticeLine(it) }
        if (state.repositories.isEmpty()) {
            Fact(RepositoryTexts.EMPTY, Modifier.padding(vertical = 8.dp))
        } else {
            Column {
                HorizontalDivider(color = hairlineColor())
                state.repositories.forEach { item ->
                    key(item.repository) {
                        RepositoryRow(item, onRemove = { onRemove(item.repository) })
                        HorizontalDivider(color = hairlineColor())
                    }
                }
            }
        }
    }
}

@Composable
private fun RepositoryRow(
    item: ChosenRepository,
    onRemove: () -> Unit,
) {
    Line(removeDescription = RepositoryTexts.removeLabel(item.repository), onRemove = onRemove) {
        Name(item.repository)
        Visibility(item.isPublic, publicText = RepositoryTexts.PUBLIC_ROW)
    }
}

@Composable
private fun Permissions(
    state: RepositoriesUiState,
    onRevoke: (WritePermission) -> Unit,
) {
    val zone = ZoneId.systemDefault()
    Section(RepositoryTexts.PERMISSIONS_TITLE, count = state.permissions.size.toString()) {
        state.permissionProblem?.let { NoticeLine(it) }
        if (state.permissions.isEmpty()) {
            Fact(RepositoryTexts.PERMISSIONS_EMPTY, Modifier.padding(vertical = 8.dp))
        } else {
            Fact(RepositoryTexts.PERMISSIONS_INTRO)
            Column {
                HorizontalDivider(color = hairlineColor())
                state.permissions.forEach { item ->
                    key(item.service, item.operation, item.target) {
                        Line(
                            removeDescription = RepositoryTexts.removePermissionLabel(item.action, item.target),
                            onRemove = { onRevoke(item) },
                        ) {
                            Name(item.action)
                            Fact("${item.target} · ${RepositoryTexts.since(permissionDay(item.createdAt, zone))}")
                            Visibility(item.isPublic, publicText = RepositoryTexts.PUBLIC_PERMISSION)
                            if (state.stillChosen(item)) Fact(RepositoryTexts.STILL_CHOSEN)
                        }
                        HorizontalDivider(color = hairlineColor())
                    }
                }
            }
        }
    }
}

/** Uma linha das duas listas: o texto à esquerda e "Remover", que sai sem confirmação, como no web. */
@Composable
private fun Line(
    removeDescription: String,
    onRemove: () -> Unit,
    text: @Composable () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) { text() }
        EditorialActionButton(
            label = RepositoryTexts.REMOVE,
            enabled = true,
            tone = ActionTone.Danger,
            description = removeDescription,
            onClick = onRemove,
        )
    }
}

@Composable
private fun Name(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
}

/** O privado não diz nada; o público avisa na cor de alerta; o que não deu para conferir só informa. */
@Composable
private fun Visibility(
    isPublic: Boolean?,
    publicText: String,
) {
    when (isPublic) {
        true -> Text(publicText, color = MaterialTheme.colorScheme.error, fontSize = 13.sp, lineHeight = 19.sp)
        null -> Fact(RepositoryTexts.UNKNOWN_ROW)
        false -> Unit
    }
}

@Composable
private fun Fact(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, modifier = modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
}
