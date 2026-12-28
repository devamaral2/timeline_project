package app.braid.mobile.ui.agents

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidBrand
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agents.AGENT_ICON_LABELS
import app.braid.mobile.domain.agents.AgentAccess
import app.braid.mobile.domain.agents.AgentField
import app.braid.mobile.domain.agents.AgentTemplate
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.behindLimits
import app.braid.mobile.domain.agents.behindText
import app.braid.mobile.domain.agents.pickerKind
import app.braid.mobile.domain.agents.removalText
import app.braid.mobile.domain.agents.trimmed
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.ui.picker.AgentIcon
import app.braid.mobile.ui.picker.EmbeddedModelPicker
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.taskdetail.DetailIcons

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val SheetRise = 48.dp
private val SheetCorner = 18.dp
private const val WIDE_SCREEN_DP = 768
private const val BUSY_ALPHA = 0.6f
private const val ICON_COLUMNS = 6

/** O alvo do seletor aberto pela ficha, separado dos agentes e do Roteador. */
private const val DRAFT_TARGET = "agent-form"

/**
 * A ficha de um agente, montada onde for pedida (a tela Agentes ou por cima do seletor do chat): a folha, a confirmação de
 * remover e o seletor de modelo que o bloco "Modelo" abre. O que ela fez chega a [onResult] uma vez.
 */
@Composable
internal fun AgentFormHost(
    viewModel: AgentFormViewModel,
    onResult: (AgentFormResult) -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val result = state.result
    LaunchedEffect(result) {
        if (result != null) {
            onResult(result)
            viewModel.consumeResult()
        }
    }
    val form = state.form ?: return
    FormDialog(state, form, viewModel)
    val pick = form.picking
    val picker = state.picker
    // Composta depois da ficha: a janela dela fica por cima.
    if (pick != null && picker != null) {
        EmbeddedModelPicker(
            key = form.agentId ?: DRAFT_TARGET,
            target =
                PickerTarget(
                    form.draft.kind.pickerKind,
                    form.draft.name.trimmed(),
                    form.draft.icon,
                    form.draft.origin,
                ),
            pick = pick,
            picker = picker,
            privateProviders = state.data?.privateProviders.orEmpty(),
            onChange = viewModel::pickChanged,
            onToggleFavorite = viewModel::toggleFavorite,
            // Sair daqui perderia a ficha.
            onAddProvider = null,
            onClose = viewModel::closePicker,
        )
    }
}

@Composable
private fun FormDialog(
    state: AgentFormUiState,
    form: AgentForm,
    viewModel: AgentFormViewModel,
) {
    Dialog(
        onDismissRequest = viewModel::back,
        properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        val reduced = rememberPickerReducedMotion()
        val entrance = remember { Animatable(if (reduced) 1f else 0f) }
        val veil = remember { Animatable(if (reduced) 1f else 0f) }
        LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut)) }
        LaunchedEffect(Unit) { veil.animateTo(1f, tween(Motion.SCRIM_OPEN_MS, easing = LinearEasing)) }
        val scheme = MaterialTheme.colorScheme
        val wide = LocalConfiguration.current.screenWidthDp >= WIDE_SCREEN_DP
        val topGap = maxOf(48.dp, with(LocalDensity.current) { WindowInsets.statusBars.getTop(this).toDp() })
        val focus = LocalFocusManager.current
        val covered = form.confirming || form.installer != null || form.reader != null
        LaunchedEffect(covered) { if (covered) focus.clearFocus() }

        Box(Modifier.fillMaxSize()) {
            // Tocar no véu não fecha: o que foi escrito não se perde num toque fora.
            Box(
                Modifier
                    .fillMaxSize()
                    .drawBehind { drawRect(scheme.scrim.copy(alpha = VEIL_ALPHA * veil.value)) }
                    .pointerInput(Unit) { detectTapGestures { } }
                    .clearAndSetSemantics {},
            )
            Box(
                Modifier.fillMaxSize().imePadding().then(if (wide) Modifier.statusBarsPadding().padding(vertical = 32.dp) else Modifier),
                contentAlignment = if (wide) Alignment.Center else Alignment.BottomCenter,
            ) {
                val shape = if (wide) RoundedCornerShape(SheetCorner) else RoundedCornerShape(topStart = SheetCorner, topEnd = SheetCorner)
                val size =
                    if (wide) {
                        Modifier.width(420.dp).heightIn(max = 780.dp).fillMaxSize()
                    } else {
                        Modifier.padding(top = topGap).widthIn(max = 640.dp).fillMaxSize()
                    }
                Box(
                    size
                        .graphicsLayer {
                            alpha = entrance.value
                            translationY = SheetRise.toPx() * (1f - entrance.value)
                        }.shadow(12.dp, shape)
                        .clip(shape)
                        .background(scheme.surface)
                        .pointerInput(Unit) { detectTapGestures { } }
                        .semantics { paneTitle = if (form.agentId == null) AgentTexts.NEW_TITLE else AgentTexts.EDIT_TITLE },
                ) {
                    // Com a confirmação, "Instalar skill" ou os arquivos por cima, o leitor de tela não anda pela ficha atrás.
                    Column(
                        Modifier
                            .fillMaxSize()
                            .then(if (covered) Modifier.clearAndSetSemantics {} else Modifier)
                            .then(if (wide) Modifier else Modifier.navigationBarsPadding()),
                    ) {
                        FormContent(state, form, viewModel, wide, reduced)
                    }
                    form.installer?.let { SkillInstallerPanel(it, state.data?.skills.orEmpty(), viewModel, wide, reduced) }
                    form.reader?.let { FileReaderPanel(it, viewModel, wide, reduced) }
                    if (form.confirming) Confirmation(state, form, viewModel)
                }
            }
        }
    }
}

private const val VEIL_ALPHA = 0.6f

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ColumnScope.FormContent(
    state: AgentFormUiState,
    form: AgentForm,
    viewModel: AgentFormViewModel,
    wide: Boolean,
    reduced: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    val draft = form.draft
    val receiver = draft.kind == PersonAgentKind.Receiver
    val nameFocus = remember { FocusRequester() }
    val whenFocus = remember { FocusRequester() }
    val howFocus = remember { FocusRequester() }
    val programFocus = remember { FocusRequester() }
    val modelView = remember { BringIntoViewRequester() }
    // A cada recusa o foco vai ao primeiro campo com erro; girar a tela não o rouba de novo.
    var seen by rememberSaveable { mutableIntStateOf(form.refusals) }
    LaunchedEffect(form.refusals) {
        if (form.refusals == seen) return@LaunchedEffect
        seen = form.refusals
        when (AgentField.entries.firstOrNull { it in form.errors }) {
            AgentField.Name -> nameFocus.requestFocus()
            AgentField.When -> whenFocus.requestFocus()
            AgentField.How -> howFocus.requestFocus()
            AgentField.Program -> programFocus.requestFocus()
            AgentField.Model -> modelView.bringIntoView()
            AgentField.Form, null -> Unit
        }
    }

    if (!wide) {
        Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) {
            Box(Modifier.size(36.dp, 4.dp).background(scheme.outlineVariant, RoundedCornerShape(2.dp)))
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = if (wide) 16.dp else 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            if (form.agentId == null) AgentTexts.NEW_TITLE else AgentTexts.EDIT_TITLE,
            Modifier.weight(1f).semantics { heading() },
            color = scheme.onBackground,
            fontFamily = BraidDisplayFont,
            fontSize = 20.sp,
            lineHeight = 28.sp,
        )
        Box(
            Modifier
                .size(44.dp)
                .alpha(if (form.busy == null) 1f else BUSY_ALPHA)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = viewModel::back)
                .semantics { contentDescription = AgentTexts.CLOSE },
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(BraidIcons.close, size = 20.dp, color = scheme.onSurfaceVariant)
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
        val templates = state.templates
        if (templates.isNotEmpty()) Templates(templates, draft.name, viewModel::applyTemplate)
        Padded {
            Label(AgentTexts.NAME)
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IconButton(form, reduced, viewModel::toggleIcons)
                FormField(
                    value = draft.name,
                    onChange = viewModel::setName,
                    label = AgentTexts.NAME,
                    placeholder = AgentTexts.NAME_PLACEHOLDER,
                    error = form.errors[AgentField.Name],
                    modifier = Modifier.weight(1f).focusRequester(nameFocus),
                    singleLine = true,
                )
            }
            FieldError(form.errors[AgentField.Name])
            if (form.iconsOpen) IconGrid(draft.icon, viewModel::setIcon)
        }

        if (receiver) {
            Padded {
                Label(AgentTexts.WHEN)
                Text(AgentTexts.WHEN_HELP, Modifier.padding(top = 2.dp), color = scheme.onSurfaceVariant, style = SmallText)
                FormField(
                    value = draft.whenToUse,
                    onChange = viewModel::setWhen,
                    label = AgentTexts.WHEN,
                    placeholder = AgentTexts.WHEN_PLACEHOLDER,
                    error = form.errors[AgentField.When],
                    modifier = Modifier.padding(top = 8.dp).fillMaxWidth().focusRequester(whenFocus),
                )
                FieldError(form.errors[AgentField.When])
            }
        } else {
            Padded {
                Text("${behindText(draft.kind)} ${AgentTexts.NOT_CHOSEN}", color = scheme.onSurfaceVariant, style = SmallText)
            }
        }

        if (draft.kind != PersonAgentKind.Checker) {
            Padded {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Label(AgentTexts.HOW)
                    Text(AgentTexts.OPTIONAL, color = scheme.onSurfaceVariant, style = SmallText)
                }
                FormField(
                    value = draft.how,
                    onChange = viewModel::setHow,
                    label = "${AgentTexts.HOW} ${AgentTexts.OPTIONAL}",
                    placeholder = AgentTexts.HOW_PLACEHOLDER,
                    error = form.errors[AgentField.How],
                    modifier = Modifier.padding(top = 8.dp).fillMaxWidth().focusRequester(howFocus),
                )
                FieldError(form.errors[AgentField.How])
            }
        }

        Padded {
            if (receiver) {
                AccessOptions(draft.access, viewModel::setAccess)
                if (draft.model?.provider == ModelProvider.ClaudeCode) LocalClaudeNotice()
                AgentFeatures(form, state.data?.skills.orEmpty(), viewModel, reduced, programFocus)
            } else {
                Label(AgentTexts.ACCESS)
                Text(behindLimits(draft.kind), Modifier.padding(top = 2.dp), color = scheme.onSurfaceVariant, style = SmallText)
            }
        }

        if (form.withModel) {
            Padded {
                Label(AgentTexts.MODEL)
                ModelButton(state, Modifier.padding(top = 8.dp).bringIntoViewRequester(modelView), viewModel::openPicker)
                FieldError(form.errors[AgentField.Model])
            }
        }

        if (form.agentId != null) {
            Row(
                Modifier
                    .padding(horizontal = 8.dp)
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(role = Role.Button, onClick = viewModel::askRemove)
                    .padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(DetailIcons.trash, size = 20.dp, color = scheme.error)
                Text(AgentTexts.REMOVE, color = scheme.error, style = SmallText, fontWeight = FontWeight.SemiBold)
            }
        }
    }

    Box(Modifier.fillMaxWidth().height(1.dp).background(braidTokens().hairline))
    Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 16.dp)) {
        form.errors[AgentField.Form]?.let { Alert(it, Modifier.padding(bottom = 8.dp)) }
        val label =
            when {
                form.busy == AgentBusy.Saving -> if (form.agentId == null) AgentTexts.CREATING else AgentTexts.SAVING
                form.agentId == null -> AgentTexts.SUBMIT_NEW
                else -> AgentTexts.SUBMIT_EDIT
            }
        WideButton(label, scheme.primary, scheme.onPrimary, busy = form.busy != null, onClick = viewModel::submit)
    }
}

internal val SmallText = TextStyle(fontSize = 14.sp, lineHeight = 20.sp)

@Composable
private fun Padded(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), content = content)
}

@Composable
internal fun Label(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onBackground, style = SmallText, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun Alert(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text,
        modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        style = SmallText,
    )
}

@Composable
internal fun FieldError(text: String?) {
    if (text != null) Alert(text, Modifier.padding(top = 6.dp))
}

@Composable
private fun Templates(
    templates: List<AgentTemplate>,
    name: String,
    onPick: (AgentTemplate) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column {
        Padded { Label(AgentTexts.EXAMPLES) }
        Row(
            Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (template in templates) {
                val on = template.name == name
                val shape = RoundedCornerShape(22.dp)
                Row(
                    Modifier
                        .height(44.dp)
                        .clip(shape)
                        .border(1.dp, if (on) scheme.onBackground else scheme.outline, shape)
                        .selectable(selected = on, role = Role.Button) { onPick(template) }
                        .padding(start = 11.dp, end = 14.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AgentIcon(template.icon, size = 20.dp, color = scheme.onBackground)
                    Text(template.name, color = scheme.onBackground, style = SmallText, fontWeight = FontWeight.Medium, maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun IconButton(
    form: AgentForm,
    reduced: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .size(62.dp, 48.dp)
            .clip(shape)
            .background(if (form.iconsOpen) scheme.surfaceVariant else scheme.surface)
            .border(1.dp, scheme.outlineVariant, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = AgentTexts.changeIcon(AGENT_ICON_LABELS[form.draft.icon] ?: form.draft.icon)
                stateDescription = if (form.iconsOpen) "Aberto" else "Fechado"
                role = Role.Button
                onClick {
                    onClick()
                    true
                }
            }.padding(start = 10.dp, end = 7.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Cada troca de ícone o redesenha.
        androidx.compose.runtime.key(form.drawn) {
            val draw = rememberSaveable { form.drawn > 0 }
            AgentIcon(form.draft.icon, size = 26.dp, color = scheme.onBackground, draw = draw && !reduced)
        }
        SvgIcon(
            if (form.iconsOpen) BraidIcons.chevronUp else BraidIcons.chevronDown,
            size = 16.dp,
            color = scheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun IconGrid(
    selected: String,
    onPick: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .padding(top = 8.dp)
            .fillMaxWidth()
            .border(1.dp, scheme.outline, shape)
            .padding(6.dp)
            .selectableGroup()
            .semantics { contentDescription = AgentTexts.ICON_GROUP },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for (row in AGENT_ICON_LABELS.entries.chunked(ICON_COLUMNS)) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for ((icon, label) in row) {
                    val on = icon == selected
                    val cell = RoundedCornerShape(10.dp)
                    Box(
                        Modifier
                            .weight(1f)
                            .height(48.dp)
                            .clip(cell)
                            .then(if (on) Modifier.border(1.dp, scheme.onBackground, cell) else Modifier)
                            .selectable(selected = on, role = Role.RadioButton) { onPick(icon) }
                            .semantics { contentDescription = label },
                        contentAlignment = Alignment.Center,
                    ) {
                        AgentIcon(icon, color = scheme.onBackground)
                    }
                }
            }
        }
    }
}

@Composable
internal fun FormField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    placeholder: String,
    error: String?,
    modifier: Modifier,
    singleLine: Boolean = false,
    keyboard: KeyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    actions: KeyboardActions = KeyboardActions.Default,
) {
    val scheme = MaterialTheme.colorScheme
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val shape = RoundedCornerShape(8.dp)
    val border =
        when {
            error != null -> scheme.error
            focused -> braidBrand()
            else -> scheme.outlineVariant
        }
    val text = TextStyle(fontSize = 16.sp, lineHeight = 24.sp)
    val height: Dp = if (singleLine) 48.dp else 72.dp
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = singleLine,
        interactionSource = interaction,
        keyboardOptions = keyboard,
        keyboardActions = actions,
        textStyle = text.copy(color = scheme.onBackground),
        cursorBrush = SolidColor(braidTokens().brandAccent),
        modifier =
            modifier.semantics {
                contentDescription = label
                if (error != null) error(error)
            },
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = height)
                    .background(scheme.surface, shape)
                    .border(1.dp, border, shape)
                    .padding(horizontal = 14.dp, vertical = 11.dp),
                contentAlignment = if (singleLine) Alignment.CenterStart else Alignment.TopStart,
            ) {
                if (value.isEmpty()) {
                    Text(
                        placeholder,
                        color = braidTokens().faint,
                        style = text,
                        maxLines = if (singleLine) 1 else Int.MAX_VALUE,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                inner()
            }
        },
    )
}

@Composable
private fun AccessOptions(
    access: AgentAccess,
    onPick: (AgentAccess) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    Label(AgentTexts.ACCESS)
    Column(
        Modifier
            .padding(top = 8.dp)
            .fillMaxWidth()
            .border(1.dp, scheme.outline, shape)
            .padding(horizontal = 14.dp)
            .selectableGroup(),
    ) {
        for (option in AgentAccess.entries) {
            val on = option == access
            if (option.ordinal > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 60.dp)
                    .selectable(selected = on, role = Role.RadioButton) { onPick(option) }
                    .semantics(mergeDescendants = true) { selected = on }
                    .padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(selected = on, onClick = null)
                Column {
                    Text(
                        option.label,
                        color = scheme.onBackground,
                        fontSize = 16.sp,
                        lineHeight = 22.sp,
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium,
                    )
                    Text(option.hint, color = scheme.onSurfaceVariant, style = SmallText)
                }
            }
        }
    }
}

/** O Claude (local) não passa por estas escolhas: a pessoa precisa saber antes de confiar nelas. */
@Composable
private fun LocalClaudeNotice() {
    val scheme = MaterialTheme.colorScheme
    Text(
        AgentTexts.LOCAL_CLAUDE,
        Modifier
            .padding(top = 12.dp)
            .fillMaxWidth()
            .background(scheme.surfaceVariant, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        color = scheme.onBackground,
        style = SmallText,
    )
}

@Composable
private fun ModelButton(
    state: AgentFormUiState,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val model = state.model
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(shape)
            .border(1.dp, scheme.outlineVariant, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = AgentTexts.changeModel(model.name)
                role = Role.Button
                onClick {
                    onClick()
                    true
                }
            }.padding(start = 14.dp, end = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ModelLogo(model, 20.dp, withoutModel = true)
        Text(
            model.name,
            Modifier.widthIn(max = 200.dp),
            color = scheme.onBackground,
            fontSize = 16.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            model.via?.let { "· $it" }.orEmpty(),
            Modifier.weight(1f),
            color = scheme.onSurfaceVariant,
            style = SmallText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        SvgIcon(BraidIcons.chevronRight, size = 18.dp, color = scheme.onSurfaceVariant)
    }
}

/** Sem `enabled = false`: o botão não muda de estado para quem tem o foco nele enquanto grava. */
@Composable
private fun WideButton(
    label: String,
    background: androidx.compose.ui.graphics.Color,
    content: androidx.compose.ui.graphics.Color,
    busy: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Box(
        modifier
            .fillMaxWidth()
            .height(48.dp)
            .alpha(if (busy) BUSY_ALPHA else 1f)
            .clip(RoundedCornerShape(8.dp))
            .background(background)
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = content, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Confirmation(
    state: AgentFormUiState,
    form: AgentForm,
    viewModel: AgentFormViewModel,
) {
    val scheme = MaterialTheme.colorScheme
    val cancel = remember { FocusRequester() }
    // A confirmação começa em "Cancelar".
    LaunchedEffect(Unit) { cancel.requestFocus() }
    val kind =
        state.data
            ?.agents
            ?.firstOrNull { it.id == form.agentId }
            ?.kind ?: form.draft.kind
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        Box(
            Modifier
                .fillMaxSize()
                .background(scheme.scrim.copy(alpha = VEIL_ALPHA))
                .pointerInput(Unit) { detectTapGestures { } }
                .clearAndSetSemantics {},
        )
        val shape = RoundedCornerShape(topStart = SheetCorner, topEnd = SheetCorner)
        Column(
            Modifier
                .fillMaxWidth()
                .shadow(12.dp, shape)
                .clip(shape)
                .background(scheme.surface)
                .semantics { paneTitle = AgentTexts.removeTitle(form.savedName) }
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 20.dp)
                .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                AgentTexts.removeTitle(form.savedName),
                Modifier.semantics { heading() },
                color = scheme.onBackground,
                fontFamily = BraidDisplayFont,
                fontSize = 20.sp,
                lineHeight = 28.sp,
            )
            Text(removalText(kind), Modifier.padding(bottom = 8.dp), color = scheme.onSurfaceVariant, fontSize = 16.sp, lineHeight = 24.sp)
            if (form.removeFailed) Alert(AgentTexts.REMOVE_FAILED)
            val removing = form.busy == AgentBusy.Removing
            WideButton(
                if (removing) AgentTexts.REMOVING else AgentTexts.CONFIRM_REMOVE,
                scheme.error,
                scheme.onError,
                busy = removing,
                onClick = viewModel::remove,
            )
            WideButton(
                AgentTexts.CANCEL,
                scheme.surface,
                scheme.onBackground,
                busy = removing,
                modifier = Modifier.focusRequester(cancel),
                onClick = viewModel::cancelRemove,
            )
        }
    }
}
