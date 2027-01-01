package app.braid.mobile.ui.projects

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.braidBrand
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.project.CodePlace
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.documents.TextBox
import app.braid.mobile.ui.folders.ChosenFolder
import app.braid.mobile.ui.folders.Fact
import app.braid.mobile.ui.folders.FolderPicker
import app.braid.mobile.ui.folders.FolderPickerController
import app.braid.mobile.ui.folders.FolderPickerState
import app.braid.mobile.ui.folders.actions
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine

/** O que o formulário pede ao ViewModel. */
class NewProjectActions(
    val onName: (String) -> Unit,
    val onDescription: (String) -> Unit,
    val onPlace: (CodePlace) -> Unit,
    val onRepository: (String) -> Unit,
    val onChooseAnother: () -> Unit,
    val onSubmit: () -> Unit,
    val onLinkAgain: () -> Unit,
    val onSignInAgain: () -> Unit,
    val onOpenProject: (String) -> Unit,
)

/**
 * "Novo projeto" (Configurações > Projetos > Novo projeto): o nome, a descrição e onde está o código, como no web (ADR 0103).
 * Criado, os detalhes do projeto tomam o lugar do formulário.
 */
@Composable
fun NewProjectScreen(
    onBack: () -> Unit,
    onOpenProject: (String) -> Unit,
    viewModel: NewProjectViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val picker by viewModel.picker.state.collectAsStateWithLifecycle()
    state.finished?.let { id -> LaunchedEffect(id) { onOpenProject(id) } }
    NewProjectContent(
        state = state,
        picker = picker,
        controller = viewModel.picker,
        onBack = onBack,
        actions =
            NewProjectActions(
                onName = viewModel::typeName,
                onDescription = viewModel::typeDescription,
                onPlace = viewModel::choosePlace,
                onRepository = viewModel::typeRepository,
                onChooseAnother = viewModel::chooseAnotherFolder,
                onSubmit = viewModel::submit,
                onLinkAgain = viewModel::linkAgain,
                onSignInAgain = viewModel::dismissExpired,
                onOpenProject = onOpenProject,
            ),
        onUseFolder = viewModel::useFolder,
    )
}

@Composable
fun NewProjectContent(
    state: NewProjectUiState,
    picker: FolderPickerState,
    controller: FolderPickerController,
    onBack: () -> Unit,
    actions: NewProjectActions,
    onUseFolder: (ChosenFolder) -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .semantics { contentDescription = ProjectsTexts.CREATE },
    ) {
        DetailTopBar(title = ProjectsTexts.TITLE.uppercase(), onBack = onBack, backDescription = ProjectsTexts.BACK_TO_PROJECTS)
        Column(
            Modifier
                .fillMaxSize()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                text = ProjectsTexts.CREATE,
                modifier = Modifier.semantics { heading() },
                color = MaterialTheme.colorScheme.onBackground,
                style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
            )
            val unlinked = state.unlinked
            when {
                state.expired -> {
                    Message(ProjectsTexts.SESSION_EXPIRED, alert = true)
                    EditorialActionButton(label = ProjectsTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onSignInAgain)
                }
                unlinked != null && state.folder != null -> Unlinked(state, unlinked, actions)
                else -> Form(state, picker, controller, actions, onUseFolder)
            }
        }
    }
}

/** O projeto já nasceu e a pasta não foi ligada: dali em diante só se liga a pasta, sem criar outro. */
@Composable
private fun Unlinked(
    state: NewProjectUiState,
    unlinked: UnlinkedProject,
    actions: NewProjectActions,
) {
    val folder = checkNotNull(state.folder)
    NoticeLine("${ProjectsTexts.folderNotLinked(unlinked.project.name)} ${unlinked.reason}".trim())
    Fact(folder.text)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        EditorialActionButton(
            label = if (state.busy) ProjectsTexts.LINKING else ProjectsTexts.LINK_AGAIN,
            enabled = !state.busy,
            tone = ActionTone.PrimarySolid,
            onClick = actions.onLinkAgain,
        )
        EditorialActionButton(label = ProjectsTexts.SEE_PROJECT, enabled = true, onClick = { actions.onOpenProject(unlinked.project.id) })
    }
}

@Composable
private fun Form(
    state: NewProjectUiState,
    picker: FolderPickerState,
    controller: FolderPickerController,
    actions: NewProjectActions,
    onUseFolder: (ChosenFolder) -> Unit,
) {
    val problem = state.problem
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Label(ProjectsTexts.NAME)
        TextBox(
            value = state.name,
            onValueChange = actions.onName,
            description = ProjectsTexts.NAME,
            placeholder = "",
            singleLine = true,
            enabled = !state.busy,
            capitalization = KeyboardCapitalization.None,
            modifier = fieldProblem(problem, NewProjectField.Name),
        )
        FieldProblem(problem, NewProjectField.Name)
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Label(ProjectsTexts.DESCRIPTION)
        TextBox(
            value = state.description,
            onValueChange = actions.onDescription,
            description = ProjectsTexts.DESCRIPTION,
            placeholder = ProjectsTexts.DESCRIPTION_PLACEHOLDER,
            singleLine = false,
            enabled = !state.busy,
            capitalization = KeyboardCapitalization.Sentences,
            // Quatro linhas, como o `rows={4}` do web.
            minHeight = 124.dp,
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Label(ProjectsTexts.CODE)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            for (option in CodePlace.entries) {
                Choice(option.label, selected = state.place == option, enabled = !state.busy, modifier = Modifier.weight(1f)) {
                    actions.onPlace(option)
                }
            }
        }
        when (state.place) {
            CodePlace.Github -> {
                Label(ProjectsTexts.REPOSITORY)
                TextBox(
                    value = state.repository,
                    onValueChange = actions.onRepository,
                    description = ProjectsTexts.REPOSITORY,
                    placeholder = ProjectsTexts.REPOSITORY_PLACEHOLDER,
                    singleLine = true,
                    enabled = !state.busy,
                    capitalization = KeyboardCapitalization.None,
                    modifier = fieldProblem(problem, NewProjectField.Repository),
                )
                if (problem?.field ==
                    NewProjectField.Repository
                ) {
                    FieldProblem(problem, NewProjectField.Repository)
                } else {
                    Fact(ProjectsTexts.REPOSITORY_HINT)
                }
            }
            CodePlace.None -> Fact(ProjectsTexts.CODE_NONE_HINT)
            CodePlace.Folder -> {
                val chosen = state.folder
                if (chosen != null) {
                    Text(
                        chosen.text,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.onBackground,
                        fontSize = 15.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    EditorialActionButton(label = FolderTexts.CHOOSE_ANOTHER, enabled = !state.busy, onClick = actions.onChooseAnother)
                } else {
                    FolderPicker(picker, controller.actions(), busy = state.busy, onUse = onUseFolder)
                }
                // Entrar numa pasta responde ao "Escolha uma pasta" que estava à vista.
                if (picker.here() == null) FieldProblem(problem, NewProjectField.Folder)
            }
        }
    }
    FieldProblem(problem, NewProjectField.Form)
    EditorialActionButton(
        label = if (state.busy) ProjectsTexts.SUBMITTING else ProjectsTexts.SUBMIT,
        enabled = !state.busy,
        tone = ActionTone.PrimarySolid,
        onClick = actions.onSubmit,
    )
}

/** Um dos três lugares do código, como um botão de rádio. */
@Composable
private fun Choice(
    label: String,
    selected: Boolean,
    enabled: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(14.dp)
    val scheme = MaterialTheme.colorScheme
    Row(
        modifier
            .heightIn(min = 48.dp)
            .background(if (selected) scheme.surfaceVariant else Color.Transparent, shape)
            .border(1.dp, if (selected) braidBrand() else scheme.outline, shape)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            color = if (selected) braidBrand() else scheme.onSurfaceVariant,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.Medium,
        )
    }
}

@Composable
private fun Label(text: String) {
    Text(
        text,
        modifier = Modifier.semantics { heading() },
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.SemiBold,
    )
}

/** O campo sabe do problema dele para o leitor de tela. */
private fun fieldProblem(
    problem: NewProjectProblem?,
    field: NewProjectField,
): Modifier = if (problem?.field == field) Modifier.semantics { error(problem.text) } else Modifier

@Composable
private fun FieldProblem(
    problem: NewProjectProblem?,
    field: NewProjectField,
) {
    if (problem?.field == field) NoticeLine(problem.text)
}
