package app.braid.mobile.ui.picker

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.domain.chat.COMPUTER_BLOCK
import app.braid.mobile.domain.chat.FAVORITES_BLOCK
import app.braid.mobile.domain.chat.Followed
import app.braid.mobile.domain.chat.Picked
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.allowedCompanies
import app.braid.mobile.domain.chat.chooseConnection
import app.braid.mobile.domain.chat.chooseEntry
import app.braid.mobile.domain.chat.chooseLevel
import app.braid.mobile.domain.chat.chooseSwitch
import app.braid.mobile.domain.chat.chooseThinking
import app.braid.mobile.domain.chat.companyMarkId
import app.braid.mobile.domain.chat.effortControl
import app.braid.mobile.domain.chat.findChoice
import app.braid.mobile.domain.chat.isRestricted
import app.braid.mobile.domain.chat.modelBlocks
import app.braid.mobile.domain.chat.openingBlock
import app.braid.mobile.domain.chat.pickerSubtitle
import app.braid.mobile.domain.chat.pickerSwitches
import app.braid.mobile.domain.chat.pickerTitle
import app.braid.mobile.domain.chat.searchModels
import app.braid.mobile.domain.chat.withComputerBlock
import app.braid.mobile.domain.machines.ComputerPickerRow
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.machines.computerFavoriteId
import app.braid.mobile.domain.machines.computerPickerGroup
import app.braid.mobile.domain.machines.favoriteComputerRows
import app.braid.mobile.domain.machines.searchComputerRows
import app.braid.mobile.domain.request.CompanyModel
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection

/** O alvo que a folha mostra. [key] separa o que a pessoa pediu nele ("conversation", "router" ou o id do agente). */
internal data class SheetTarget(
    val key: String,
    val target: PickerTarget,
)

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val SheetRise = 48.dp
private val SheetCorner = 18.dp

/** A partir daqui a folha vira um diálogo no meio. */
private const val WIDE_SCREEN_DP = 768

/**
 * A folha do seletor de modelo (spec #509), a mesma por cima do chat (com o menu dos agentes) e em quem pede um modelo. Ela
 * não guarda a escolha: mostra o alvo que recebe e avisa o que a pessoa tocou. Fechar não muda nada. O voltar do sistema fecha
 * só a camada de cima: o menu, o texto da busca, o campo, a folha.
 */
@Composable
internal fun ModelPickerSheet(
    target: SheetTarget,
    options: ModelOptions,
    privateProviders: List<ModelProvider>,
    /** A escolha pedida para o alvo; `null` sem modelo próprio. */
    asked: ModelSelection?,
    memory: PickerMemory,
    /** O que a conversa usa agora, para quem a segue. */
    conversation: ModelSelection?,
    favorites: List<String>,
    error: String?,
    /** O menu dos agentes; sem ele o botão do alvo não abre nada. */
    menu: AgentMenuModel?,
    /** O modelo do computador que a conversa usa agora (ADR 0093); só quem escolhe o modelo da conversa o leva. */
    computerChosen: LocalModelChoice?,
    /** O toque num modelo de um computador ligado: só o seletor da conversa o tem; nos demais a aba só se lê. */
    onPickComputer: ((ComputerPickerRow) -> Unit)?,
    onChange: (ModelSelection?, PickerMemory) -> Unit,
    onToggleFavorite: (String) -> Unit,
    /** O "+" da faixa: abre Provedores, com a folha já fechada. Nulo onde sair da tela perderia o que está sendo preenchido. */
    onAddProvider: (() -> Unit)?,
    onClose: () -> Unit,
) {
    // Os modelos dos computadores da pessoa, lidos a cada abertura: sem a leitura, o seletor segue sem a aba.
    val computerPicker: ComputerPickerViewModel = hiltViewModel()
    val read by computerPicker.read.collectAsStateWithLifecycle()
    val choosable = onPickComputer != null
    val computer = remember(read, choosable) { read?.let { computerPickerGroup(it.machines, it.catalog, choosable) } }
    LaunchedEffect(computerPicker) { computerPicker.load() }
    var menuOpen by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var searchFocused by remember { mutableStateOf(false) }
    var clearFocus by remember { mutableStateOf({}) }
    val closeTopLayer = {
        when {
            menuOpen -> menuOpen = false
            query.isNotEmpty() -> query = ""
            searchFocused -> clearFocus()
            else -> onClose()
        }
    }
    Dialog(
        onDismissRequest = closeTopLayer,
        properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        val focus = LocalFocusManager.current
        LaunchedEffect(focus) { clearFocus = { focus.clearFocus() } }
        // O véu é o da folha, na cor do fundo: sem o escurecimento da janela do diálogo por cima.
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        val reduced = rememberPickerReducedMotion()
        val entrance = remember { Animatable(if (reduced) 1f else 0f) }
        val veil = remember { Animatable(if (reduced) 1f else 0f) }
        LaunchedEffect(Unit) { entrance.animateTo(1f, tween(Motion.DURATION_SCREEN_MS, easing = EaseOut)) }
        LaunchedEffect(Unit) { veil.animateTo(1f, tween(Motion.SCRIM_OPEN_MS, easing = LinearEasing)) }
        val scheme = MaterialTheme.colorScheme
        val wide = LocalConfiguration.current.screenWidthDp >= WIDE_SCREEN_DP
        val keyboardOpen = WindowInsets.ime.getBottom(LocalDensity.current) > 0

        val companies =
            remember(options, target.target.kind, privateProviders) {
                allowedCompanies(options.companies, target.target.kind, privateProviders)
            }
        val chosen = asked?.let { findChoice(companies, it)?.model?.id }
        val blocks = remember(companies, favorites) { modelBlocks(companies, favorites) }
        val starredComputer = remember(computer, favorites) { favoriteComputerRows(computer, favorites) }
        val strip = remember(blocks, computer, starredComputer) { withComputerBlock(blocks, computer, starredComputer.size) }
        val computerFavorite = computerChosen?.let { computerFavoriteId(it.machineId, it.modelId) in favorites }
        val followed = conversation?.let { Followed(it, options.companies) }
        val kind = target.target.kind
        val resultsList = rememberLazyListState()
        // A conversa e o padrão da pessoa não têm o que seguir: não há como ficar sem modelo neles.
        val follows = kind != PickerTargetKind.Conversation && kind != PickerTargetKind.Default
        // A aba à mostra. Favoritar ou escolher não a troca; ela só muda pela faixa ou com outro alvo.
        var tab by rememberSaveable(target.key) { mutableStateOf(openingBlock(blocks, asked, computerFavorite)) }
        // Uma aba que sumiu (os computadores ainda não chegaram, um alvo que não aceita o provedor) dá lugar à de abertura.
        val current = if (strip.any { it.id == tab }) tab else openingBlock(blocks, asked)
        val block = strip.firstOrNull { it.id == current }
        // A busca é só na aba à mostra; a faixa segue na tela, para trocar de aba sem perder o texto.
        val results =
            remember(block, favorites, query) { if (query.isBlank()) null else searchModels(block?.rows.orEmpty(), favorites, query) }
        val foundComputer =
            remember(current, computer, starredComputer, query) {
                when (current) {
                    COMPUTER_BLOCK -> searchComputerRows(computer?.rows.orEmpty(), query)
                    FAVORITES_BLOCK -> searchComputerRows(starredComputer, query)
                    else -> emptyList()
                }
            }
        val list =
            rememberSaveable(target.key, current, saver = LazyListState.Saver) { LazyListState(startIndex(block, asked, follows)) }
        val scroll = rememberPickerScroll(list, block, follows)

        // Outro alvo (pelo menu): busca limpa, a aba do modelo dele e o ícone se redesenha.
        val firstTarget = remember { target.key }
        var switched by remember { mutableStateOf(false) }
        var shownTarget by rememberSaveable { mutableStateOf(target.key) }
        LaunchedEffect(target.key) {
            if (target.key != firstTarget) switched = true
            if (target.key != shownTarget) {
                shownTarget = target.key
                query = ""
            }
        }
        LaunchedEffect(query, current) { resultsList.scrollToItem(0) }

        val apply = { picked: Picked? -> if (picked != null) onChange(picked.asked, picked.memory) }
        val pick = { model: CompanyModel, row: String ->
            // Na aba de um provedor a escolha é por ele, e a conexão pedida passa a ser essa.
            val byProvider = current != FAVORITES_BLOCK
            val through = if (byProvider) memory.copy(provider = model.connections.first().provider) else memory
            val picked = chooseEntry(asked, model, companies, through)
            if (results == null) {
                scroll.keep(row)
            } else {
                query = ""
                clearFocus()
                scroll.reveal(model.id)
            }
            apply(picked)
        }
        val pickComputer =
            onPickComputer?.let { choose ->
                { row: ComputerPickerRow ->
                    if (results != null) {
                        query = ""
                        clearFocus()
                    }
                    choose(row)
                }
            }

        Box(Modifier.fillMaxSize()) {
            Box(
                Modifier
                    .fillMaxSize()
                    .drawBehind { drawRect(scheme.background.copy(alpha = VEIL_ALPHA * veil.value)) }
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = onClose,
                    ).clearAndSetSemantics {},
            )
            Box(
                Modifier.fillMaxSize().imePadding().then(if (wide) Modifier.statusBarsPadding().padding(vertical = 32.dp) else Modifier),
                contentAlignment = if (wide) Alignment.Center else Alignment.BottomCenter,
            ) {
                val shape = if (wide) RoundedCornerShape(SheetCorner) else RoundedCornerShape(topStart = SheetCorner, topEnd = SheetCorner)
                val topGap = maxOf(48.dp, with(LocalDensity.current) { WindowInsets.statusBars.getTop(this).toDp() })
                val size =
                    when {
                        wide -> Modifier.width(420.dp).heightIn(max = 780.dp).fillMaxSize()
                        keyboardOpen -> Modifier.fillMaxSize().statusBarsPadding()
                        else -> Modifier.padding(top = topGap).widthIn(max = 640.dp).fillMaxSize()
                    }
                BoxWithConstraints(
                    size
                        .graphicsLayer {
                            alpha = entrance.value
                            translationY = SheetRise.toPx() * (1f - entrance.value)
                        }.shadow(12.dp, shape)
                        .clip(shape)
                        .background(scheme.surface)
                        .border(1.dp, scheme.outline, shape)
                        .pointerInput(Unit) { detectTapGestures { } }
                        .semantics { paneTitle = PickerTexts.DIALOG },
                ) {
                    val sheetHeight = maxHeight
                    val sheetWidth = maxWidth
                    // Com o menu por cima, o leitor de tela não anda pela folha atrás dele.
                    Column(
                        Modifier
                            .fillMaxSize()
                            .then(if (menuOpen) Modifier.clearAndSetSemantics {} else Modifier)
                            .then(if (wide) Modifier else Modifier.navigationBarsPadding()),
                    ) {
                        if (!wide) {
                            Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) {
                                Box(Modifier.size(36.dp, 4.dp).background(scheme.outlineVariant, RoundedCornerShape(2.dp)))
                            }
                        }
                        Header(
                            target = target,
                            options = companies,
                            asked = asked,
                            followed = followed,
                            menuOpen = menuOpen,
                            drawIcon = switched && !reduced,
                            reduced = reduced,
                            onMenu =
                                menu?.let {
                                    {
                                        clearFocus()
                                        menuOpen = !menuOpen
                                    }
                                },
                            onClose = onClose,
                            modifier = Modifier.padding(top = if (wide) 8.dp else 0.dp),
                        )
                        if (error != null) {
                            Text(
                                error,
                                Modifier.padding(start = 20.dp, end = 20.dp, bottom = 8.dp).semantics {
                                    liveRegion =
                                        LiveRegionMode.Assertive
                                },
                                color = scheme.error,
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                            )
                        }
                        ProviderStrip(
                            blocks = strip,
                            current = current,
                            onPick = { tab = it },
                            onAdd =
                                onAddProvider?.let { open ->
                                    {
                                        onClose()
                                        open()
                                    }
                                },
                        )
                        ModelList(
                            block = block,
                            results = results,
                            list = if (results == null) list else resultsList,
                            options = options,
                            asked = asked,
                            favorites = favorites,
                            computer = computer,
                            starredComputer = if (results == null) starredComputer else foundComputer,
                            computerChosen = computerChosen,
                            onPickComputer = pickComputer,
                            follow =
                                FollowRow(
                                    label = if (kind.isRestricted) PickerTexts.APP_MODEL else PickerTexts.FOLLOW_CONVERSATION,
                                    chosen = asked == null,
                                    onPick = { onChange(null, memory) },
                                ).takeIf { follows },
                            reduced = reduced,
                            onPick = pick,
                            onConnection = { connection, row ->
                                if (asked != null) {
                                    if (results == null) scroll.keep(row)
                                    apply(chooseConnection(asked, connection, companies, memory))
                                }
                            },
                            onStar = { modelId, row ->
                                if (results == null) scroll.keep(row)
                                onToggleFavorite(modelId)
                            },
                            modifier = Modifier.weight(1f),
                        )
                        // Com o teclado aberto o esforço sai, para os resultados aparecerem.
                        if (!keyboardOpen) {
                            EffortPanel(
                                control = effortControl(kind, asked, companies, memory, followed),
                                switches = pickerSwitches(kind, asked, companies),
                                reduced = reduced,
                                onLevel = { effort -> if (asked != null) apply(chooseLevel(asked, effort, memory)) },
                                onThink = { on -> if (asked != null && chosen != null) apply(chooseThinking(asked, chosen, on, memory)) },
                                onSwitch = { id, on -> if (asked != null) apply(chooseSwitch(asked, id, on, memory)) },
                            )
                        }
                        SearchBar(
                            query = query,
                            total = block?.count ?: 0,
                            found = results?.let { it.size + foundComputer.size },
                            onQuery = { query = it },
                            onFocus = { searchFocused = it },
                            onSubmit = {
                                val first = results?.firstOrNull()
                                if (first != null) {
                                    pick(first.model, "")
                                } else if (results != null) {
                                    foundComputer.firstOrNull()?.takeIf { it.selectable }?.let { pickComputer?.invoke(it) }
                                }
                            },
                        )
                    }
                    if (menu != null && menuOpen) {
                        AgentMenu(
                            // A ficha abre por cima do seletor, com o menu já fechado.
                            menu = menu.closing { menuOpen = false },
                            current = target.key,
                            width = minOf(334.dp, sheetWidth - 24.dp),
                            maxHeight = sheetHeight - 90.dp,
                            reduced = reduced,
                            onPick = { key ->
                                menuOpen = false
                                if (key != target.key) menu.onSelect(key)
                            },
                            onClose = { menuOpen = false },
                        )
                    }
                }
            }
        }
    }
}

private const val VEIL_ALPHA = 0.74f

/** O botão do alvo, o título e o modelo dele, e o X. */
@Composable
private fun Header(
    target: SheetTarget,
    options: List<ModelCompany>,
    asked: ModelSelection?,
    followed: Followed?,
    menuOpen: Boolean,
    drawIcon: Boolean,
    reduced: Boolean,
    onMenu: (() -> Unit)?,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val subtitle = pickerSubtitle(target.target.kind, asked, options, followed)
    val roleName = target.target.name.ifEmpty { PickerTexts.NEW_AGENT }
    val turn by animateFloatAsState(
        if (menuOpen) 180f else 0f,
        if (reduced) snap() else tween(Motion.SHEET_TOGGLE_MS, easing = EaseOut),
        label = "picker-chevron",
    )
    Row(
        modifier.fillMaxWidth().padding(start = 20.dp, end = 10.dp, top = 8.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val shape = RoundedCornerShape(14.dp)
        Row(
            Modifier
                .size(if (onMenu == null) 48.dp else 62.dp, 48.dp)
                .clip(shape)
                .background(if (menuOpen) scheme.surfaceVariant else scheme.surface)
                .border(1.dp, scheme.outlineVariant, shape)
                .then(if (onMenu == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onMenu))
                .clearAndSetSemantics {
                    contentDescription = if (onMenu == null) roleName else PickerTexts.switchAgent(roleName)
                    if (onMenu != null) {
                        stateDescription = if (menuOpen) "Aberto" else "Fechado"
                        role = Role.Button
                        onClick {
                            onMenu()
                            true
                        }
                    }
                },
            horizontalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AgentIcon(target.target.icon, size = 26.dp, color = scheme.onBackground, draw = drawIcon)
            if (onMenu != null) {
                SvgIcon(
                    BraidIcons.chevronDown,
                    size = 16.dp,
                    color = scheme.onBackground,
                    modifier =
                        Modifier.graphicsLayer {
                            rotationZ =
                                turn
                        },
                )
            }
        }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Text(
                pickerTitle(target.target),
                Modifier.semantics { heading() },
                color = scheme.onBackground,
                fontFamily = BraidDisplayFont,
                fontSize = 20.sp,
                lineHeight = 24.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                subtitle.company?.let { BrandMark(companyMarkId(it, BRAND_ART.keys), 16.dp) }
                Text(
                    subtitle.name,
                    Modifier.weight(1f, fill = false),
                    color = scheme.onBackground,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                subtitle.detail?.let { Text("· $it", color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp, maxLines = 1) }
            }
        }
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onClose)
                .semantics { contentDescription = PickerTexts.CLOSE },
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(BraidIcons.close, size = 22.dp, color = scheme.onBackground, strokeWidth = 1.8f)
        }
    }
}

/** "Buscar em N modelos": com texto, a contagem e o limpar. A tecla de buscar do teclado escolhe o primeiro resultado. */
@Composable
private fun SearchBar(
    query: String,
    total: Int,
    found: Int?,
    onQuery: (String) -> Unit,
    onFocus: (Boolean) -> Unit,
    onSubmit: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    LaunchedEffect(focused) { onFocus(focused) }
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier.fillMaxWidth().height(1.dp).background(
            app.braid.mobile.core.designsystem
                .braidTokens()
                .hairline,
        ),
    )
    Row(
        Modifier
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
            .fillMaxWidth()
            .height(44.dp)
            .border(if (focused) 2.dp else 1.dp, if (focused) scheme.onBackground else scheme.outlineVariant, shape)
            .padding(start = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(
            listOf(SvgPart(svgCircle(11f, 11f, 8f)), SvgPart("m21 21-4.3-4.3")),
            size = 18.dp,
            color = scheme.onSurfaceVariant,
        )
        BasicTextField(
            value = query,
            onValueChange = onQuery,
            singleLine = true,
            interactionSource = interaction,
            textStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 16.sp, lineHeight = 22.sp, color = scheme.onBackground),
            cursorBrush = SolidColor(scheme.onBackground),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
            modifier = Modifier.weight(1f).semantics { contentDescription = PickerTexts.SEARCH },
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) {
                        Text(
                            PickerTexts.searchPlaceholder(total),
                            color = scheme.onSurfaceVariant,
                            fontSize = 16.sp,
                            lineHeight = 22.sp,
                            maxLines = 1,
                        )
                    }
                    inner()
                }
            },
        )
        if (found != null) {
            Text(
                PickerTexts.modelCount(found),
                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                maxLines = 1,
            )
        }
        if (query.isNotEmpty()) {
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) { onQuery("") }
                    .semantics { contentDescription = PickerTexts.CLEAR_SEARCH },
                contentAlignment = Alignment.Center,
            ) {
                SvgIcon(BraidIcons.close, size = 16.dp, color = scheme.onSurfaceVariant)
            }
        } else {
            Box(Modifier.size(2.dp))
        }
    }
}
