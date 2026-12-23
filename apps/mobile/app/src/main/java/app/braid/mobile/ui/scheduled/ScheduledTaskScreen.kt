package app.braid.mobile.ui.scheduled

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.task.Schedule
import app.braid.mobile.domain.task.ScheduledRun
import app.braid.mobile.domain.task.momentLabel
import app.braid.mobile.domain.task.runDurationLabel
import app.braid.mobile.domain.task.scheduledRunAttemptLabel
import app.braid.mobile.domain.task.scheduledRunStatusName
import app.braid.mobile.domain.task.scheduledTaskStatusName
import app.braid.mobile.domain.timeline.scheduleError
import app.braid.mobile.domain.timeline.scheduleLabel
import app.braid.mobile.ui.chat.ModelSettingsLink
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.taskdetail.ClampedText
import app.braid.mobile.ui.taskdetail.DeleteTaskDialog
import app.braid.mobile.ui.taskdetail.DetailIcons
import app.braid.mobile.ui.taskdetail.FactRow
import app.braid.mobile.ui.taskdetail.FactText
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.taskdetail.TopBar
import app.braid.mobile.ui.taskdetail.UnderlinedAction
import app.braid.mobile.ui.taskedit.ACTIVATION_NOTICE_TEXT
import app.braid.mobile.ui.taskedit.ActivateButton
import app.braid.mobile.ui.taskedit.ActivationFailure
import app.braid.mobile.ui.taskedit.ScheduleFields
import app.braid.mobile.ui.tasks.AgentStatusIcon
import java.time.Instant

private const val DISABLED_ALPHA = 0.6f

/** O detalhe da tarefa agendada: o status, "Executar agora", o agendamento, o que ela pede à IA e as execuções. */
@Composable
fun ScheduledTaskPage(
    onBack: () -> Unit,
    /** Tocar numa execução abre a tela dela (`AgentRunRoute`). */
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    /** O atalho de "Executar agora" recusado pelo uso grátis: a tela de Provedores. */
    onOpenProviders: () -> Unit,
    /** "Editar" do menu: o formulário da tarefa agendada. */
    onEdit: (String) -> Unit,
    /** Excluída: para a lista de tarefas agendadas, porque voltar poderia cair numa execução que foi junto. */
    onDeleted: () -> Unit,
    viewModel: ScheduledTaskViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // A releitura da execução aberta só anda com a tela à vista; voltar a ela relê tudo.
    LifecycleResumeEffect(Unit) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    val deleted = (state as? ScheduledTaskUiState.Content)?.deleted == true
    LaunchedEffect(deleted) { if (deleted) onDeleted() }
    ScheduledTaskScreen(
        state = state,
        onBack = onBack,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onRunNow = viewModel::runNow,
        onActivate = viewModel::activate,
        onOpenRun = onOpenRun,
        onOpenProject = onOpenProject,
        onOpenProviders = onOpenProviders,
        actions =
            ScheduledTaskActions(
                editSchedule = viewModel::editSchedule,
                changeSchedule = viewModel::changeSchedule,
                cancelScheduleEdit = viewModel::cancelScheduleEdit,
                saveSchedule = viewModel::saveSchedule,
                edit = {
                    (state as? ScheduledTaskUiState.Content)?.let {
                        // O formulário grava por cima: o editor aberto aqui ficaria velho.
                        viewModel.cancelScheduleEdit()
                        onEdit(it.id)
                    }
                },
                askDelete = viewModel::askDelete,
                dismissDelete = viewModel::dismissDelete,
                confirmDelete = viewModel::confirmDelete,
                gone = onDeleted,
            ),
    )
}

/** O que o detalhe da tarefa agendada pede para editar e excluir. */
class ScheduledTaskActions(
    val editSchedule: () -> Unit,
    val changeSchedule: ((Schedule) -> Schedule) -> Unit,
    val cancelScheduleEdit: () -> Unit,
    val saveSchedule: () -> Unit,
    val edit: () -> Unit,
    val askDelete: () -> Unit,
    val dismissDelete: () -> Unit,
    val confirmDelete: () -> Unit,
    /** "Voltar" de quando a tarefa já não existe. */
    val gone: () -> Unit,
)

@Composable
fun ScheduledTaskScreen(
    state: ScheduledTaskUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onRunNow: () -> Unit,
    onActivate: () -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenProviders: () -> Unit,
    actions: ScheduledTaskActions,
) {
    val content = state as? ScheduledTaskUiState.Content
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        TopBar(
            onBack = onBack,
            onEdit = if (content != null) actions.edit else null,
            onDelete = if (content != null) actions.askDelete else null,
            title = "TAREFA AGENDADA",
        )
        BraidPullToRefresh(
            refreshing = content?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = content != null,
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
                    ScheduledTaskUiState.Loading -> Message("Carregando tarefa agendada…")
                    ScheduledTaskUiState.Missing -> Message("Tarefa agendada não encontrada.", alert = true)
                    ScheduledTaskUiState.Failed -> {
                        Message("Não foi possível carregar a tarefa agendada. Tente novamente.", alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is ScheduledTaskUiState.Content ->
                        Body(state, onRunNow, onActivate, onOpenRun, onOpenProject, onOpenProviders, actions)
                }
            }
        }
    }
    if (content != null && content.delete.open) {
        DeleteTaskDialog(
            content.name,
            content.delete,
            actions.dismissDelete,
            actions.confirmDelete,
            onGone = actions.gone,
            title = "Excluir tarefa agendada",
            warning = SCHEDULED_DELETE_WARNING,
        )
    }
}

@Composable
private fun Body(
    content: ScheduledTaskUiState.Content,
    onRunNow: () -> Unit,
    onActivate: () -> Unit,
    onOpenRun: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onOpenProviders: () -> Unit,
    actions: ScheduledTaskActions,
) {
    Header(content)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (content.awaitingActivation) {
            Text(ACTIVATION_NOTICE_TEXT, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
            ActivateButton(content.activating, onActivate, Modifier.fillMaxWidth())
        }
        content.activationError?.let { ActivationFailure(it) }
        // Aguardando a ativação, o botão cheio é o "Ativar"; executar agora segue valendo, em contorno.
        RunNowButton(busy = content.busy, outlined = content.awaitingActivation, onClick = onRunNow)
        content.runError?.let { NoticeLine(it) }
        if (content.freeRefused) ModelSettingsLink(onOpenProviders)
    }
    content.pullNotice?.let { NoticeLine(it) }
    content.outdatedNotice?.let { NoticeLine(it) }
    ScheduleSection(content, actions)
    Section("O que executa") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Ação") { FactText("Chamada à IA") }
        }
        if (content.description.isNotEmpty()) ClampedText(content.description) else Message("Sem instrução.")
    }
    RunsSection(content, onOpenRun)
    Section("Informações") {
        Column {
            HorizontalDivider(color = hairlineColor())
            FactRow("Projeto") { ProjectDetailLink(content.project, onOpenProject) }
        }
    }
}

/** O topo: o código do tipo, o título e, embaixo, o estado do agendamento por extenso. */
@Composable
private fun Header(content: ScheduledTaskUiState.Content) {
    val status = scheduledTaskStatusName(content.status)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = content.name,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 24.sp,
            lineHeight = 30.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.02).em,
        )
        Row(
            Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AgentStatusIcon(status = content.status, size = 16.dp, decorative = true)
            Text(status, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
        }
    }
}

/** "Executar agora", na largura da tela; com uma execução aberta ou o pedido em voo, "Executando…" e desligado. */
@Composable
private fun RunNowButton(
    busy: Boolean,
    outlined: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(8.dp)
    val color = if (outlined) scheme.onBackground else scheme.onPrimary
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 44.dp)
            .alpha(if (busy) DISABLED_ALPHA else 1f)
            .then(if (outlined) Modifier.border(1.dp, scheme.outline, shape) else Modifier.background(scheme.primary, shape))
            .clickable(enabled = !busy, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(DetailIcons.play, size = 18.dp, color = color)
        Text(
            if (busy) "Executando…" else "Executar agora",
            color = color,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/** "Agendamento": a regra, as próximas três execuções e o editor, que abre no lugar. */
@Composable
private fun ScheduleSection(
    content: ScheduledTaskUiState.Content,
    actions: ScheduledTaskActions,
) {
    val schedule = content.shownSchedule ?: return
    val edit = content.edit
    Section("Agendamento") {
        ScheduleFacts(schedule, content.nextRuns, awaitingActivation = content.awaitingActivation)
        if (edit == null) {
            UnderlinedAction("Alterar agendamento", onClick = actions.editSchedule)
        } else {
            ScheduleFields(edit.draft, content.editProblem, actions.changeSchedule, enabled = !edit.saving)
            edit.failure?.let { NoticeLine(it) }
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                UnderlinedAction("Cancelar", onClick = actions.cancelScheduleEdit, enabled = !edit.saving)
                UnderlinedAction(
                    "Salvar agendamento",
                    onClick = actions.saveSchedule,
                    enabled = !edit.saving && content.editProblem == null,
                )
            }
        }
    }
}

/**
 * A regra em uma linha e as próximas execuções; um agendamento que não dá para salvar chega sem nenhuma. [awaitingActivation], o que
 * aguarda ativação, não promete próxima execução.
 */
@Composable
internal fun ScheduleFacts(
    schedule: Schedule,
    nextRuns: List<Instant>,
    awaitingActivation: Boolean = false,
) {
    Column {
        HorizontalDivider(color = hairlineColor())
        FactRow("Quando") { FactText(if (scheduleError(schedule) != null) "Agendamento incompleto" else scheduleLabel(schedule)) }
        if (!awaitingActivation) FactRow("Próxima execução") { FactText(nextRuns.firstOrNull()?.let(::momentLabel) ?: "nenhuma") }
        val later = nextRuns.drop(1)
        if (later.isNotEmpty()) {
            FactRow("Depois") {
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    later.forEach {
                        Text(
                            momentLabel(it),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 13.sp,
                            lineHeight = 20.sp,
                        )
                    }
                }
            }
        }
    }
}

/** "Execuções": da mais recente para a mais antiga; tocar abre a tela da execução. */
@Composable
private fun RunsSection(
    content: ScheduledTaskUiState.Content,
    onOpenRun: (String) -> Unit,
) {
    val runs = content.runs
    Section("Execuções", count = runs.size.toString()) {
        when {
            runs.isEmpty() -> Message("Nenhuma execução ainda.")
            else ->
                Column {
                    runs.forEachIndexed { index, run ->
                        if (index > 0) HorizontalDivider(color = hairlineColor())
                        RunRow(run) { onOpenRun(run.id) }
                    }
                }
        }
    }
}

@Composable
private fun RunRow(
    run: ScheduledRun,
    onClick: () -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val status = scheduledRunStatusName(run.status)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        // O status sai por extenso ao lado: o ícone só enfeita.
        AgentStatusIcon(status = run.status, size = 20.dp, decorative = true)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                run.startedAt?.let(::momentLabel) ?: "Sem início",
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Medium,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(status, color = muted, fontSize = 13.sp, lineHeight = 20.sp)
                runDurationLabel(run.startedAt, run.finishedAt)?.let { Text(it, color = muted, fontSize = 13.sp, lineHeight = 20.sp) }
                Text(scheduledRunAttemptLabel(run.attempt), color = muted, fontSize = 13.sp, lineHeight = 20.sp)
            }
        }
    }
}
