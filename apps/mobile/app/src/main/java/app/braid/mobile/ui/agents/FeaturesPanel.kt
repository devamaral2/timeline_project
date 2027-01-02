package app.braid.mobile.ui.agents

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidSansFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agents.AgentField
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.FeatureGroup
import app.braid.mobile.domain.agents.FeatureGroupState
import app.braid.mobile.domain.agents.FeatureItem
import app.braid.mobile.domain.agents.FeatureMatches
import app.braid.mobile.domain.agents.FeatureTab
import app.braid.mobile.domain.agents.FeatureTabState
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.featureTabs
import app.braid.mobile.domain.agents.isSearching
import app.braid.mobile.domain.agents.programItems
import app.braid.mobile.domain.agents.searchFeatures
import app.braid.mobile.domain.agents.showsPrograms
import app.braid.mobile.domain.agents.taggedGroups
import app.braid.mobile.domain.agents.trimmed
import app.braid.mobile.ui.chat.bleed
import app.braid.mobile.ui.picker.AgentIcon
import app.braid.mobile.ui.tasks.StatusPager
import app.braid.mobile.ui.tasks.StatusTab

/** Os recursos do agente um por um, por cima da ficha (ADR 0108): uma aba por tipo, os assuntos para filtrar e a busca em todas. */
@Composable
internal fun FeaturesPanelSheet(
    panel: FeaturesPanel,
    form: AgentForm,
    skills: List<InstalledSkill>,
    viewModel: AgentFormViewModel,
    wide: Boolean,
    reduced: Boolean,
) {
    val tabs = featureTabs(form.draft, skills)
    SheetPanel(
        AgentTexts.ACCESS,
        viewModel::closeFeatures,
        wide,
        reduced,
        closeLabel = AgentTexts.CLOSE_FEATURES,
        heading = {
            val color = MaterialTheme.colorScheme.onBackground
            AgentIcon(form.draft.icon, size = 22.dp, color = color)
            Text(
                form.draft.name
                    .trimmed()
                    .ifEmpty { AgentTexts.NEW_TITLE },
                Modifier.padding(start = 4.dp).weight(1f).semantics { heading() },
                color = color,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
    ) {
        if (form.skillNotice.isNotEmpty()) Padded { Notice(form.skillNotice, Modifier) }
        if (isSearching(panel.query)) {
            Results(searchFeatures(tabs, panel.query), panel.query, viewModel, reduced, Modifier.weight(1f))
        } else {
            StatusPager(
                tabs =
                    tabs.map {
                        StatusTab(
                            it.tab,
                            it.tab.title,
                            it.tab.icon,
                            TAB_STROKE,
                            it.on,
                            MaterialTheme.colorScheme.onBackground,
                            it.count,
                        )
                    },
                modifier = Modifier.weight(1f),
                bottomPadding = 24.dp,
                initialPage = tabs.indexOfFirst { it.tab == panel.tab },
                onPageChange = { viewModel.showFeatures(tabs[it].tab) },
            ) { index -> TabContent(tabs[index], panel, form, viewModel, reduced) }
        }
        SearchDock(panel.query, viewModel::searchFeatures)
    }
}

private const val TAB_STROKE = 2f

@Composable
private fun TabContent(
    state: FeatureTabState,
    panel: FeaturesPanel,
    form: AgentForm,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
) {
    // A aba vizinha, que aparece no meio do arrasto, ainda não tem assunto escolhido.
    val tag = panel.tag.takeIf { state.tab == panel.tab }
    Text(
        state.tab.hint,
        Modifier.padding(top = 8.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = SmallText,
    )
    val tags = state.tags
    if (tags.isNotEmpty()) Tags(tags, tag, viewModel::toggleTag)
    if (tag != null) {
        Card(Modifier.padding(top = 16.dp)) {
            Divided(taggedGroups(state.groups, tag)) { group ->
                GroupHead(group, open = true, onClick = null)
                GroupItems(group, viewModel, reduced)
            }
        }
        return
    }
    val (own, offered) = state.groups.partition { it.group == FeatureGroup.OwnSkills }
    if (state.tab == FeatureTab.Skills) {
        BlockTitle(AgentTexts.OWN_SKILLS)
        OwnSkills(own.flatMap { it.items }, viewModel, reduced)
        BlockTitle(AgentTexts.APP_SKILLS)
    }
    Card(Modifier.padding(top = if (state.tab == FeatureTab.Skills) 8.dp else 16.dp)) {
        // Sozinho na aba, o grupo já vem aberto e sem título.
        offered.singleOrNull()?.let { GroupItems(it, viewModel, reduced, Modifier.padding(top = 4.dp)) }
            ?: Divided(offered) { group ->
                val open = group.group in panel.open
                GroupHead(group, open) { viewModel.toggleGroup(group.group) }
                if (open) {
                    GroupItems(group, viewModel, reduced)
                    if (group.group == FeatureGroup.Computer && showsPrograms(form.draft)) {
                        Hairline(Modifier.padding(horizontal = 14.dp))
                        Programs(form, viewModel)
                    }
                }
            }
    }
}

/** O que tem o que foi buscado, um cartão por tipo. */
@Composable
private fun Results(
    found: List<FeatureMatches>,
    query: String,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
    modifier: Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val total = found.sumOf { it.items.size }
    // Outra busca começa do alto.
    val scroll = key(query) { rememberScrollState() }
    Column(modifier.fillMaxWidth().verticalScroll(scroll).padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 24.dp)) {
        Text(
            if (total > 0) AgentTexts.results("$total") else AgentTexts.noResults(query.trimmed()),
            Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = scheme.onBackground,
            fontSize = 18.sp,
            lineHeight = 26.sp,
            fontWeight = FontWeight.Medium,
        )
        if (total == 0) Text(AgentTexts.NO_RESULTS_HINT, Modifier.padding(top = 2.dp), color = scheme.onSurfaceVariant, style = SmallText)
        for ((tab, items) in found) {
            BlockTitle(tab.title, tab.icon)
            Card(Modifier.padding(top = 8.dp)) {
                FeatureRows(items, tab, viewModel, reduced, Modifier.padding(horizontal = 14.dp, vertical = 4.dp))
            }
        }
    }
}

/** As skills da pessoa, sempre à vista, com o que as cria e instala. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OwnSkills(
    items: List<FeatureItem>,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
) {
    Card(Modifier.padding(top = 8.dp)) {
        Column(Modifier.padding(horizontal = 14.dp)) {
            if (items.isNotEmpty()) {
                FeatureRows(items, FeatureTab.Skills, viewModel, reduced, Modifier.padding(vertical = 4.dp))
                Hairline()
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                MoreSkills(AgentTexts.CREATE_SKILL, BraidIcons.plus, viewModel::openNewSkill)
                MoreSkills(AgentTexts.INSTALL_SKILL, BraidIcons.download, viewModel::openInstaller)
            }
        }
    }
}

@Composable
private fun GroupItems(
    state: FeatureGroupState,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp)) {
        FeatureRows(state.items, FeatureTab.entries.first { state.group in it.groups }, viewModel, reduced)
        if (state.items.size > 1) {
            TextButton(if (state.allOn) AgentTexts.TURN_ALL_OFF else AgentTexts.TURN_ALL_ON) {
                viewModel.setItems(state.items, !state.allOn)
            }
        }
    }
}

/** Um recurso por linha e, numa skill, o botão que mostra os arquivos dela ou a abre para editar. */
@Composable
private fun FeatureRows(
    items: List<FeatureItem>,
    tab: FeatureTab,
    viewModel: AgentFormViewModel,
    reduced: Boolean,
    modifier: Modifier = Modifier,
) {
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    Column(modifier) {
        items.forEachIndexed { index, item ->
            if (index > 0) Hairline()
            // O botão ao lado do sinal, e não depois dele: os sinais ficam numa coluna só.
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                val skill = tab == FeatureTab.Skills
                FeatureSwitch(item, reduced, code = tab != FeatureTab.Tools, skill = skill) { on -> viewModel.setItems(listOf(item), on) }
                val aside = Modifier.padding(end = 36.dp)
                if (item.created) {
                    RoundButton(AgentTexts.editSkillLabel(item.label), { viewModel.openSkill(item) }, aside) {
                        SvgIcon(BraidIcons.penLine, size = 20.dp, color = color)
                    }
                } else if (skill) {
                    RoundButton(AgentTexts.readSkillFiles(item.label), { viewModel.openSkillFiles(item) }, aside) {
                        SvgIcon(BraidIcons.folderOpen, size = 20.dp, color = color)
                    }
                }
            }
        }
    }
}

/** Os assuntos, numa linha que rola de lado até a borda da folha. */
@Composable
private fun Tags(
    tags: List<String>,
    chosen: String?,
    onToggle: (String) -> Unit,
) {
    Row(
        Modifier
            .padding(top = 12.dp)
            .bleed(20.dp)
            .semantics { contentDescription = AgentTexts.TAGS }
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (tag in tags) Chip("#$tag", tag == chosen) { onToggle(tag) }
    }
}

@Composable
private fun SearchDock(
    query: String,
    onSearch: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val focus = LocalFocusManager.current
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val shape = RoundedCornerShape(24.dp)
    Hairline()
    BasicTextField(
        value = query,
        onValueChange = onSearch,
        singleLine = true,
        interactionSource = interaction,
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        textStyle = TextStyle(color = scheme.onBackground, fontFamily = BraidSansFont, fontSize = 16.sp, lineHeight = 24.sp),
        cursorBrush = SolidColor(tokens.brandAccent),
        modifier =
            Modifier
                .padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 12.dp)
                .fillMaxWidth()
                .semantics { contentDescription = AgentTexts.SEARCH_FEATURES },
        decorationBox = { field ->
            Row(
                Modifier
                    .height(48.dp)
                    .background(scheme.surface, shape)
                    .border(1.dp, if (focused) tokens.brand else scheme.outlineVariant, shape)
                    .padding(start = 16.dp, end = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(BraidIcons.search, size = 20.dp, color = scheme.onSurfaceVariant)
                Box(Modifier.weight(1f)) {
                    if (query.isEmpty()) {
                        Text(
                            AgentTexts.SEARCH_FEATURES,
                            Modifier.clearAndSetSemantics {},
                            color = tokens.faint,
                            fontSize = 16.sp,
                            lineHeight = 24.sp,
                        )
                    }
                    field()
                }
                if (query.isNotEmpty()) {
                    RoundButton(AgentTexts.CLEAR_SEARCH, { onSearch("") }) {
                        SvgIcon(BraidIcons.close, size = 18.dp, color = scheme.onSurfaceVariant)
                    }
                }
            }
        },
    )
}

@Composable
private fun BlockTitle(
    title: String,
    icon: List<SvgPart>? = null,
) {
    Row(
        Modifier.padding(top = 24.dp).semantics { heading() },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) SvgIcon(icon, size = 18.dp, color = MaterialTheme.colorScheme.onBackground, strokeWidth = 1.75f)
        Label(title)
    }
}

@Composable
private fun Card(
    modifier: Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val shape = RoundedCornerShape(14.dp)
    Column(modifier.fillMaxWidth().clip(shape).border(1.dp, MaterialTheme.colorScheme.outline, shape), content = content)
}

/** Um grupo por linha do cartão. */
@Composable
private fun Divided(
    groups: List<FeatureGroupState>,
    content: @Composable (FeatureGroupState) -> Unit,
) {
    groups.forEachIndexed { index, state ->
        if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outline))
        content(state)
    }
}

@Composable
private fun Hairline(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(braidTokens().hairline))
}

@Composable
private fun GroupHead(
    state: FeatureGroupState,
    open: Boolean,
    /** `null` num grupo que não fecha. */
    onClick: (() -> Unit)?,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .then(
                if (onClick == null) {
                    Modifier
                } else {
                    Modifier
                        .clickable(role = Role.Button, onClick = onClick)
                        .semantics { stateDescription = if (open) "Aberto" else "Fechado" }
                },
            ).padding(horizontal = 14.dp),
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
        if (onClick != null) {
            SvgIcon(if (open) BraidIcons.chevronUp else BraidIcons.chevronDown, size = 18.dp, color = scheme.onSurfaceVariant)
        }
    }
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

/** Uma skill a mais: escrever ou instalar. */
@Composable
private fun MoreSkills(
    label: String,
    icon: List<SvgPart>,
    onClick: () -> Unit,
) {
    val color = MaterialTheme.colorScheme.onBackground
    Row(
        Modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(role = Role.Button, onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(icon, size = 18.dp, color = color)
        Text(label, color = color, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun SmallNotice(text: String) {
    Text(text, Modifier.padding(top = 4.dp, bottom = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = SmallText)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Programs(
    form: AgentForm,
    viewModel: AgentFormViewModel,
) {
    val refused = form.features?.programRefused == true
    val focus = remember { FocusRequester() }
    LaunchedEffect(refused) {
        if (!refused) return@LaunchedEffect
        // O painel acabou de abrir: o campo só rola até a vista depois de medido.
        withFrameNanos { }
        focus.requestFocus()
        viewModel.programFocused()
    }
    val scheme = MaterialTheme.colorScheme
    val programs = form.draft.programs
    Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 8.dp)) {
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
            for ((name, on) in programItems(programs)) Chip(name, on) { viewModel.setProgram(name, it) }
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
                modifier = Modifier.weight(1f).focusRequester(focus),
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

/** Uma escolha que liga e desliga: um programa ou um assunto. */
@Composable
private fun Chip(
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
