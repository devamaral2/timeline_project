package app.braid.mobile.ui.agents

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.ModelSummary
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.ROUTER_TARGET
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.ui.picker.AgentIcon
import app.braid.mobile.ui.picker.EmbeddedModelPicker
import app.braid.mobile.ui.picker.rememberPickerReducedMotion
import app.braid.mobile.ui.taskdetail.DetailTopBar

private val LOCK_ICON =
    listOf(
        SvgPart("M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z"),
        SvgPart("M7 11V7a5 5 0 0 1 10 0v4"),
    )

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val ArrivalDrop = 10.dp

/** Onde os fios passam, a partir da borda da coluna: o meio do quadro do ícone do Roteador. */
private val WireX = 19.dp
private val BranchIndent = 38.dp
private val BranchElbow = 34.dp

/**
 * "Agentes" (spec #509): o Roteador no topo, ligado a quem recebe os pedidos, quem trabalha por trás e "Criar agente". O
 * Roteador abre o seletor, que vale ao fechar; os demais abrem a ficha.
 */
@Composable
fun AgentsScreen(
    onBack: () -> Unit,
    onOpenProviders: () -> Unit,
    onOpenConnections: () -> Unit,
    viewModel: AgentsViewModel = hiltViewModel(),
    formViewModel: AgentFormViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val data = state.data

    BackHandler(onBack = onBack)

    // Voltar de "Provedores" ou de "Conexões" relê o modelo padrão e as opções do seletor.
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }

    fun edit(agent: PersonAgent) {
        viewModel.clearNotice()
        formViewModel.openEdit(agent, withModel = true)
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 640.dp).fillMaxSize().statusBarsPadding()) {
                DetailTopBar(title = AgentTexts.SECTION.uppercase(), onBack = onBack, backDescription = AgentTexts.BACK)
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp),
                ) {
                    Heading()
                    Announcement(state.notice)
                    when {
                        data != null -> {
                            DefaultModelCard(state, viewModel, onOpenProviders, onOpenConnections)
                            if (state.card != null) Spacer(Modifier.height(20.dp))
                            Agents(state, viewModel, ::edit)
                        }
                        state.failed -> {
                            Message(AgentTexts.LOAD_FAILED, alert = true)
                            Box(
                                Modifier
                                    .padding(top = 8.dp)
                                    .heightIn(min = 44.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp))
                                    .clickable(role = Role.Button, onClick = viewModel::retry)
                                    .padding(horizontal = 16.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    AgentTexts.RETRY,
                                    color = MaterialTheme.colorScheme.onBackground,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                        else -> Message(AgentTexts.LOADING)
                    }
                }
                if (data != null) {
                    CreateButton {
                        viewModel.clearNotice()
                        formViewModel.openNew(withModel = true)
                    }
                }
            }
        }
    }

    AgentFormHost(formViewModel, viewModel::onFormResult)

    val pick = state.routerPick
    val picker = state.picker
    val defaultPick = state.defaultPick
    if (defaultPick != null && picker != null) {
        EmbeddedModelPicker(
            key = "default",
            target = PickerTarget(PickerTargetKind.Default, ProvidersTexts.IN_USE, "conversation"),
            pick = defaultPick,
            picker = picker,
            privateProviders = data?.privateProviders.orEmpty(),
            onChange = viewModel::defaultPickChanged,
            onToggleFavorite = viewModel::toggleFavorite,
            onAddProvider = onOpenProviders,
            onClose = viewModel::closeDefaultPicker,
        )
    }
    if (pick != null && picker != null) {
        EmbeddedModelPicker(
            key = ROUTER_TARGET,
            target = PickerTarget(PickerTargetKind.Router, PickerTexts.ROUTER, "router"),
            pick = pick,
            picker = picker,
            privateProviders = data?.privateProviders.orEmpty(),
            onChange = viewModel::routerPickChanged,
            onToggleFavorite = viewModel::toggleFavorite,
            onAddProvider = onOpenProviders,
            onClose = viewModel::closeRouterPicker,
        )
    }
}

@Composable
private fun Heading() {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.padding(top = 8.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            AgentTexts.TITLE,
            Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(AgentTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 16.sp, lineHeight = 24.sp)
    }
}

/** Só para o leitor de tela: o que a ficha acabou de fazer. */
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
private fun Message(
    text: String,
    alert: Boolean = false,
) {
    Text(
        text,
        Modifier.semantics { if (alert) liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 16.sp,
        lineHeight = 24.sp,
    )
}

@Composable
private fun Agents(
    state: AgentsUiState,
    viewModel: AgentsViewModel,
    onEdit: (PersonAgent) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val data = state.data ?: return
    val wire = scheme.outlineVariant
    val receivers = data.agents.filter { it.kind == PersonAgentKind.Receiver }
    val behind = data.agents.filter { it.kind != PersonAgentKind.Receiver }

    @Composable
    fun agentRow(agent: PersonAgent) {
        key(agent.id) {
            AgentRow(
                id = agent.id,
                name = agent.name,
                whenToUse = agent.whenToUse,
                icon = agent.icon,
                model = state.modelOf(agent),
                label = state.rowLabel(agent),
                state = state,
                onFocused = viewModel::focused,
                onClick = { onEdit(agent) },
            )
        }
    }

    Box(
        Modifier.drawBehind {
            if (receivers.isNotEmpty()) wire(wire, Offset(WireX.toPx(), size.height - 14.dp.toPx()), 14.dp.toPx())
        },
    ) {
        AgentRow(
            id = ROUTER_TARGET,
            name = PickerTexts.ROUTER,
            whenToUse = PickerTexts.ROUTER_WHEN,
            icon = "router",
            model = state.routerModel,
            label = state.routerLabel(),
            state = state,
            onFocused = viewModel::focused,
            onClick = viewModel::openRouterPicker,
            root = true,
        )
    }
    state.routerError?.let {
        Text(
            it,
            Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            color = scheme.error,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
    if (receivers.isEmpty()) {
        Text(
            AgentTexts.NO_RECEIVERS,
            Modifier.padding(start = 52.dp, top = 4.dp, bottom = 12.dp),
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    } else {
        Column(Modifier.semantics { contentDescription = AgentTexts.RECEIVING }) {
            receivers.forEachIndexed { index, agent ->
                val last = index == receivers.lastIndex
                Box(
                    Modifier
                        .drawBehind {
                            elbow(wire, WireX.toPx(), BranchElbow.toPx(), WireX.toPx(), 12.dp.toPx())
                            if (!last) wire(wire, Offset(WireX.toPx(), 0f), size.height)
                        }.padding(start = BranchIndent),
                ) { agentRow(agent) }
            }
        }
    }
    if (behind.isNotEmpty()) {
        Text(
            AgentTexts.BEHIND,
            Modifier.padding(top = 28.dp, bottom = 4.dp).semantics { heading() },
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        for (agent in behind) agentRow(agent)
    }
}

/** Um fio vertical de 1 dp. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.wire(
    color: Color,
    from: Offset,
    length: Float,
) = drawRect(color, topLeft = from, size = Size(1.dp.toPx(), length))

/** O ramo de um agente: desce do alto até a altura do ícone e vira para ele. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.elbow(
    color: Color,
    x: Float,
    height: Float,
    width: Float,
    radius: Float,
) {
    val path =
        Path().apply {
            moveTo(x, 0f)
            lineTo(x, height - radius)
            quadraticTo(x, height, x + radius, height)
            lineTo(x + width, height)
        }
    drawPath(path, color, style = Stroke(1.dp.toPx()))
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AgentRow(
    id: String,
    name: String,
    whenToUse: String,
    icon: String,
    model: ModelSummary,
    label: String,
    state: AgentsUiState,
    onFocused: () -> Unit,
    onClick: () -> Unit,
    root: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val reduced = rememberPickerReducedMotion()
    val focus = remember { FocusRequester() }
    val view = remember { BringIntoViewRequester() }
    LaunchedEffect(state.focusRow) {
        if (state.focusRow != id) return@LaunchedEffect
        focus.requestFocus()
        view.bringIntoView()
        onFocused()
    }
    // A linha salva chega de cima e redesenha o ícone, uma vez: girar a tela não repete.
    val turn = state.arrival?.takeIf { it.key == id }?.turn ?: 0
    var played by rememberSaveable { mutableIntStateOf(0) }
    val arriving = turn > played && !reduced
    val entrance = remember(turn) { Animatable(if (arriving) 0f else 1f) }
    LaunchedEffect(entrance) {
        entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut))
        played = turn
    }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 68.dp)
            .graphicsLayer {
                alpha = entrance.value
                translationY = -ArrivalDrop.toPx() * (1f - entrance.value)
            }.bringIntoViewRequester(view)
            .focusRequester(focus)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = label
                role = Role.Button
                onClick {
                    onClick()
                    true
                }
            }.padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val plate = RoundedCornerShape(10.dp)
        Box(
            Modifier
                .size(40.dp)
                .background(scheme.surface, plate)
                .border(1.dp, if (root) scheme.onBackground else scheme.outlineVariant, plate),
            contentAlignment = Alignment.Center,
        ) {
            key(turn) { AgentIcon(icon, size = 22.dp, color = scheme.onBackground, draw = arriving) }
        }
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        name,
                        Modifier.weight(1f, fill = false),
                        color = scheme.onBackground,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (root) SvgIcon(LOCK_ICON, size = 14.dp, color = scheme.onSurfaceVariant)
                }
                Row(
                    Modifier.widthIn(max = 180.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ModelLogo(model, 16.dp)
                    Text(
                        model.name,
                        color = scheme.onSurfaceVariant,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Text(
                whenToUse,
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun CreateButton(onClick: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Box(Modifier.fillMaxWidth().height(1.dp).background(braidTokens().hairline))
    Row(
        Modifier
            .padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 16.dp)
            .navigationBarsPadding()
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(scheme.primary)
            .clickable(role = Role.Button, onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(BraidIcons.plus, size = 20.dp, color = scheme.onPrimary)
        Text(AgentTexts.CREATE, color = scheme.onPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
    }
}
