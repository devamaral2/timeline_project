package app.braid.mobile.ui.taskedit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.ui.scheduled.ScheduleFacts
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.Section
import app.braid.mobile.ui.tasks.TaskKindMark

private const val INSTRUCTION_LINES = 4

/**
 * O formulário da tarefa agendada, na criação (dentro da tela de nova tarefa) e na edição (a rota própria). Salvar e
 * Descartar saem da tela; [onHumanKind], só na criação, volta ao formulário de tarefa com o que já foi preenchido.
 */
@Composable
fun ScheduledTaskFormPage(
    onLeave: () -> Unit,
    /** A criação abre o detalhe da tarefa nova (S29b); sem isto, ou na edição, sai da tela. */
    onCreated: ((String) -> Unit)? = null,
    onHumanKind: ((TaskKind, NewTaskCarry) -> Unit)? = null,
    viewModel: ScheduledTaskFormViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val done = (state as? ScheduledFormUiState.Form)?.done == true
    val createdId = (state as? ScheduledFormUiState.Form)?.createdId
    LaunchedEffect(done) {
        if (done) {
            if (createdId != null && onCreated != null) onCreated(createdId) else onLeave()
        }
    }
    val form = state as? ScheduledFormUiState.Form
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding(),
    ) {
        EditBar(
            title =
                when {
                    onHumanKind != null -> "Nova tarefa"
                    onCreated != null -> "Nova tarefa agendada"
                    else -> "Editar tarefa agendada"
                },
            onBack = if (form == null) onLeave else null,
        )
        Column(Modifier.padding(horizontal = 20.dp)) {
            when (state) {
                ScheduledFormUiState.Loading -> Message("Carregando tarefa agendada…")
                ScheduledFormUiState.Missing -> Message("Tarefa agendada não encontrada.", alert = true)
                ScheduledFormUiState.NotEditable -> Message("Este agendamento não se edita aqui.")
                ScheduledFormUiState.Failed -> {
                    Message("Não foi possível carregar a tarefa agendada. Tente novamente.", alert = true)
                    BraidPill(text = "Tentar de novo", onClick = viewModel::retry)
                }
                is ScheduledFormUiState.Form -> Unit
            }
        }
        if (form != null) FormBody(form, viewModel, onLeave, onHumanKind)
    }
}

@Composable
private fun ColumnScope.FormBody(
    form: ScheduledFormUiState.Form,
    viewModel: ScheduledTaskFormViewModel,
    onLeave: () -> Unit,
    onHumanKind: ((TaskKind, NewTaskCarry) -> Unit)?,
) {
    Column(
        Modifier
            .weight(1f)
            .verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (onHumanKind == null) {
                TaskKindMark(TaskKind.Cron, brand = true)
            } else {
                KindChoice(TaskKind.Cron, offersScheduled = true, enabled = !form.saving) { kind ->
                    if (kind != TaskKind.Cron) onHumanKind(kind, NewTaskCarry(form.name, form.description, form.project))
                }
            }
            TitleField(form.name, form.nameError, onChange = viewModel::changeName)
        }
        Section("Instrução") {
            FormField(
                value = form.description,
                onChange = viewModel::changeDescription,
                label = "Instrução",
                placeholder = "O que a IA faz a cada execução",
                minLines = INSTRUCTION_LINES,
                invalid = form.descriptionError != null,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            form.descriptionError?.let { ErrorLine(it) }
        }
        Section("Agendamento") {
            ScheduleFields(form.schedule, form.problem, viewModel::changeSchedule, enabled = !form.saving)
            ScheduleFacts(form.schedule, form.nextRuns)
        }
        Section("Informações") {
            Column {
                HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                ProjectRow(form.project, viewModel::openProjectPicker)
            }
        }
        ProjectPickerHost(viewModel.projectPicker)
        form.failure?.let { ErrorLine(it) }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
    Footer(saving = form.saving, onDiscard = onLeave, onSave = viewModel::save)
}

@Composable
private fun ErrorLine(text: String) {
    Text(
        text,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    )
}
