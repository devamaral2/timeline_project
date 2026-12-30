package app.braid.mobile.ui.project

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.LocalBraidBlackTheme
import app.braid.mobile.core.designsystem.LocalBraidDarkTheme
import app.braid.mobile.core.designsystem.LocalProjectMarks
import app.braid.mobile.core.designsystem.ProjectGlyphIcon
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.projectHueColor
import app.braid.mobile.core.designsystem.projectMarkColor
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectInfo
import app.braid.mobile.domain.project.markPreview
import app.braid.mobile.domain.project.projectAppearanceSummary
import app.braid.mobile.ui.documents.DocumentIcons
import app.braid.mobile.ui.documents.IconLinkRow
import app.braid.mobile.ui.documents.SavePill
import app.braid.mobile.ui.documents.TextBox
import app.braid.mobile.ui.folders.actions
import app.braid.mobile.ui.taskdetail.ClampedText
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.TaskRecordSection
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.taskedit.TaskEditIcons
import app.braid.mobile.ui.tasks.taskKindTone

/**
 * Os detalhes de um projeto (o `ProjectDetailScreen` do web), no molde dos outros detalhes: voltar para a tarefa ou o
 * artefato de onde se veio e a marca à esquerda do nome (tocar nela ou escolher no menu abre a edição de aparência); a
 * aparência (apenas enquanto edita), a descrição, o código (o repositório do GitHub e as pastas dos computadores), as tarefas, os
 * artefatos e o Registro.
 */
@Composable
fun ProjectDetailPage(
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenArtifact: (String) -> Unit,
    onOpenProviders: () -> Unit,
    backDescription: String = "Voltar",
    viewModel: ProjectDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val code = viewModel.code
    val codeState by code.state.collectAsStateWithLifecycle()
    val pickerState by code.picker.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.onResume()
        onPauseOrDispose {}
    }
    ProjectDetailContent(
        state = state,
        backDescription = backDescription,
        onBack = onBack,
        onOpenTask = onOpenTask,
        onOpenArtifact = onOpenArtifact,
        onRefresh = viewModel::pull,
        onShowMore = viewModel::showMore,
        onShowLess = viewModel::showLess,
        code = CodeView(codeState, pickerState),
        codeActions =
            CodeActions(
                onEditRepository = code::startRepositoryEdit,
                onTypeRepository = code::typeRepository,
                onSubmitRepository = code::submitRepository,
                onCancelRepository = code::cancelRepositoryEdit,
                onRemoveRepository = code::removeRepository,
                onToggleAutonomy = code::toggleAutonomy,
                onRetryAutonomy = code::retryAutonomy,
                onConfirmWarning = code::confirmWarning,
                onCancelWarning = code::cancelWarning,
                onOpenProviders = onOpenProviders,
                onPickFolder = code::startPicking,
                onClosePicking = code::closePicking,
                onUseFolder = code::useFolder,
                onConfirmReplace = code::confirmReplace,
                onCancelReplace = code::cancelReplace,
                picker = code.picker.actions(),
            ),
        appearance =
            AppearanceActions(
                onStart = viewModel::startAppearanceEdit,
                onSelectGlyph = viewModel::selectGlyph,
                onSelectColor = viewModel::selectColor,
                onCancel = viewModel::cancelAppearanceEdit,
                onSave = viewModel::saveAppearance,
            ),
        edit =
            DescriptionActions(
                onStart = viewModel::startEdit,
                onChange = viewModel::changeDraft,
                onCancel = viewModel::cancelEdit,
                onSave = viewModel::save,
            ),
    )
}

/** O que a pessoa faz com o glifo e a cor do projeto. */
class AppearanceActions(
    val onStart: () -> Unit,
    val onSelectGlyph: (String?) -> Unit,
    val onSelectColor: (String?) -> Unit,
    val onCancel: () -> Unit,
    val onSave: () -> Unit,
)

/** O que a pessoa faz com a descrição. */
class DescriptionActions(
    val onStart: () -> Unit,
    val onChange: (String) -> Unit,
    val onCancel: () -> Unit,
    val onSave: () -> Unit,
)

@Composable
fun ProjectDetailContent(
    state: ProjectDetailUiState,
    backDescription: String,
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenArtifact: (String) -> Unit,
    onRefresh: () -> Unit,
    onShowMore: (ProjectListName) -> Unit,
    onShowLess: (ProjectListName) -> Unit,
    code: CodeView,
    codeActions: CodeActions,
    appearance: AppearanceActions,
    edit: DescriptionActions,
) {
    val ready = state as? ProjectDetailUiState.Ready
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding(),
    ) {
        DetailTopBar(
            title = "PROJETO",
            onBack = onBack,
            backDescription = backDescription,
            menu =
                if (ready == null || ready.edit != null || ready.appearanceEdit != null) {
                    null
                } else {
                    { close ->
                        DropdownMenuItem(
                            text = { Text("Editar aparência", fontSize = 14.sp) },
                            onClick = {
                                close()
                                appearance.onStart()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Editar descrição", fontSize = 14.sp) },
                            leadingIcon = {
                                SvgIcon(TaskEditIcons.pencil, size = 18.dp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            },
                            onClick = {
                                close()
                                edit.onStart()
                            },
                        )
                    }
                },
        )
        // Puxar para recarregar: com o projeto lido e depois de a primeira leitura falhar, como no web.
        BraidPullToRefresh(
            refreshing = ready?.refreshing == true || (state as? ProjectDetailUiState.Failed)?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = ready != null || state is ProjectDetailUiState.Failed,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state) {
                    ProjectDetailUiState.Loading -> Message("Carregando projeto…")
                    ProjectDetailUiState.Missing -> Message("Projeto não encontrado.", alert = true)
                    is ProjectDetailUiState.Failed -> Message("Não foi possível carregar o projeto. Tente novamente.", alert = true)
                    is ProjectDetailUiState.Ready ->
                        Body(
                            state,
                            onOpenTask,
                            onOpenArtifact,
                            onShowMore,
                            onShowLess,
                            code,
                            codeActions,
                            appearance,
                            edit,
                        )
                }
            }
        }
    }
}

@Composable
private fun Body(
    state: ProjectDetailUiState.Ready,
    onOpenTask: (String) -> Unit,
    onOpenArtifact: (String) -> Unit,
    onShowMore: (ProjectListName) -> Unit,
    onShowLess: (ProjectListName) -> Unit,
    code: CodeView,
    codeActions: CodeActions,
    appearance: AppearanceActions,
    edit: DescriptionActions,
) {
    val info = state.project.info
    Heading(
        project = info.project,
        canEditAppearance = state.edit == null && state.appearanceEdit == null,
        onEditAppearance = appearance.onStart,
    )
    state.notice?.let { NoticeLine(it) }
    state.appearanceEdit?.let { editingAppearance ->
        Section("Aparência") {
            AppearanceForm(info, editingAppearance, appearance)
        }
    }
    Section("Descrição") {
        val editing = state.edit
        when {
            editing != null -> DescriptionForm(editing, edit)
            info.description.isNotEmpty() -> ClampedText(info.description)
            else ->
                Column {
                    EmptyLine("Este projeto ainda não tem descrição.")
                    UnderlinedAction("Adicionar descrição", onClick = edit.onStart)
                }
        }
    }
    ProjectCodeSection(
        projectId = info.project.id,
        projectName = info.project.name,
        repository = info.repository,
        computers = state.project.computers,
        view = code,
        actions = codeActions,
    )
    ProjectListSection(
        name = ProjectListName.Tasks,
        title = "Tarefas",
        empty = "Nenhuma tarefa neste projeto.",
        list = state.tasks,
        growing = state.growing,
        onShowMore = onShowMore,
        onShowLess = onShowLess,
    ) { card ->
        IconLinkRow(
            BraidIcons.taskKind(card.kind.code),
            card.name,
            projectTaskLine(card, state.now),
            onClick = { onOpenTask(card.id) },
            tint = taskKindTone(card.kind),
        )
    }
    ProjectListSection(
        name = ProjectListName.Artifacts,
        title = "Artefatos",
        empty = "Nenhum artefato neste projeto.",
        list = state.artifacts,
        growing = state.growing,
        onShowMore = onShowMore,
        onShowLess = onShowLess,
    ) { artifact ->
        IconLinkRow(
            DocumentIcons.producedGlyph(artifact),
            artifact.name,
            projectArtifactLine(artifact, state.now),
            onClick = { onOpenArtifact(artifact.id) },
        )
    }
    TaskRecordSection(info.createdAt, info.updatedAt, state.now)
}

/** A marca do projeto à esquerda do nome; tocar nela abre a edição de aparência. */
@Composable
private fun Heading(
    project: Project,
    canEditAppearance: Boolean,
    onEditAppearance: () -> Unit,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            modifier =
                Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(
                        enabled = canEditAppearance,
                        role = Role.Button,
                        onClickLabel = "Editar aparência",
                        onClick = onEditAppearance,
                    ).semantics { contentDescription = "Editar aparência" },
            contentAlignment = Alignment.Center,
        ) {
            ProjectMark(project, size = 24.dp)
        }
        Text(
            text = project.name,
            color = MaterialTheme.colorScheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
    }
}

@Composable
private fun EmptyLine(text: String) {
    Text(
        text,
        modifier = Modifier.padding(vertical = 12.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** Seletor de glifo (grade 6 colunas por categoria com busca) e cor específica (8 opções), com prévia ao vivo. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AppearanceForm(
    info: ProjectInfo,
    form: ProjectAppearanceEdit,
    actions: AppearanceActions,
) {
    val project = info.project
    val catalog = LocalProjectMarks.current.catalog
    val preview = info.markPreview(form.glyph, form.color, catalog)
    val dark = LocalBraidDarkTheme.current
    val black = LocalBraidBlackTheme.current
    val previewColor = projectMarkColor(preview, dark, black)
    val enabled = !form.saving
    val cardShape = RoundedCornerShape(8.dp)
    var glyphQuery by rememberSaveable { mutableStateOf("") }
    val filteredSections = remember(catalog, glyphQuery) { catalog?.search(glyphQuery).orEmpty() }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = cardShape,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ProjectMark(preview)
                Text(
                    text = project.name,
                    modifier = Modifier.weight(1f),
                    color = MaterialTheme.colorScheme.onBackground,
                    fontFamily = BraidMonoFont,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                )
                Text(
                    text = projectAppearanceSummary(preview, catalog),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                )
            }
        }

        GroupHeader("Glifo", autoSelected = form.glyph == null, autoLabel = "Automático", enabled = enabled) {
            actions.onSelectGlyph(null)
        }
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = cardShape,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        ) {
            Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                TextBox(
                    value = glyphQuery,
                    onValueChange = { glyphQuery = it },
                    description = "Buscar glifo",
                    placeholder = "Buscar glifo…",
                    singleLine = true,
                    enabled = enabled,
                    capitalization = KeyboardCapitalization.None,
                    minHeight = 40.dp,
                )
                Column(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(max = 280.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (catalog == null || filteredSections.isEmpty()) {
                        Text(
                            text = if (catalog == null) "Os glifos ainda não carregaram." else "Nenhum glifo encontrado.",
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 12.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                        )
                    } else {
                        for ((category, glyphs) in filteredSections) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(
                                    text = category.label,
                                    modifier = Modifier.padding(horizontal = 4.dp),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium,
                                    lineHeight = 14.sp,
                                )
                                for (row in glyphs.chunked(6)) {
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        for (option in row) {
                                            val isSelected = form.glyph == option.id
                                            Box(
                                                modifier =
                                                    Modifier
                                                        .weight(1f)
                                                        .height(40.dp)
                                                        .clip(RoundedCornerShape(5.dp))
                                                        .alpha(if (enabled) 1f else 0.6f)
                                                        .clickable(enabled = enabled, role = Role.Button) {
                                                            actions.onSelectGlyph(option.id)
                                                        }.semantics {
                                                            contentDescription = option.label
                                                            selected = isSelected
                                                        },
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                ProjectGlyphIcon(
                                                    paths = option.paths,
                                                    grid = catalog.grid,
                                                    size = 16.dp,
                                                    color = if (isSelected) previewColor else MaterialTheme.colorScheme.onSurfaceVariant,
                                                )
                                                if (isSelected) {
                                                    Box(
                                                        Modifier
                                                            .align(Alignment.BottomCenter)
                                                            .padding(bottom = 5.dp)
                                                            .width(14.dp)
                                                            .height(2.dp)
                                                            .background(previewColor, CircleShape),
                                                    )
                                                }
                                            }
                                        }
                                        repeat(6 - row.size) {
                                            Spacer(Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        GroupHeader("Cor", autoSelected = form.color == null, autoLabel = "Automática", enabled = enabled) {
            actions.onSelectColor(null)
        }
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = cardShape,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        ) {
            FlowRow(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (option in catalog?.colors.orEmpty()) {
                    val isSelected = form.color == option.id
                    val swatch = projectHueColor(option.hue, dark, black)
                    val selectedBorder =
                        if (isSelected) {
                            Modifier.border(1.dp, MaterialTheme.colorScheme.onBackground, CircleShape)
                        } else {
                            Modifier
                        }
                    Box(
                        modifier =
                            Modifier
                                .size(34.dp)
                                .clip(CircleShape)
                                .then(selectedBorder)
                                .alpha(if (enabled) 1f else 0.6f)
                                .clickable(enabled = enabled, role = Role.Button) { actions.onSelectColor(option.id) }
                                .semantics {
                                    contentDescription = option.label
                                    selected = isSelected
                                },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(Modifier.size(18.dp).background(swatch, CircleShape))
                    }
                }
            }
        }

        form.error?.let {
            Text(
                it,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.error,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BraidPill(text = "Cancelar", onClick = actions.onCancel, enabled = enabled)
            SavePill(form.saving, actions.onSave)
        }
    }
}

@Composable
private fun GroupHeader(
    label: String,
    autoSelected: Boolean,
    autoLabel: String,
    enabled: Boolean,
    onAuto: () -> Unit,
) {
    val tokens = braidTokens()
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            lineHeight = 16.sp,
        )
        Surface(
            onClick = onAuto,
            enabled = enabled,
            shape = RoundedCornerShape(5.dp),
            color = if (autoSelected) tokens.brandSoft else Color.Transparent,
            border = BorderStroke(1.dp, if (autoSelected) tokens.brand else MaterialTheme.colorScheme.outline),
            modifier = Modifier.alpha(if (enabled) 1f else 0.6f),
        ) {
            Text(
                text = autoLabel,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                color = if (autoSelected) tokens.brand else MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
        }
    }
}

/** O campo da descrição na própria tela, com "Cancelar" e "Salvar". */
@Composable
private fun DescriptionForm(
    form: ProjectDescriptionEdit,
    actions: DescriptionActions,
) {
    val focus = remember { FocusRequester() }
    // O campo abre porque a pessoa pediu para escrever.
    LaunchedEffect(Unit) { focus.requestFocus() }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TextBox(
            value = form.draft,
            onValueChange = actions.onChange,
            description = "Descrição do projeto",
            placeholder = "Do que se trata este projeto?",
            singleLine = false,
            enabled = !form.saving,
            capitalization = KeyboardCapitalization.Sentences,
            // Cinco linhas, como o `rows={5}` do web.
            minHeight = 148.dp,
            modifier = Modifier.focusRequester(focus),
        )
        form.error?.let {
            Text(
                it,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.error,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BraidPill(text = "Cancelar", onClick = actions.onCancel, enabled = !form.saving)
            SavePill(form.saving, actions.onSave)
        }
    }
}

/** Uma lista do projeto: as linhas à vista, quantas são ao todo e os botões que a abrem e a recolhem. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> ProjectListSection(
    name: ProjectListName,
    title: String,
    empty: String,
    list: ProjectListView<T>,
    growing: ProjectListName?,
    onShowMore: (ProjectListName) -> Unit,
    onShowLess: (ProjectListName) -> Unit,
    row: @Composable (T) -> Unit,
) {
    Section(title, count = list.total.takeIf { it > 0 }?.toString()) {
        Column {
            if (list.rows.isEmpty()) {
                EmptyLine(empty)
            } else {
                list.rows.forEach {
                    row(it)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                }
            }
            if (list.showMore > 0 || list.expanded) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                    if (list.showMore > 0) {
                        UnderlinedAction(
                            if (growing == name) "Carregando…" else "Mostrar mais ${list.showMore}",
                            onClick = { onShowMore(name) },
                            enabled = growing == null,
                        )
                    }
                    if (list.expanded) {
                        UnderlinedAction("Mostrar menos", onClick = { onShowLess(name) }, enabled = growing == null)
                    }
                }
            }
        }
    }
}
