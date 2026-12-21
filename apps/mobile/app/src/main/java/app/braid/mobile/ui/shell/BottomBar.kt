package app.braid.mobile.ui.shell

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.updateTransition
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.scaledSpring
import app.braid.mobile.ui.chat.BotState
import app.braid.mobile.ui.chat.FlightKind
import app.braid.mobile.ui.chat.HermesBotIcon
import app.braid.mobile.ui.chat.LocalHermesFlight
import app.braid.mobile.ui.chat.rememberReducedMotion

/** As seções do app, na ordem da barra inferior. O Painel não tem menu de opções ([hasMenu]). */
enum class MainTab(
    val label: String,
    val icon: List<SvgPart>,
    val hasMenu: Boolean = true,
) {
    Panel("Painel", BraidIcons.panelNav, hasMenu = false),
    Tasks("Tarefas", BraidIcons.tasksNav),
    Agenda("Agenda", BraidIcons.agendaNav),
    Documents("Artefatos", BraidIcons.documentsNav),
}

// As medidas do `shell.module.css` do web: abas de 64 dp com 8 dp em cima e embaixo (81 dp com o fio do alto), 6 dp
// nas pontas, e a pílula de 56 x 32 atrás do ícone.
private val TabHeight = 64.dp
private val TabsSide = 6.dp
private val TabsEdge = 8.dp
private val GlyphWidth = 56.dp
private val GlyphHeight = 32.dp

/** O ícone fica a 5 dp do alto da aba e o nome a 5 dp do pé: 32 + 4 + 18 no meio dos 64. */
private val GlyphInset = 5.dp

/** Os cantos de cima da faixa com o menu de opções aberto. */
private val MenuCorner = 22.dp

/** O miolo do Agente (`.commandCore` do web) e o disco que o voo do detalhe mede: o robô de 26 dp é 58% dele. */
private val AgentCore = 30.dp
private val FlightDisc = 45.dp

/** `--ease-out` do web. */
private val NavEasing: Easing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

// A pílula estica até a aba escolhida: a borda do lado do destino sai na frente e a outra a alcança.
private val PILL_LEAD_MS = Motion.ms(260)
private val PILL_TRAIL_MS = Motion.ms(460)

// O gesto do ícone da aba que virou a atual: 610 ms de desenho no conjunto (o último bloco do Painel sai aos 250 e leva 360).
private const val GESTURE_DESIGN_MS = 610
private val GESTURE_MS = Motion.ms(GESTURE_DESIGN_MS)
private const val GESTURE_DELAY = 100
private const val GESTURE_TILE_STEP = 50
private const val GESTURE_TILE_SPAN = 360
private const val GESTURE_CHECK_SPAN = 420
private const val GESTURE_SETTLE_SPAN = 380

// O robô do Agente acorda quando o chat abre: inclina para um lado, para o outro e assenta.
private val WAKE_MS = Motion.ms(560)
private const val WAKE_TILT = 14f

private const val GRID = 24f

/** O check das Tarefas é o segundo traço e vai de 8 a 21,5 na grade; com a ponta redonda, de 7 a 22,5. */
private const val TASKS_CHECK = 1
private const val CHECK_FROM = 7f
private const val CHECK_TO = 22.5f

/** O dia marcado da Agenda é o terceiro traço. */
private const val AGENDA_DAY = 2
private val AgendaDayOrigin = TransformOrigin(8.625f / GRID, 15.625f / GRID)

/** O centro de cada bloco do Painel, na ordem dos traços. */
private val PanelOrigins =
    listOf(
        TransformOrigin(7.25f / GRID, 8.25f / GRID),
        TransformOrigin(17.25f / GRID, 6f / GRID),
        TransformOrigin(17.25f / GRID, 16f / GRID),
        TransformOrigin(7.25f / GRID, 18.25f / GRID),
    )

// As molas padrão de cada API, na escala do Motion (`scaledSpring`): o mesmo amortecimento e o mesmo limite de
// visibilidade de quando não se passa mola nenhuma.
// `expand*`/`shrink*` e `fadeIn`/`fadeOut`: `StiffnessMediumLow`; o tamanho leva o limite de `IntSize`.
private val SizeSpring = scaledSpring(Spring.StiffnessMediumLow, IntSize.VisibilityThreshold)
private val FadeSpring = scaledSpring<Float>(Spring.StiffnessMediumLow)

// `animateDpAsState`, `animateColorAsState` e `animateFloatAsState`: `StiffnessMedium`, com o limite de cada tipo.
private val DpSpring = scaledSpring(visibilityThreshold = Dp.VisibilityThreshold)
private val ColorSpring = scaledSpring<Color>()
private val FloatSpring = scaledSpring(visibilityThreshold = 0.01f)

/**
 * A barra inferior é uma faixa presa ao chão, da largura da tela, com um fio no alto: Painel, Tarefas, Agenda,
 * Artefatos e, por último, o Agente. Toda aba tem ícone e nome; a atual ganha a pílula `brandSoft` atrás do ícone, o
 * ícone em `brandAccent` e o nome em peso 600. A pílula é uma só e desliza até a aba escolhida.
 *
 * Tocar de novo na aba atual abre o menu da seção (o Painel não tem): a faixa cresce para cima, ganha os cantos de
 * cima e a borda inteira e mostra [menu] acima das abas. [filtered] acende o ponto na aba atual: há busca, ficha ou
 * executor escolhido.
 */
@Composable
fun BraidBottomBar(
    current: MainTab,
    menuOpen: Boolean,
    filtered: Boolean,
    onSelectTab: (MainTab) -> Unit,
    onAgent: () -> Unit,
    modifier: Modifier = Modifier,
    /** O estado do robô da aba do Agente, que acompanha o chat mesmo fechado. */
    bot: BotState = BotState.Idle,
    /**
     * O campo de busca do menu tem o foco: o teclado sobe, a faixa fica logo acima dele (pelas janelas de inserção do
     * teclado, seja qual for o teclado) e perde as abas; sobram o menu e o campo.
     */
    searching: Boolean = false,
    /** Com o chat aberto a pílula vai para o Agente e a seção de onde se veio volta à cor das outras. */
    chatOpen: Boolean = false,
    menu: @Composable () -> Unit = {},
) {
    val scheme = MaterialTheme.colorScheme
    val corner by animateDpAsState(if (menuOpen) MenuCorner else 0.dp, DpSpring, label = "navCorner")
    val frame by animateFloatAsState(if (menuOpen) 1f else 0f, FloatSpring, label = "navFrame")
    val shape = RoundedCornerShape(topStart = corner, topEnd = corner)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(scheme.surface)
                .border(1.dp, scheme.outline.copy(alpha = scheme.outline.alpha * frame), shape)
                // O toque nas margens da faixa não passa para a tela por baixo.
                .pointerInput(Unit) { detectTapGestures(onTap = {}) }
                .windowInsetsPadding(if (searching) WindowInsets.ime.union(WindowInsets.navigationBars) else WindowInsets.navigationBars),
    ) {
        HorizontalHairline()
        AnimatedVisibility(
            visible = menuOpen,
            enter = expandVertically(SizeSpring, expandFrom = Alignment.Bottom) + fadeIn(FadeSpring),
            exit = shrinkVertically(SizeSpring, shrinkTowards = Alignment.Bottom) + fadeOut(FadeSpring),
        ) {
            Column {
                menu()
                if (!searching) HorizontalHairline()
            }
        }
        // No modo de busca as abas somem: o campo fica logo acima do teclado.
        if (!searching) {
            NavTabs(
                current = current,
                filtered = filtered,
                menuOpen = menuOpen,
                chatOpen = chatOpen,
                bot = bot,
                onSelectTab = onSelectTab,
                onAgent = onAgent,
            )
        }
    }
}

@Composable
private fun HorizontalHairline() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outline))
}

/** A borda da pílula: a que [leads] sai na frente; sem animações do sistema, ela pula. */
private fun pillEdge(
    leads: Boolean,
    reduced: Boolean,
): FiniteAnimationSpec<Float> = if (reduced) snap() else tween(if (leads) PILL_LEAD_MS else PILL_TRAIL_MS, easing = NavEasing)

@Composable
private fun NavTabs(
    current: MainTab,
    filtered: Boolean,
    menuOpen: Boolean,
    chatOpen: Boolean,
    bot: BotState,
    onSelectTab: (MainTab) -> Unit,
    onAgent: () -> Unit,
) {
    val pillColor = braidTokens().brandSoft
    val reduced = rememberReducedMotion()
    val slots = MainTab.entries.size + 1
    // Com o chat aberto a pílula vai para o Agente, a última aba.
    val slot = if (chatOpen) slots - 1 else current.ordinal
    val pill = updateTransition(slot, label = "navPill")
    val pillStart by pill.animateFloat(
        transitionSpec = { pillEdge(leads = targetState < initialState, reduced = reduced) },
        label = "navPillStart",
    ) { it.toFloat() }
    val pillEnd by pill.animateFloat(
        transitionSpec = { pillEdge(leads = targetState > initialState, reduced = reduced) },
        label = "navPillEnd",
    ) { it.toFloat() }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .drawBehind {
                    val side = TabsSide.toPx()
                    val step = (size.width - side * 2) / slots
                    val half = GlyphWidth.toPx() / 2
                    val left = side + pillStart * step + step / 2 - half
                    val right = side + pillEnd * step + step / 2 + half
                    drawRoundRect(
                        color = pillColor,
                        topLeft = Offset(left, (TabsEdge + GlyphInset).toPx()),
                        size = Size((right - left).coerceAtLeast(0f), GlyphHeight.toPx()),
                        cornerRadius = CornerRadius(GlyphHeight.toPx() / 2),
                    )
                }.padding(horizontal = TabsSide, vertical = TabsEdge)
                .height(TabHeight),
    ) {
        for (tab in MainTab.entries) {
            val selected = tab == current
            // Com o chat aberto nenhuma seção fica acesa: a pílula está no Agente.
            val lit = selected && !chatOpen
            NavTab(
                label = tab.label,
                lit = lit,
                description = tab.label,
                selected = selected,
                // Na aba atual o toque abre ou fecha o menu da seção.
                state = if (selected && tab.hasMenu) (if (menuOpen) "Menu aberto" else "Menu fechado") else null,
                role = Role.Tab,
                onClick = { onSelectTab(tab) },
            ) { ink ->
                SectionGlyph(tab = tab, ink = ink, lit = lit)
                FilterDot(
                    visible = filtered && lit,
                    ring = pillColor,
                    modifier = Modifier.align(Alignment.TopEnd).offset(x = (-7).dp, y = (-1).dp),
                )
            }
        }
        NavTab(
            label = "Agente",
            lit = chatOpen,
            description = if (chatOpen) "Fechar chat com IA" else "Buscar e criar",
            selected = null,
            state = null,
            role = Role.Button,
            onClick = onAgent,
        ) { ink ->
            AgentGlyph(bot = bot, ink = ink, chatOpen = chatOpen)
        }
    }
}

/**
 * Uma aba: o ícone na caixa de 56 x 32 (onde a pílula pousa) e o nome embaixo. [lit] é a aba acesa; [selected] é o que
 * o leitor de tela ouve (nulo no Agente, que é um botão) e [state], o estado do menu da seção.
 */
@Composable
private fun RowScope.NavTab(
    label: String,
    lit: Boolean,
    description: String,
    selected: Boolean?,
    state: String?,
    role: Role,
    onClick: () -> Unit,
    glyph: @Composable BoxScope.(ink: Color) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val press by animateFloatAsState(if (pressed) 0.94f else 1f, FloatSpring, label = "navPress")
    val ink by animateColorAsState(if (lit) braidTokens().brandAccent else scheme.onSurfaceVariant, ColorSpring, label = "navInk")
    val name by animateColorAsState(if (lit) scheme.onBackground else scheme.onSurfaceVariant, ColorSpring, label = "navName")
    Box(
        modifier =
            Modifier
                .weight(1f)
                .height(TabHeight)
                .clickable(interactionSource = source, indication = null, role = role, onClick = onClick)
                .semantics {
                    contentDescription = description
                    if (selected != null) this.selected = selected
                    if (state != null) stateDescription = state
                },
    ) {
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = GlyphInset)
                    .size(GlyphWidth, GlyphHeight)
                    .graphicsLayer {
                        scaleX = press
                        scaleY = press
                    },
            contentAlignment = Alignment.Center,
        ) {
            glyph(ink)
        }
        Text(
            text = label,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = GlyphInset).clearAndSetSemantics {},
            color = name,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            fontWeight = if (lit) FontWeight.SemiBold else FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * O gesto de chegada, de 0 a 1: corre quando a aba vira a acesa (trocando de seção ou fechando o chat), nunca na
 * primeira vez que a barra aparece, para a tela não abrir animando. Sem animações do sistema, não corre.
 */
@Composable
private fun rememberArrival(lit: Boolean): () -> Float {
    val reduced = rememberReducedMotion()
    val arrival = remember { Animatable(1f) }
    val seen = remember { booleanArrayOf(false) }
    LaunchedEffect(lit) {
        val first = !seen[0]
        seen[0] = true
        if (lit && !first && !reduced) {
            arrival.snapTo(0f)
            arrival.animateTo(1f, tween(GESTURE_MS, easing = LinearEasing))
        } else {
            arrival.snapTo(1f)
        }
    }
    return { arrival.value }
}

/** Quanto de um gesto já andou: [delay] e [span] em ms de desenho, dentro dos 610 do conjunto. */
private fun gesture(
    arrival: Float,
    delay: Int,
    span: Int,
): Float = NavEasing.transform(((arrival * GESTURE_DESIGN_MS - delay) / span).coerceIn(0f, 1f))

/**
 * O ícone de uma seção: 26 dp na grade de 24 (a Agenda, mais alta por causa das argolas, vai em 24 com o traço
 * compensado). Cada traço é uma camada, para fazer o gesto do que a seção guarda quando ela vira a atual: os blocos do
 * Painel chegam um a um, o check das Tarefas se desenha, o dia da Agenda marca e as camadas dos Artefatos assentam.
 */
@Composable
private fun SectionGlyph(
    tab: MainTab,
    ink: Color,
    lit: Boolean,
) {
    val arrival = rememberArrival(lit)
    val layers = remember(tab) { tab.icon.map { listOf(it) } }
    val agenda = tab == MainTab.Agenda
    val size = if (agenda) 24.dp else 26.dp
    Box(Modifier.size(size)) {
        layers.forEachIndexed { part, layer ->
            SvgIcon(
                layer,
                modifier = Modifier.navGesture(tab, part, arrival),
                size = size,
                color = ink,
                strokeWidth = if (agenda) 1.9f else 1.75f,
            )
        }
    }
}

private fun Modifier.navGesture(
    tab: MainTab,
    part: Int,
    arrival: () -> Float,
): Modifier =
    if (tab == MainTab.Tasks) {
        if (part != TASKS_CHECK) {
            this
        } else {
            // O check corre da esquerda para a direita, então revelar pela largura é desenhá-lo.
            drawWithContent {
                val progress = arrival()
                if (progress >= 1f) {
                    drawContent()
                } else {
                    val drawn = gesture(progress, GESTURE_DELAY, GESTURE_CHECK_SPAN)
                    clipRect(right = size.width * (CHECK_FROM + (CHECK_TO - CHECK_FROM) * drawn) / GRID) {
                        this@drawWithContent.drawContent()
                    }
                }
            }
        }
    } else {
        graphicsLayer {
            val progress = arrival()
            if (progress >= 1f) return@graphicsLayer
            when (tab) {
                MainTab.Panel -> {
                    val shown = gesture(progress, GESTURE_DELAY + part * GESTURE_TILE_STEP, GESTURE_TILE_SPAN)
                    alpha = shown
                    scaleX = 0.3f + 0.7f * shown
                    scaleY = 0.3f + 0.7f * shown
                    transformOrigin = PanelOrigins.getOrElse(part) { TransformOrigin.Center }
                }
                MainTab.Agenda -> {
                    if (part == AGENDA_DAY) {
                        val shown = gesture(progress, GESTURE_DELAY, GESTURE_SETTLE_SPAN)
                        scaleX = shown
                        scaleY = shown
                        transformOrigin = AgendaDayOrigin
                    }
                }
                MainTab.Documents -> {
                    // A camada de cima desce 3 px da grade, a de baixo sobe 2; a do meio não se mexe.
                    val from =
                        when (part) {
                            0 -> -3f
                            2 -> 2f
                            else -> 0f
                        }
                    translationY = from * (1f - gesture(progress, GESTURE_DELAY, GESTURE_SETTLE_SPAN)) * size.width / GRID
                }
                MainTab.Tasks -> Unit
            }
        }
    }

/** A inclinação do robô, em graus: ele acorda quando o chat abre, nunca na primeira vez que a barra aparece. */
@Composable
private fun rememberWake(chatOpen: Boolean): () -> Float {
    val reduced = rememberReducedMotion()
    val tilt = remember { Animatable(0f) }
    val seen = remember { booleanArrayOf(false) }
    LaunchedEffect(chatOpen) {
        val first = !seen[0]
        seen[0] = true
        if (chatOpen && !first && !reduced) {
            tilt.animateTo(-WAKE_TILT, tween(WAKE_MS * 3 / 10, easing = NavEasing))
            tilt.animateTo(WAKE_TILT * 0.6f, tween(WAKE_MS * 3 / 10, easing = NavEasing))
            tilt.animateTo(0f, tween(WAKE_MS * 4 / 10, easing = NavEasing))
        } else {
            tilt.snapTo(0f)
        }
    }
    return { tilt.value }
}

/**
 * O robô do Hermes no lugar do ícone da aba do Agente, na cor dos vizinhos e sem o disco; o erro segue com o disco
 * vermelho. Acompanha o chat mesmo fechado ([bot]) e não sai da barra quando o chat abre. Avisa ao voo do detalhe onde
 * está (um disco de 45 dp em volta dele) e fica escondido enquanto o robô voa até o campo de um detalhe ou volta de lá.
 */
@Composable
private fun AgentGlyph(
    bot: BotState,
    ink: Color,
    chatOpen: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    val flight = LocalHermesFlight.current
    val kind = flight?.current?.kind
    val hidden = kind == FlightKind.Dock || kind == FlightKind.Undock
    val disc = with(LocalDensity.current) { FlightDisc.toPx() }
    val wake = rememberWake(chatOpen)
    val failed = bot == BotState.Error
    Box(
        modifier =
            Modifier
                .size(AgentCore)
                .onGloballyPositioned { flight?.buttonMoved(Rect(it.boundsInRoot().center, disc / 2)) }
                .graphicsLayer {
                    alpha = if (hidden) 0f else 1f
                    rotationZ = wake()
                }.then(if (failed) Modifier.background(scheme.error, CircleShape) else Modifier)
                .clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) {
        HermesBotIcon(bot, size = if (failed) 18.dp else 26.dp, color = if (failed) scheme.onError else ink)
    }
}

/** O ponto da aba atual: há busca ou filtro ativo na tela (7 dp, com um aro da cor da pílula). */
@Composable
private fun FilterDot(
    visible: Boolean,
    ring: Color,
    modifier: Modifier = Modifier,
) {
    val scale by animateFloatAsState(if (visible) 1f else 0f, FloatSpring, label = "filterDot")
    Box(
        modifier
            .size(11.dp)
            .scale(scale)
            .background(ring, CircleShape)
            .padding(2.dp)
            .background(braidTokens().brandAccent, CircleShape)
            .semantics { if (visible) contentDescription = "Filtro ativo" },
    )
}
