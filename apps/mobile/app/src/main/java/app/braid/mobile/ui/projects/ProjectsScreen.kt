package app.braid.mobile.ui.projects

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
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
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.externalrepositories.GrantRow
import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.domain.externalrepositories.permissionDay
import app.braid.mobile.domain.project.ProjectSummary
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.project.projectCodeText
import app.braid.mobile.domain.project.projectSummaryLine
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.folders.Fact
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import java.time.ZoneId

/** O que a tela pede ao ViewModel e à navegação. */
class ProjectsActions(
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
    val onRetryGrants: () -> Unit,
    val onNewProject: () -> Unit,
    val onOpenProject: (String) -> Unit,
    val onRemove: (GrantRow) -> Unit,
)

/**
 * "Projetos" (Configurações > Projetos): os projetos, o projeto novo e o que o agente faz no GitHub sem perguntar, como no web
 * (ADR 0103). Ao voltar dos detalhes de um projeto, lê de novo.
 */
@Composable
fun ProjectsScreen(
    onBack: () -> Unit,
    onNewProject: () -> Unit,
    onOpenProject: (String) -> Unit,
    viewModel: ProjectsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    ProjectsContent(
        state = state,
        onBack = onBack,
        actions =
            ProjectsActions(
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
                onRetryGrants = viewModel::retryGrants,
                onNewProject = onNewProject,
                onOpenProject = onOpenProject,
                onRemove = viewModel::remove,
            ),
    )
}

@Composable
fun ProjectsContent(
    state: ProjectsUiState,
    onBack: () -> Unit,
    actions: ProjectsActions,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .semantics { contentDescription = ProjectsTexts.TITLE },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase == ProjectsPhase.Ready || state.phase == ProjectsPhase.Failed,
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
                    ProjectsPhase.Loading -> Message(ProjectsTexts.LOADING)
                    ProjectsPhase.Expired -> {
                        Message(ProjectsTexts.SESSION_EXPIRED, alert = true)
                        EditorialActionButton(label = ProjectsTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onRetry)
                    }
                    ProjectsPhase.Failed -> {
                        Message(ProjectsTexts.LOAD_FAILED, alert = true)
                        EditorialActionButton(label = ProjectsTexts.RETRY, enabled = true, onClick = actions.onRetry)
                    }
                    ProjectsPhase.Ready -> {
                        if (state.stale) NoticeLine(ProjectsTexts.LOAD_FAILED)
                        EditorialActionButton(
                            label = ProjectsTexts.CREATE,
                            enabled = true,
                            tone = ActionTone.PrimarySolid,
                            onClick = actions.onNewProject,
                        )
                        Projects(state.projects, actions.onOpenProject)
                        if (state.showGrants) Grants(state, actions)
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
            text = ProjectsTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = ProjectsTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(ProjectsTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** Só para o leitor de tela: a permissão que acabou de sair. */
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
private fun Projects(
    projects: List<ProjectSummary>,
    onOpen: (String) -> Unit,
) {
    Section(ProjectsTexts.LIST, count = projects.size.toString()) {
        Column {
            HorizontalDivider(color = hairlineColor())
            projects.forEach { summary ->
                key(summary.project.id) {
                    ProjectRow(summary, onOpen = { onOpen(summary.project.id) })
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

@Composable
private fun ProjectRow(
    summary: ProjectSummary,
    onOpen: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val line = projectSummaryLine(summary.description)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ProjectMark(summary.project, size = 20.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(summary.project.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
            if (line.isNotEmpty()) Fact(line)
            Fact(projectCodeText(summary.repository, summary.computers))
        }
        SvgIcon(
            BraidIcons.chevronRight,
            size = 16.dp,
            color = scheme.onSurfaceVariant,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

/** Tudo o que o agente faz no GitHub sem perguntar, numa lista só, com "Remover" em cada linha, que sai sem confirmação, como no web. */
@Composable
private fun Grants(
    state: ProjectsUiState,
    actions: ProjectsActions,
) {
    val rows = state.grants?.rows.orEmpty()
    val zone = ZoneId.systemDefault()
    Section(RepositoryTexts.PERMISSIONS_TITLE, count = rows.size.takeIf { it > 0 }?.toString()) {
        if (state.grantsFailed) {
            NoticeLine(RepositoryTexts.PERMISSIONS_FAILED)
            EditorialActionButton(label = ProjectsTexts.RETRY, enabled = true, onClick = actions.onRetryGrants)
        }
        state.grantProblem?.let { NoticeLine(it) }
        if (rows.isNotEmpty()) {
            Fact(RepositoryTexts.PERMISSIONS_INTRO)
            Column {
                HorizontalDivider(color = hairlineColor())
                rows.forEach { row ->
                    key(row.key) {
                        GrantLine(row, zone, removing = state.removing == row.key, onRemove = { actions.onRemove(row) })
                        HorizontalDivider(color = hairlineColor())
                    }
                }
            }
        }
    }
}

@Composable
private fun GrantLine(
    row: GrantRow,
    zone: ZoneId,
    removing: Boolean,
    onRemove: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(row.action, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
            Fact("${row.repository} · ${RepositoryTexts.since(permissionDay(row.createdAt, zone))}")
            when (row.isPublic) {
                true -> Text(RepositoryTexts.PUBLIC_ROW, color = scheme.error, fontSize = 13.sp, lineHeight = 19.sp)
                null -> Fact(RepositoryTexts.UNKNOWN_ROW)
                false -> Unit
            }
            if (row.stillChosen) Fact(RepositoryTexts.STILL_CHOSEN)
        }
        EditorialActionButton(
            label = RepositoryTexts.REMOVE,
            enabled = !removing,
            tone = ActionTone.Danger,
            description = RepositoryTexts.removeLabel(row.action, row.repository),
            onClick = onRemove,
        )
    }
}
