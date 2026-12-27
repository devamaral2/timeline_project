package app.braid.mobile.ui.agents

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.AvailableSkill
import app.braid.mobile.domain.agents.AvailableSkills
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.SKILL_SOURCES
import app.braid.mobile.domain.agents.SkillState
import app.braid.mobile.domain.agents.SkillTexts
import app.braid.mobile.domain.agents.skillAction
import app.braid.mobile.domain.agents.skillWarnings
import app.braid.mobile.ui.documents.openOutside
import app.braid.mobile.ui.taskdetail.DetailIcons

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val Slide = 24.dp
private const val BUSY_ALPHA = 0.6f

/** Quantas linhas da descrição que veio no arquivo da skill aparecem. */
internal const val SKILL_HINT_LINES = 3

/** "Instalar skill" (ADR 0096), por cima da ficha: ocupa a mesma folha e volta para ela. */
@Composable
internal fun SkillInstallerPanel(
    installer: SkillInstaller,
    installed: List<InstalledSkill>,
    viewModel: AgentFormViewModel,
    wide: Boolean,
    reduced: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    val entrance = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut)) }
    Column(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                alpha = entrance.value
                translationX = Slide.toPx() * (1f - entrance.value)
            }.background(scheme.surface)
            .pointerInput(Unit) { detectTapGestures { } }
            .semantics { paneTitle = AgentTexts.INSTALL_TITLE }
            .then(if (wide) Modifier else Modifier.navigationBarsPadding()),
    ) {
        Header(viewModel::closeInstaller)
        if (installer.notice.isNotEmpty()) Notice(installer.notice)
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Search(installer, viewModel)
            installer.found?.let { Found(it, installer, viewModel::installSkill) }
            if (installed.isNotEmpty()) Installed(installed, installer, viewModel)
        }
    }
}

@Composable
private fun Header(onClose: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 20.dp, top = 16.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RoundButton(AgentTexts.INSTALL_CLOSE, onClose) { SvgIcon(BraidIcons.chevronLeft, size = 22.dp, color = scheme.onBackground) }
        Text(
            AgentTexts.INSTALL_TITLE,
            Modifier.semantics { heading() },
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 20.sp,
            lineHeight = 28.sp,
        )
    }
}

@Composable
private fun Notice(text: String) {
    val scheme = MaterialTheme.colorScheme
    Text(
        text,
        Modifier
            .padding(start = 20.dp, end = 20.dp, bottom = 8.dp)
            .fillMaxWidth()
            .background(scheme.surfaceVariant, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = scheme.onBackground,
        style = SmallText,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Search(
    installer: SkillInstaller,
    viewModel: AgentFormViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    val focus = LocalFocusManager.current
    val search = { source: String ->
        focus.clearFocus()
        viewModel.searchSkills(source)
    }
    Column {
        Text(AgentTexts.INSTALL_HELP, Modifier.padding(bottom = 16.dp), color = scheme.onSurfaceVariant, style = SmallText)
        Label(AgentTexts.SKILL_SOURCE)
        val problem = installer.problem?.takeIf { it.at == SKILL_SEARCH }?.text
        Row(
            Modifier.padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FormField(
                value = installer.source,
                onChange = viewModel::typeSkillSource,
                label = AgentTexts.SKILL_SOURCE,
                placeholder = AgentTexts.SKILL_SOURCE_PLACEHOLDER,
                error = problem,
                modifier = Modifier.weight(1f),
                singleLine = true,
                keyboard =
                    KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Search,
                    ),
                actions = KeyboardActions(onSearch = { search(installer.source) }),
            )
            val label = if (installer.busy == SKILL_SEARCH) AgentTexts.SEARCHING_SKILLS else AgentTexts.SEARCH_SKILLS
            ActionButton(label, busy = installer.busy != null) { search(installer.source) }
        }
        FieldError(problem)
        if (installer.found == null) {
            FlowRow(
                Modifier.padding(top = 12.dp).semantics { contentDescription = AgentTexts.SKILL_EXAMPLES },
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (source in SKILL_SOURCES) SourceChip(source) { search(source) }
            }
        }
    }
}

@Composable
private fun SourceChip(
    source: String,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier
            .height(44.dp)
            .clip(shape)
            .border(1.dp, scheme.outline, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(source, color = scheme.onBackground, style = SmallText, fontWeight = FontWeight.Medium, maxLines = 1)
    }
}

@Composable
private fun Found(
    found: AvailableSkills,
    installer: SkillInstaller,
    onInstall: (AvailableSkill) -> Unit,
) {
    SkillList(AgentTexts.availableSkills(found.source), found.skills) { skill ->
        val action = skillAction(skill.state)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SkillDescription(skill, Modifier.weight(1f))
            if (action.installs) {
                val update = skill.state == SkillState.Update
                ActionButton(
                    if (installer.busy == skill.path) AgentTexts.INSTALLING else action.text,
                    busy = installer.busy != null,
                    description = if (update) AgentTexts.updateSkillLabel(skill.name) else AgentTexts.installLabel(skill.name),
                ) { onInstall(skill) }
            } else {
                Text(
                    action.text,
                    Modifier.widthIn(max = 96.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = SmallText,
                    textAlign = TextAlign.End,
                )
            }
        }
        FieldError(installer.problem?.takeIf { it.at == skill.path }?.text)
    }
}

@Composable
private fun Installed(
    installed: List<InstalledSkill>,
    installer: SkillInstaller,
    viewModel: AgentFormViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    SkillList(AgentTexts.INSTALLED_SKILLS, installed) { skill ->
        val removing = installer.removing == skill.id
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SkillDescription(skill, Modifier.weight(1f))
            RoundButton(AgentTexts.removeSkillLabel(skill.name), { viewModel.askRemoveSkill(if (removing) null else skill.id) }) {
                SvgIcon(DetailIcons.trash, size = 20.dp, color = scheme.onSurfaceVariant)
            }
        }
        if (removing) {
            Text(
                AgentTexts.removeSkillTitle(skill.name),
                Modifier.padding(bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
                color = scheme.onSurfaceVariant,
                style = SmallText,
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                ActionButton(AgentTexts.CANCEL, busy = false) { viewModel.askRemoveSkill(null) }
                ActionButton(
                    if (installer.busy == skill.id) AgentTexts.REMOVING else AgentTexts.CONFIRM_REMOVE,
                    busy = installer.busy != null,
                    color = scheme.error,
                ) { viewModel.removeSkill(skill) }
            }
        }
        FieldError(installer.problem?.takeIf { it.at == skill.id }?.text)
    }
}

@Composable
private fun <Skill : SkillTexts> SkillList(
    title: String,
    skills: List<Skill>,
    row: @Composable ColumnScope.(Skill) -> Unit,
) {
    val shape = RoundedCornerShape(14.dp)
    Column {
        Label(title)
        Column(
            Modifier
                .padding(top = 8.dp)
                .fillMaxWidth()
                .border(1.dp, MaterialTheme.colorScheme.outline, shape),
        ) {
            skills.forEachIndexed { index, skill ->
                if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(braidTokens().hairline))
                Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp)) { row(skill) }
            }
        }
    }
}

@Composable
private fun SkillDescription(
    skill: SkillTexts,
    modifier: Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    Column(modifier) {
        Text(skill.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.Medium)
        Text(
            skill.description,
            color = scheme.onSurfaceVariant,
            style = SmallText,
            maxLines = SKILL_HINT_LINES,
            overflow = TextOverflow.Ellipsis,
        )
        for (warning in skillWarnings(skill)) {
            Text(warning, Modifier.padding(top = 4.dp), color = scheme.onBackground, style = SmallText)
        }
        Row(
            Modifier
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button) { openOutside(context, skill.url) }
                .semantics { contentDescription = AgentTexts.readSkillLabel(skill.name) },
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                AgentTexts.READ_SKILL,
                color = scheme.onBackground,
                style = SmallText,
                fontWeight = FontWeight.Medium,
                textDecoration = TextDecoration.Underline,
            )
            SvgIcon(BraidIcons.arrowUpRight, size = 16.dp, color = scheme.onBackground)
        }
    }
}

@Composable
private fun RoundButton(
    label: String,
    onClick: () -> Unit,
    icon: @Composable () -> Unit,
) {
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { icon() }
}

/** Sem `enabled = false`: o botão não muda de estado para quem tem o foco nele enquanto a rede responde. */
@Composable
private fun ActionButton(
    label: String,
    busy: Boolean,
    color: Color = MaterialTheme.colorScheme.onBackground,
    description: String? = null,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier
            .height(44.dp)
            .alpha(if (busy) BUSY_ALPHA else 1f)
            .clip(shape)
            .border(1.dp, if (color == scheme.error) color else scheme.outlineVariant, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { if (description != null) contentDescription = description }
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = color, style = SmallText, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}
