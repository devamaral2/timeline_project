package app.braid.mobile.ui.agents

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agents.AgentDraft
import app.braid.mobile.domain.agents.AgentField
import app.braid.mobile.domain.agents.AgentPermission
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.FeatureGroup
import app.braid.mobile.domain.agents.FeatureGroupState
import app.braid.mobile.domain.agents.FeatureItem
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.featureSections
import app.braid.mobile.domain.agents.permissionsOf
import app.braid.mobile.domain.agents.programItems
import app.braid.mobile.domain.agents.showsPrograms

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** As cinco permissões do agente (ADR 0102): cada uma liga e desliga, de uma vez, os recursos dela. */
@Composable
internal fun AgentPermissions(
    draft: AgentDraft,
    reduced: Boolean,
    onChange: (AgentPermission, Boolean) -> Unit,
) {
    val outline = MaterialTheme.colorScheme.outline
    val lit = permissionsOf(draft)
    Column(
        Modifier
            .padding(top = 8.dp)
            .fillMaxWidth()
            .border(1.dp, outline, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp),
    ) {
        for (permission in AgentPermission.entries) {
            if (permission.ordinal > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(outline))
            val item = FeatureItem(permission.code, permission.label, permission.hint, permission in lit, installed = false)
            FeatureSwitch(item, reduced, Modifier.fillMaxWidth()) { on -> onChange(permission, on) }
        }
    }
}

/**
 * O que o acesso oferece, numa seção por tipo (ADR 0098): as instruções, as ferramentas, os MCPs, as skills e os comandos. Dentro
 * delas, grupos que abrem, com um interruptor para cada recurso (ADR 0096).
 */
@Composable
internal fun AgentFeatures(
    form: AgentForm,
    skills: List<InstalledSkill>,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
    programFocus: FocusRequester,
) {
    Section(AgentTexts.INSTRUCTIONS_TITLE, AgentTexts.INSTRUCTIONS_HINT) { AgentFileRow(viewModel::openAgentFile) }
    for ((section, groups) in featureSections(form.draft, skills)) {
        Section(section.title, section.hint) {
            groups.forEachIndexed { index, state ->
                if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outline))
                val open = state.group in form.openGroups
                GroupHead(state, open) { viewModel.toggleGroup(state.group) }
                if (open) GroupItems(state, form, viewModel, reduced, programFocus)
            }
        }
    }
}

@Composable
private fun Section(
    title: String,
    hint: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.padding(top = 24.dp).fillMaxWidth()) {
        Text(
            title,
            Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = SmallText,
            fontWeight = FontWeight.SemiBold,
        )
        Text(hint, Modifier.padding(top = 2.dp, bottom = 8.dp), color = scheme.onSurfaceVariant, style = SmallText)
        Column(Modifier.fillMaxWidth().clip(shape).border(1.dp, scheme.outline, shape), content = content)
    }
}

@Composable
private fun AgentFileRow(onClick: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(BraidIcons.fileText, size = 18.dp, color = scheme.onSurfaceVariant)
        Text(
            AgentTexts.OPEN_AGENT_FILE,
            Modifier.weight(1f),
            color = scheme.onBackground,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Medium,
        )
        SvgIcon(BraidIcons.chevronRight, size = 18.dp, color = scheme.onSurfaceVariant)
    }
}

@Composable
private fun GroupHead(
    state: FeatureGroupState,
    open: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { stateDescription = if (open) "Aberto" else "Fechado" }
            .padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            state.group.label,
            Modifier.weight(1f),
            color = scheme.onBackground,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Medium,
        )
        Text(state.count, color = scheme.onSurfaceVariant, style = SmallText)
        SvgIcon(if (open) BraidIcons.chevronUp else BraidIcons.chevronDown, size = 18.dp, color = scheme.onSurfaceVariant)
    }
}

@Composable
private fun GroupItems(
    state: FeatureGroupState,
    form: AgentForm,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
    programFocus: FocusRequester,
) {
    val hairline = braidTokens().hairline
    Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp)) {
        for (item in state.items) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(hairline))
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                FeatureSwitch(item, reduced, Modifier.weight(1f)) { on -> viewModel.setItems(listOf(item), on) }
                if (state.group == FeatureGroup.Skills) {
                    RoundButton(AgentTexts.readSkillFiles(item.label), { viewModel.openSkillFiles(item) }, Modifier.offset(x = 10.dp)) {
                        SvgIcon(BraidIcons.folderOpen, size = 20.dp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
        if (state.items.size > 1) {
            TextButton(if (state.allOn) AgentTexts.TURN_ALL_OFF else AgentTexts.TURN_ALL_ON) {
                viewModel.setItems(state.items, !state.allOn)
            }
        }
        if (state.group == FeatureGroup.Skills) {
            Box(
                Modifier
                    .padding(top = 4.dp)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(hairline),
            )
            InstallSkill(viewModel::openInstaller)
        }
        if (state.group == FeatureGroup.Computer && showsPrograms(form.draft)) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(hairline))
            Programs(form, viewModel, programFocus)
        }
    }
}

@Composable
private fun SmallNotice(text: String) {
    Text(text, Modifier.padding(top = 4.dp, bottom = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = SmallText)
}

@Composable
private fun TextButton(
    label: String,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(label, color = MaterialTheme.colorScheme.onBackground, style = SmallText, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun InstallSkill(onClick: () -> Unit) {
    val color = MaterialTheme.colorScheme.onBackground
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(BraidIcons.plus, size = 18.dp, color = color)
        Text(AgentTexts.INSTALL_SKILL, color = color, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun FeatureSwitch(
    item: FeatureItem,
    reduced: Boolean,
    modifier: Modifier,
    onChange: (Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val track by animateColorAsState(
        if (item.on) scheme.onBackground else scheme.outlineVariant,
        if (reduced) snap() else tween(Motion.DURATION_FAST_MS),
        label = "feature-track",
    )
    val knob by animateDpAsState(
        if (item.on) 21.dp else 3.dp,
        if (reduced) snap() else tween(Motion.SHEET_TOGGLE_MS, easing = EaseOut),
        label = "feature-knob",
    )
    Row(
        modifier
            .heightIn(min = 56.dp)
            .toggleable(value = item.on, role = Role.Switch, onValueChange = onChange)
            .padding(vertical = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(item.label, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.Medium)
            Text(
                item.hint,
                color = scheme.onSurfaceVariant,
                style = SmallText,
                maxLines = if (item.installed) SKILL_HINT_LINES else Int.MAX_VALUE,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Box(Modifier.size(44.dp, 26.dp).background(track, RoundedCornerShape(13.dp))) {
            Box(Modifier.offset(x = knob, y = 3.dp).size(20.dp).background(scheme.surface, CircleShape))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Programs(
    form: AgentForm,
    viewModel: AgentFormViewModel,
    programFocus: FocusRequester,
) {
    val scheme = MaterialTheme.colorScheme
    val programs = form.draft.programs
    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Text(AgentTexts.PROGRAMS, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.Medium)
        Column(Modifier.selectableGroup()) {
            for (any in listOf(true, false)) {
                val on = any == (programs == null)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 44.dp)
                        .selectable(selected = on, role = Role.RadioButton) { viewModel.setAnyProgram(any) },
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = on, onClick = null)
                    Text(
                        if (any) AgentTexts.ANY_PROGRAM else AgentTexts.CHOSEN_PROGRAMS,
                        color = scheme.onBackground,
                        fontSize = 15.sp,
                        lineHeight = 21.sp,
                    )
                }
            }
        }
        if (programs == null) return@Column
        FlowRow(
            Modifier.padding(top = 4.dp, bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for ((name, on) in programItems(programs)) ProgramChip(name, on) { viewModel.setProgram(name, it) }
        }
        if (programs.isEmpty()) SmallNotice(AgentTexts.NO_PROGRAMS)
        Label(AgentTexts.ADD_PROGRAM)
        val error = form.errors[AgentField.Program]
        Row(Modifier.padding(top = 8.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FormField(
                value = form.draft.typedProgram,
                onChange = viewModel::typeProgram,
                label = AgentTexts.ADD_PROGRAM,
                placeholder = AgentTexts.PROGRAM_PLACEHOLDER,
                error = error,
                modifier = Modifier.weight(1f).focusRequester(programFocus),
                singleLine = true,
                keyboard = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                actions = KeyboardActions(onDone = { viewModel.addProgram() }),
            )
            val shape = RoundedCornerShape(8.dp)
            Box(
                Modifier
                    .height(48.dp)
                    .clip(shape)
                    .border(1.dp, scheme.outlineVariant, shape)
                    .clickable(role = Role.Button, onClick = viewModel::addProgram)
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(AgentTexts.ADD, color = scheme.onBackground, style = SmallText, fontWeight = FontWeight.SemiBold)
            }
        }
        FieldError(error)
        SmallNotice(AgentTexts.PROGRAMS_HELP)
    }
}

@Composable
private fun ProgramChip(
    name: String,
    on: Boolean,
    onToggle: (Boolean) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier
            .height(44.dp)
            .widthIn(min = 44.dp)
            .clip(shape)
            .background(if (on) scheme.onBackground else scheme.surface)
            .border(1.dp, if (on) scheme.onBackground else scheme.outline, shape)
            .toggleable(value = on, role = Role.Checkbox, onValueChange = onToggle)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            name,
            color = if (on) scheme.background else scheme.onSurfaceVariant,
            style = SmallText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
