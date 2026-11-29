package app.braid.mobile.ui.project

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.project.Project
import app.braid.mobile.ui.documents.DocumentIcons
import app.braid.mobile.ui.documents.IconLinkRow
import app.braid.mobile.ui.documents.SavePill
import app.braid.mobile.ui.documents.TextBox
import app.braid.mobile.ui.taskdetail.ClampedText
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.TaskRecordSection
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.taskedit.TaskEditIcons

/**
 * Os detalhes de um projeto (o `ProjectDetailScreen` do web), no molde dos outros detalhes: voltar para a tarefa ou o
 * artefato de onde se veio, a marca com "Projeto" e o nome; a descrição, as tarefas, os artefatos e o Registro.
 */
@Composable
fun ProjectDetailPage(
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenArtifact: (String) -> Unit,
    backDescription: String = "Voltar",
    viewModel: ProjectDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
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
        edit =
            DescriptionActions(
                onStart = viewModel::startEdit,
                onChange = viewModel::changeDraft,
                onCancel = viewModel::cancelEdit,
                onSave = viewModel::save,
            ),
    )
}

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
                if (ready == null || ready.edit != null) {
                    null
                } else {
                    { close ->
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
                    is ProjectDetailUiState.Ready -> Body(state, onOpenTask, onOpenArtifact, onShowMore, onShowLess, edit)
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
    edit: DescriptionActions,
) {
    val info = state.project.info
    Heading(info.project)
    state.notice?.let { NoticeLine(it) }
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
            DocumentIcons.producedGlyph(artifact.type),
            artifact.name,
            projectArtifactLine(artifact, state.now),
            onClick = { onOpenArtifact(artifact.id) },
        )
    }
    TaskRecordSection(info.createdAt, info.updatedAt, state.now)
}

/** A marca do projeto com "Projeto" sobre o nome. */
@Composable
private fun Heading(project: Project) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            ProjectMark(project)
            Text(
                "PROJETO",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                letterSpacing = 0.08.em,
            )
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
