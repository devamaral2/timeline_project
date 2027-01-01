package app.braid.mobile.ui.project

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.project.ProjectComputer
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.project.githubPage
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.documents.TextBox
import app.braid.mobile.ui.folders.ChosenFolder
import app.braid.mobile.ui.folders.Fact
import app.braid.mobile.ui.folders.FolderPicker
import app.braid.mobile.ui.folders.FolderPickerActions
import app.braid.mobile.ui.folders.FolderPickerState
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.providers.ConfirmRemoveDialog
import app.braid.mobile.ui.providers.ConfirmRemoveTexts
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section

/** O que a seção "Código" pede ao [ProjectCodeController] e à navegação. */
class CodeActions(
    val onEditRepository: () -> Unit,
    val onTypeRepository: (String) -> Unit,
    val onSubmitRepository: () -> Unit,
    val onCancelRepository: () -> Unit,
    val onRemoveRepository: () -> Unit,
    val onToggleAutonomy: () -> Unit,
    val onRetryAutonomy: () -> Unit,
    val onConfirmWarning: () -> Unit,
    val onCancelWarning: () -> Unit,
    val onOpenProviders: () -> Unit,
    val onPickFolder: () -> Unit,
    val onClosePicking: () -> Unit,
    val onUseFolder: (ChosenFolder) -> Unit,
    val onConfirmReplace: () -> Unit,
    val onCancelReplace: () -> Unit,
    val picker: FolderPickerActions,
)

/** O estado da seção "Código": o do controlador e o da escolha da pasta. */
class CodeView(
    val state: ProjectCodeState,
    val picker: FolderPickerState,
)

/**
 * "Código" nos detalhes do projeto (ADR 0103), entre a descrição e as tarefas, como o `ProjectCodeSection.tsx` do web: o repositório
 * do GitHub e os computadores em que o projeto tem uma pasta. Ligar o repositório é só um dado: deixar o agente escrever nele sem
 * perguntar é a chave ao lado (ADR 0095), que nasce desligada.
 */
@Composable
internal fun ProjectCodeSection(
    projectId: String,
    projectName: String,
    repository: String?,
    computers: List<ProjectComputer>,
    view: CodeView,
    actions: CodeActions,
) {
    Section(ProjectsTexts.CODE_TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
            RepositoryCode(repository, view.state, actions)
            FolderCode(projectId, computers, view, actions)
        }
    }
    view.state.warning?.let { warning ->
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = RepositoryTexts.confirmTitle(checkNotNull(repository)),
                    warning =
                        when (warning) {
                            RepositoryWarning.Public -> RepositoryTexts.PUBLIC_WARNING
                            RepositoryWarning.Unknown -> RepositoryTexts.UNKNOWN_WARNING
                        },
                    confirm = RepositoryTexts.CONFIRM,
                    busy = RepositoryTexts.BUSY,
                    failed = RepositoryTexts.AUTONOMY_FAILED,
                    cancel = RepositoryTexts.CANCEL,
                ),
            busy = view.state.autonomyBusy,
            failed = view.state.autonomyProblem,
            reduced = rememberPickerReducedMotion(),
            onConfirm = actions.onConfirmWarning,
            onCancel = actions.onCancelWarning,
        )
    }
    view.state.replacing?.let {
        ConfirmRemoveDialog(
            texts =
                ConfirmRemoveTexts(
                    title = FolderTexts.replaceTitle(projectName),
                    warning = FolderTexts.REPLACE_HINT,
                    confirm = FolderTexts.REPLACE,
                    busy = FolderTexts.REPLACING,
                    failed = FolderTexts.FAILED,
                    cancel = FolderTexts.CANCEL,
                ),
            busy = view.state.folderBusy,
            failed = false,
            reduced = rememberPickerReducedMotion(),
            onConfirm = actions.onConfirmReplace,
            onCancel = actions.onCancelReplace,
        )
    }
}

@Composable
private fun RepositoryCode(
    repository: String?,
    state: ProjectCodeState,
    actions: CodeActions,
) {
    val scheme = MaterialTheme.colorScheme
    val draft = state.repositoryDraft
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (draft != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                SvgIcon(SettingsIcons.gitBranch, size = 17.dp, color = scheme.onSurfaceVariant)
                Text(
                    ProjectsTexts.REPOSITORY,
                    color = scheme.onBackground,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            TextBox(
                value = draft,
                onValueChange = actions.onTypeRepository,
                description = ProjectsTexts.REPOSITORY,
                placeholder = ProjectsTexts.REPOSITORY_PLACEHOLDER,
                singleLine = true,
                enabled = !state.repositoryBusy,
                capitalization = KeyboardCapitalization.None,
                modifier = state.repositoryProblem?.let { problem -> Modifier.semantics { error(problem) } } ?: Modifier,
            )
            state.repositoryProblem?.let { NoticeLine(it) }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                EditorialActionButton(
                    label = if (state.repositoryBusy) ProjectsTexts.SAVING else ProjectsTexts.SAVE,
                    enabled = !state.repositoryBusy,
                    tone = ActionTone.PrimarySolid,
                    onClick = actions.onSubmitRepository,
                )
                EditorialActionButton(label = ProjectsTexts.CANCEL, enabled = !state.repositoryBusy, onClick = actions.onCancelRepository)
            }
            return@Column
        }
        if (repository != null) RepositoryLink(repository) else Fact(ProjectsTexts.REPOSITORY_NONE)
        if (repository != null) Autonomy(state, actions)
        state.repositoryProblem?.let { NoticeLine(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            EditorialActionButton(
                label = if (repository != null) ProjectsTexts.REPOSITORY_CHANGE else ProjectsTexts.REPOSITORY_ADD,
                enabled = !state.repositoryBusy && !state.autonomyBusy,
                onClick = actions.onEditRepository,
            )
            if (repository != null) {
                EditorialActionButton(
                    label = ProjectsTexts.REPOSITORY_REMOVE,
                    enabled = !state.repositoryBusy && !state.autonomyBusy,
                    tone = ActionTone.Danger,
                    onClick = actions.onRemoveRepository,
                )
            }
        }
    }
}

/** O repositório é o endereço da página dele no GitHub. */
@Composable
private fun RepositoryLink(repository: String) {
    val uri = LocalUriHandler.current
    Text(
        text = repository,
        modifier =
            Modifier
                .defaultMinSize(minHeight = 44.dp)
                .clickable(role = Role.Button) { uri.openUri(githubPage(repository)) }
                .semantics { contentDescription = ProjectsTexts.repositoryOpen(repository) }
                .padding(vertical = 10.dp),
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Medium,
        textDecoration = TextDecoration.Underline,
    )
}

/** A chave "O agente trabalha sozinho neste repositório". O público, ou o que não deu para conferir, só entra depois do aviso. */
@Composable
private fun Autonomy(
    state: ProjectCodeState,
    actions: CodeActions,
) {
    val scheme = MaterialTheme.colorScheme
    val autonomy = state.autonomy
    if (autonomy == AutonomyState.Unknown) {
        NoticeLine(RepositoryTexts.AUTONOMY_UNKNOWN)
        EditorialActionButton(label = ProjectsTexts.RETRY, enabled = true, onClick = actions.onRetryAutonomy)
        return
    }
    val chosen = (autonomy as? AutonomyState.Ready)?.chosen
    Switch(
        label = RepositoryTexts.AUTONOMOUS,
        on = chosen != null,
        enabled = autonomy is AutonomyState.Ready && !state.autonomyBusy && !state.repositoryBusy,
        onToggle = actions.onToggleAutonomy,
    )
    Fact(RepositoryTexts.INTRO)
    if (chosen != null) {
        when (chosen.isPublic) {
            true -> Text(RepositoryTexts.PUBLIC_ROW, color = scheme.error, fontSize = 13.sp, lineHeight = 19.sp)
            null -> Fact(RepositoryTexts.UNKNOWN_ROW)
            false -> Unit
        }
        Fact(RepositoryTexts.ADVICE)
        EditorialActionButton(label = RepositoryTexts.OPEN_PROVIDERS, enabled = true, onClick = actions.onOpenProviders)
    }
    if (state.autonomyProblem && state.warning == null) NoticeLine(RepositoryTexts.AUTONOMY_FAILED)
}

/** Uma chave que liga e desliga, com o estado dito ao leitor de tela; a trilha fica `primary` ligada e `outlineVariant` desligada. */
@Composable
private fun Switch(
    label: String,
    on: Boolean,
    enabled: Boolean,
    onToggle: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .alpha(if (enabled) 1f else 0.6f)
            .toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = { onToggle() }),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            modifier = Modifier.weight(1f),
            color = scheme.onBackground,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
        )
        Box(
            Modifier
                .size(40.dp, 24.dp)
                .clip(CircleShape)
                .background(if (on) scheme.primary else scheme.outlineVariant)
                .padding(3.dp),
            contentAlignment = if (on) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
            Box(Modifier.size(18.dp).background(scheme.surface, CircleShape))
        }
    }
}

@Composable
private fun FolderCode(
    projectId: String,
    computers: List<ProjectComputer>,
    view: CodeView,
    actions: CodeActions,
) {
    val state = view.state
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (computers.isEmpty()) {
            Fact(ProjectsTexts.FOLDER_NONE)
        } else {
            computers.forEach { computer ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    SvgIcon(SettingsIcons.folder, size = 16.dp, color = braidTokens().brand)
                    Text(
                        ProjectsTexts.folderOn(computer.name),
                        color = scheme.onBackground,
                        fontSize = 15.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }
        }
        state.linked?.let { Fact(it) }
        if (state.picking) {
            FolderPicker(view.picker, actions.picker, busy = state.folderBusy, onUse = actions.onUseFolder, projectId = projectId) {
                state.folderProblem?.let { NoticeLine(it) }
            }
            EditorialActionButton(label = ProjectsTexts.CANCEL, enabled = !state.folderBusy, onClick = actions.onClosePicking)
        } else {
            state.folderProblem?.let { NoticeLine(it) }
            EditorialActionButton(
                label = if (computers.isEmpty()) ProjectsTexts.FOLDER_CHOOSE else ProjectsTexts.FOLDER_CHANGE,
                enabled = true,
                onClick = actions.onPickFolder,
            )
        }
    }
}
