package app.braid.mobile.ui.agents

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.ReadableFile
import app.braid.mobile.domain.agents.SKILL_MAIN_FILE
import app.braid.mobile.domain.agents.SkillText
import app.braid.mobile.domain.agents.SkillTextField
import app.braid.mobile.domain.agents.skillFileText
import app.braid.mobile.domain.agents.skillText
import app.braid.mobile.ui.documents.MarkdownImages

/**
 * "Criar skill" (ADR 0110), por cima da ficha: o nome, quando usar e o passo a passo viram o `SKILL.md`. Também edita e
 * remove uma criada.
 */
@Composable
internal fun SkillWriterPanel(
    writer: SkillWriter,
    /** `null` enquanto o texto da skill em edição não chega. */
    text: SkillText?,
    viewModel: AgentFormViewModel,
    wide: Boolean,
    reduced: Boolean,
) {
    val creating = writer.skill == null
    // As recusas já atendidas: ver o arquivo pronto e voltar, ou girar a tela, não rouba o foco de novo.
    val seen = rememberSaveable { mutableIntStateOf(writer.refusals) }
    SheetPanel(
        if (creating) AgentTexts.CREATE_SKILL else AgentTexts.EDIT_SKILL,
        viewModel::closeWriter,
        wide,
        reduced,
        closeLabel = if (writer.ready) AgentTexts.BACK_TO_SKILL else AgentTexts.INSTALL_CLOSE,
        action = {
            if (writer.ready || !text?.instructions.isNullOrBlank()) {
                PanelAction(if (writer.ready) AgentTexts.EDIT else AgentTexts.READY_SKILL, viewModel::toggleReadySkill)
            }
        },
    ) {
        when {
            writer.failed || text == null -> Opening(writer.failed, viewModel::retrySkill)
            writer.ready -> Ready(text)
            else -> Fields(writer, text, seen, viewModel)
        }
        val label =
            when {
                writer.busy == AgentBusy.Saving -> if (creating) AgentTexts.CREATING else AgentTexts.SAVING
                creating -> AgentTexts.CREATE_SKILL
                else -> AgentTexts.SUBMIT_EDIT
            }
        SubmitBar(label, writer.errors[SkillTextField.Form], busy = writer.busy != null || text == null, viewModel::saveSkill)
    }
}

@Composable
private fun ColumnScope.Opening(
    failed: Boolean,
    onRetry: () -> Unit,
) {
    Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp)) {
        if (failed) {
            FieldError(AgentTexts.SKILL_OPEN_FAILED)
            Spacer(Modifier.height(12.dp))
            ActionButton(AgentTexts.RETRY, busy = false, onClick = onRetry)
        } else {
            Text(
                AgentTexts.FILES_LOADING,
                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = SmallText,
            )
        }
    }
}

/** O arquivo como o agente o recebe, formatado. */
@Composable
private fun ColumnScope.Ready(text: SkillText) {
    val parts = remember(text) { partsOf(ReadableFile(SKILL_MAIN_FILE, skillFileText(skillText(text))), raw = false) }
    MarkdownImages {
        // Cada parte já traz 14 dp dos lados; com 6 ela fica alinhada ao título.
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(start = 6.dp, end = 6.dp, top = 4.dp, bottom = 24.dp),
        ) {
            itemsIndexed(parts) { index, part -> FilePartView(part, first = index == 0) }
        }
    }
}

@Composable
private fun ColumnScope.Fields(
    writer: SkillWriter,
    text: SkillText,
    seen: MutableIntState,
    viewModel: AgentFormViewModel,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val nameFocus = remember { FocusRequester() }
    val descriptionFocus = remember { FocusRequester() }
    val instructionsFocus = remember { FocusRequester() }
    // Uma recusa com o arquivo pronto à vista traz os campos de volta, e o foco vai ao primeiro com erro.
    LaunchedEffect(writer.refusals) {
        if (writer.refusals == seen.intValue) return@LaunchedEffect
        seen.intValue = writer.refusals
        when (SkillTextField.entries.firstOrNull { it in writer.errors }) {
            SkillTextField.Name -> nameFocus.requestFocus()
            SkillTextField.Description -> descriptionFocus.requestFocus()
            SkillTextField.Instructions -> instructionsFocus.requestFocus()
            SkillTextField.Form, null -> Unit
        }
    }
    Column(
        Modifier
            .weight(1f)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(top = 4.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        if (writer.skill != null) Padded { Text(AgentTexts.EDIT_SKILL_HELP, color = muted, style = SmallText) }
        Padded {
            Label(AgentTexts.NAME)
            FormField(
                value = text.name,
                onChange = viewModel::setSkillName,
                label = AgentTexts.NAME,
                placeholder = AgentTexts.SKILL_NAME_PLACEHOLDER,
                error = writer.errors[SkillTextField.Name],
                modifier = Modifier.padding(top = 8.dp).fillMaxWidth().focusRequester(nameFocus),
                singleLine = true,
                mono = true,
                keyboard = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next),
            )
            FieldError(writer.errors[SkillTextField.Name])
        }
        Padded {
            Label(AgentTexts.SKILL_DESCRIPTION)
            Text(AgentTexts.SKILL_DESCRIPTION_HELP, Modifier.padding(top = 2.dp), color = muted, style = SmallText)
            FormField(
                value = text.description,
                onChange = viewModel::setSkillDescription,
                label = AgentTexts.SKILL_DESCRIPTION,
                placeholder = AgentTexts.SKILL_DESCRIPTION_PLACEHOLDER,
                error = writer.errors[SkillTextField.Description],
                modifier = Modifier.padding(top = 8.dp).fillMaxWidth().focusRequester(descriptionFocus),
            )
            FieldError(writer.errors[SkillTextField.Description])
        }
        Padded {
            Label(AgentTexts.SKILL_INSTRUCTIONS)
            Text(AgentTexts.SKILL_INSTRUCTIONS_HELP, Modifier.padding(top = 2.dp), color = muted, style = SmallText)
            FormField(
                value = text.instructions,
                onChange = viewModel::setSkillInstructions,
                label = AgentTexts.SKILL_INSTRUCTIONS,
                placeholder = AgentTexts.SKILL_INSTRUCTIONS_PLACEHOLDER,
                error = writer.errors[SkillTextField.Instructions],
                modifier = Modifier.padding(top = 8.dp).fillMaxWidth().focusRequester(instructionsFocus),
                mono = true,
                minHeight = 192.dp,
            )
            FieldError(writer.errors[SkillTextField.Instructions])
        }
        writer.skill?.let { Remove(it, writer, viewModel) }
    }
}

@Composable
private fun Remove(
    skill: InstalledSkill,
    writer: SkillWriter,
    viewModel: AgentFormViewModel,
) {
    if (writer.confirming) {
        val view = remember { BringIntoViewRequester() }
        // A pergunta é mais alta que o botão, no pé da ficha: um quadro depois, já medida, ela sobe inteira.
        LaunchedEffect(Unit) {
            withFrameNanos {}
            view.bringIntoView()
        }
        Column(Modifier.bringIntoViewRequester(view)) {
            Padded {
                RemoveSkillQuestion(
                    "${AgentTexts.removeSkillTitle(skill.name)} ${AgentTexts.REMOVE_SKILL_WARNING}",
                    busy = writer.busy != null,
                    removing = writer.busy == AgentBusy.Removing,
                    onCancel = { viewModel.askRemoveWritten(false) },
                    onRemove = viewModel::removeWritten,
                )
            }
        }
    } else {
        RemoveRow(AgentTexts.REMOVE_SKILL) { viewModel.askRemoveWritten(true) }
    }
}
