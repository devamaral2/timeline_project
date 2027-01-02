package app.braid.mobile.ui.shell

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidDisplayFont
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidSansFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidBrand
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.scaledSpring
import app.braid.mobile.core.designsystem.svgCircle
import app.braid.mobile.domain.executor.ViewMode
import kotlinx.coroutines.delay

/** A mola padrão do `fadeIn` e do `fadeOut` (`StiffnessMediumLow`), na escala do Motion. */
private val FadeSpring = scaledSpring<Float>(Spring.StiffnessMediumLow)

/** A configuração só volta ao início depois de o menu fechar, para não trocar de corpo no meio da saída. */
private const val SETTINGS_RESET_DELAY_MS = Motion.MENU_SETTLE_MS.toLong()

private val SearchGlyph = listOf(SvgPart("m21 21-4.34-4.34"), SvgPart(svgCircle(11f, 11f, 8f)))

/** A engrenagem de duas linhas do web (`TwoLineSliders`). */
private val Sliders = listOf(SvgPart("M3 8h7M14 8h7M14 6v4"), SvgPart("M3 16h7M14 16h7M10 14v4"))

/** A coluna com o nome da faceta, a rolagem das fileiras e a ponta apagada do trilho, como no `section-menu.module.css`. */
private val FacetLabelWidth = 100.dp
private val FacetRowHeight = 44.dp
private val FacetsMaxHeight = 352.dp

/** O que a gaveta deixa da altura da tela para o resto (o cabeçalho, a busca e as abas), como o `100dvh - 300px` do web. */
private val FacetsReservedHeight = 300.dp
private val ChipHeight = 36.dp
private val RailFade = 28.dp
private const val EMPTY_CHIP_ALPHA = 0.45f

/** A fileira "Quem" é do shell e só existe nos artefatos: Você e Agentes. Agenda e Tarefas só têm tarefa de pessoa. */
private const val WHO_FACET_ID = "who"

/**
 * O corpo do menu da seção, que a dock mostra acima das abas quando se toca de novo na aba atual: o nome da seção com a
 * contagem, "Limpar", a engrenagem, uma fileira de fichas por faceta (a primeira, "Quem", é do shell) e a busca.
 * "Quem" começa com as duas fichas marcadas. Quando as fichas não cabem na largura, todas as fileiras rolam de lado
 * juntas, e só os nomes das facetas ficam parados.
 * Marcar uma ficha não fecha o menu, para a pessoa combinar várias; a engrenagem troca o corpo pela configuração.
 */
@Composable
fun SectionMenuBody(
    tab: MainTab,
    model: SectionMenuModel?,
    mode: ViewMode,
    open: Boolean,
    onSelectMode: (ViewMode) -> Unit,
    onClose: () -> Unit,
    /** O campo de busca tem o foco: o teclado sobe e o corpo mostra só os filtros escolhidos e o campo. */
    searching: Boolean,
    onSearchingChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    /** O nome da seção no cabeçalho; a lista de Execuções usa a barra da Agenda mas se chama pelo próprio nome. */
    title: String = tab.label,
) {
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current

    /** Tira o foco do campo e esconde o teclado: a gaveta volta inteira. */
    fun collapseKeyboard() {
        focusManager.clearFocus()
        keyboard?.hide()
    }
    var settingsOpen by rememberSaveable { mutableStateOf(false) }
    val settings = model?.settings.orEmpty()
    val lower = title.lowercase()

    // Fechar a gaveta sempre tira o foco do campo e esconde o teclado.
    LaunchedEffect(open) {
        if (!open) {
            collapseKeyboard()
            delay(SETTINGS_RESET_DELAY_MS)
            settingsOpen = false
        }
    }
    // O teclado que subiu e sumiu sozinho (voltar do sistema, a tecla dele, um teclado flutuante dispensado) leva o foco junto.
    val keyboardOpen = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    var keyboardSeen by remember { mutableStateOf(false) }
    LaunchedEffect(searching, keyboardOpen) {
        val track = trackKeyboard(searching, keyboardOpen, keyboardSeen)
        keyboardSeen = track.seen
        if (track.collapse) collapseKeyboard()
    }
    // Sem configuração (a tela mudou) o corpo volta às fichas.
    if (settings.isEmpty() && settingsOpen) settingsOpen = false

    // O padrão são os dois marcados. Com os dois, tocar numa ficha a desmarca e fica a outra; com um só, qualquer toque
    // devolve os dois (ninguém marcado não existe).
    val hasWho = tab == MainTab.Documents
    val narrowedWho = hasWho && mode != ViewMode.All

    fun pickWho(other: ViewMode) = onSelectMode(if (narrowedWho) ViewMode.All else other)
    val who =
        SectionFacet(
            id = WHO_FACET_ID,
            label = "Quem",
            options =
                listOf(
                    SectionFacetOption("human", "Você", mode != ViewMode.Agent, empty = false) { pickWho(ViewMode.Agent) },
                    SectionFacetOption("agent", "Agentes", mode != ViewMode.Human, empty = false) { pickWho(ViewMode.Human) },
                ),
            narrowing = narrowedWho,
        )
    val allFacets = (if (hasWho) listOf(who) else emptyList()) + model?.facets.orEmpty()
    val filtered = model?.filtered == true || narrowedWho
    val count =
        model?.count?.let { shown -> model.total?.let { "$shown de $it" } ?: shown.toString() }

    Column(
        modifier
            .fillMaxWidth()
            .semantics { contentDescription = "Opções de $lower" }
            .padding(9.dp),
    ) {
        // No modo de busca o cabeçalho sai: sobram o trilho dos filtros escolhidos e o campo.
        if (!searching) {
            Header(
                title = title,
                count = count,
                hasSettings = settings.isNotEmpty(),
                settingsOpen = settingsOpen,
                filtered = filtered,
                lower = lower,
                onToggleSettings = { settingsOpen = !settingsOpen },
                onClear = {
                    model?.onClear?.invoke()
                    if (hasWho) onSelectMode(ViewMode.All)
                },
            )
        }
        AnimatedContent(
            targetState = settingsOpen,
            transitionSpec = { fadeIn(FadeSpring) togetherWith fadeOut(FadeSpring) },
            label = "menuPane",
        ) { inSettings ->
            if (inSettings) {
                SettingsPane(settings = settings)
            } else {
                FiltersPane(
                    facets = allFacets,
                    search = model?.search,
                    searching = searching,
                    onSearchingChange = onSearchingChange,
                    onCollapse = ::collapseKeyboard,
                    onSubmit = {
                        collapseKeyboard()
                        onClose()
                    },
                )
            }
        }
    }
}

@Composable
private fun Header(
    title: String,
    count: String?,
    hasSettings: Boolean,
    settingsOpen: Boolean,
    filtered: Boolean,
    lower: String,
    onToggleSettings: () -> Unit,
    onClear: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(start = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        if (settingsOpen) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                IconCircle(BraidIcons.chevronLeft, "Voltar para os filtros", outlined = true, onClick = onToggleSettings)
                Text(
                    text = "Configurar $lower".uppercase(),
                    modifier = Modifier.semantics { heading() },
                    color = scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontWeight = FontWeight.Medium,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    letterSpacing = 0.12.em,
                )
            }
        } else {
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = title,
                    modifier = Modifier.semantics { heading() },
                    color = scheme.onBackground,
                    fontFamily = BraidDisplayFont,
                    fontSize = 22.sp,
                    lineHeight = 28.sp,
                    letterSpacing = (-0.01).em,
                )
                if (count != null) {
                    Text(
                        text = count,
                        modifier = Modifier.padding(bottom = 4.dp),
                        color = scheme.onSurfaceVariant,
                        fontFamily = BraidMonoFont,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                    )
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (filtered) ClearButton(onClear)
                if (hasSettings) IconCircle(Sliders, "Configurar $lower", outlined = false, onClick = onToggleSettings)
            }
        }
    }
}

/** "Limpar": o botão de texto do cabeçalho, na cor de destaque da marca; o nome para o leitor de tela é "Limpar filtros". */
@Composable
private fun ClearButton(onClear: () -> Unit) {
    Box(
        Modifier
            .heightIn(min = 44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClear)
            .semantics { contentDescription = "Limpar filtros" }
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "Limpar",
            modifier = Modifier.clearAndSetSemantics {},
            color = braidTokens().brandAccent,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/** O botão redondo do cabeçalho: a engrenagem (44dp, fundo secundário) ou o voltar da configuração (36dp, contorno). */
@Composable
private fun IconCircle(
    icon: List<SvgPart>,
    description: String,
    outlined: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val size = if (outlined) 36.dp else 44.dp
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(size)
                .clip(CircleShape)
                .then(
                    if (outlined) {
                        Modifier.border(
                            1.dp,
                            scheme.outline,
                            CircleShape,
                        )
                    } else {
                        Modifier.background(scheme.secondary, CircleShape)
                    },
                ),
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(icon, size = 20.dp, color = if (outlined) scheme.onSurfaceVariant else scheme.onBackground, strokeWidth = 1.75f)
        }
    }
}

@Composable
private fun FiltersPane(
    facets: List<SectionFacet>,
    search: SectionSearch?,
    searching: Boolean,
    onSearchingChange: (Boolean) -> Unit,
    onCollapse: () -> Unit,
    onSubmit: () -> Unit,
) {
    // Como o `max-height: min(352px, 100dvh - 300px - safe-area)` do web: a altura da tela manda quando ela é pouca.
    val screenHeight = LocalConfiguration.current.screenHeightDp.dp
    val navigationBar = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    val maxHeight = minOf(FacetsMaxHeight, screenHeight - FacetsReservedHeight - navigationBar).coerceAtLeast(FacetRowHeight)
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (searching) {
            ChosenRail(chosenOptions(facets))
        } else {
            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = maxHeight)
                    .verticalScroll(rememberScrollState())
                    .semantics { contentDescription = "Filtros" },
            ) {
                FacetRows(facets)
            }
        }
        // O campo fica no mesmo lugar da árvore nos dois modos: o foco (e o teclado) sobrevivem à troca de corpo.
        search?.let { field ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(field, onFocusChange = onSearchingChange, onSubmit = onSubmit, modifier = Modifier.weight(1f))
                if (searching) CollapseKeyboardButton(onCollapse)
            }
        }
    }
}

/** O trilho dos filtros escolhidos de todas as facetas; cada ficha tem um X e tirá-la não fecha o teclado. Sem escolha, não há trilho. */
@Composable
private fun ChosenRail(chosen: List<ChosenOption>) {
    if (chosen.isEmpty()) return
    Row(
        Modifier
            .fillMaxWidth()
            .fadeRightEdge(RailFade)
            .horizontalScroll(rememberScrollState())
            .padding(start = 2.dp, end = 24.dp)
            .semantics { contentDescription = "Filtros escolhidos" },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for (item in chosen) FacetChip(item.option, removable = true)
    }
}

/** O botão redondo à direita do campo: tira o foco, esconde o teclado e a gaveta volta inteira. */
@Composable
private fun CollapseKeyboardButton(onClick: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(scheme.secondary, CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "Recolher o teclado" },
        contentAlignment = Alignment.Center,
    ) {
        SvgIcon(BraidIcons.chevronDown, size = 20.dp, color = scheme.onBackground, strokeWidth = 1.75f)
    }
}

/**
 * As fileiras: os nomes das facetas numa coluna fixa e, ao lado, as fichas numa área só, que rola de lado com todas as
 * fileiras juntas e some na ponta direita. Um `ScrollState` por fileira as deixaria andar cada uma por si.
 */
@Composable
private fun FacetRows(facets: List<SectionFacet>) {
    Row(Modifier.fillMaxWidth()) {
        Column(Modifier.width(FacetLabelWidth)) {
            for (facet in facets) FacetLabel(facet)
        }
        Column(
            Modifier
                .weight(1f)
                .fadeRightEdge(RailFade)
                .horizontalScroll(rememberScrollState())
                .padding(start = 2.dp, end = RailFade),
        ) {
            for (facet in facets) {
                Row(
                    Modifier.height(FacetRowHeight).semantics { contentDescription = facet.label },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    for (option in facet.options) FacetChip(option)
                }
            }
        }
    }
}

/** O nome da faceta, na altura da fileira dela; o leitor de tela o ouve pela fileira de fichas. */
@Composable
private fun FacetLabel(facet: SectionFacet) {
    val scheme = MaterialTheme.colorScheme
    Box(Modifier.height(FacetRowHeight).padding(start = 10.dp), contentAlignment = Alignment.CenterStart) {
        Text(
            text = facet.label.uppercase(),
            modifier = Modifier.clearAndSetSemantics {},
            color = if (facet.narrowing) scheme.onBackground else braidTokens().faint,
            fontFamily = BraidMonoFont,
            fontWeight = FontWeight.Medium,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
            maxLines = 1,
        )
    }
}

/** A ponta direita do trilho some num degradê: diz que há mais fichas para o lado. */
private fun Modifier.fadeRightEdge(width: Dp): Modifier =
    graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
        drawContent()
        val fade = width.toPx()
        drawRect(
            brush = Brush.horizontalGradient(0f to Color.Black, 1f to Color.Transparent, startX = size.width - fade, endX = size.width),
            blendMode = BlendMode.DstIn,
        )
    }

/**
 * A ficha: 36 dp de desenho dentro de 44 dp de toque. Escolhida, ganha a borda e o fundo da marca; "vazia" (não traria
 * nada com as outras escolhas) fica a 45% e ainda pode ser tocada.
 */
@Composable
private fun FacetChip(
    option: SectionFacetOption,
    removable: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val selected = option.selected
    Box(
        Modifier
            .height(FacetRowHeight)
            .alpha(if (option.empty) EMPTY_CHIP_ALPHA else 1f)
            .clip(RoundedCornerShape(FacetRowHeight / 2))
            .clickable(role = Role.Button, onClick = option.onToggle)
            .semantics {
                this.selected = selected
                if (removable) contentDescription = removeChosenLabel(option)
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .height(ChipHeight)
                .clip(CircleShape)
                .background(if (selected) braidTokens().brandSoft else Color.Transparent, CircleShape)
                .border(1.dp, if (selected) braidBrand() else scheme.outline, CircleShape)
                .padding(horizontal = 13.dp),
            contentAlignment = Alignment.Center,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = option.label,
                    modifier = if (removable) Modifier.clearAndSetSemantics {} else Modifier,
                    color = if (selected) scheme.onBackground else scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1,
                )
                if (removable) {
                    SvgIcon(
                        BraidIcons.close,
                        size = 14.dp,
                        color = scheme.onBackground,
                        strokeWidth = 2f,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
            }
        }
    }
}

@Composable
private fun SearchField(
    search: SectionSearch,
    onFocusChange: (Boolean) -> Unit,
    onSubmit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    var focused by remember { mutableStateOf(false) }
    val tint = if (focused) MaterialTheme.colorScheme.tertiary else scheme.onSurfaceVariant
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clip(CircleShape)
            .background(scheme.secondary)
            .then(if (focused) Modifier.border(1.dp, braidBrand(), CircleShape) else Modifier)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        SvgIcon(SearchGlyph, size = 18.dp, color = tint, strokeWidth = 1.75f, modifier = Modifier.clearAndSetSemantics {})
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            BasicTextField(
                value = search.value,
                onValueChange = search.onChange,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .onFocusChanged {
                            focused = it.isFocused
                            onFocusChange(it.isFocused)
                        }.semantics { contentDescription = search.label },
                singleLine = true,
                textStyle =
                    TextStyle(
                        color = scheme.onBackground,
                        fontFamily = BraidSansFont,
                        fontSize = 16.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                    ),
                cursorBrush = SolidColor(braidBrand()),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
            )
            if (search.value.isEmpty()) {
                Text(
                    text = search.label,
                    color = scheme.onSurfaceVariant,
                    fontSize = 16.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.clearAndSetSemantics {},
                )
            }
        }
    }
}

@Composable
private fun SettingsPane(settings: List<SectionSetting>) {
    Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
        for (setting in settings) {
            when (setting) {
                is SectionSetting.Switch -> SwitchSetting(setting)
                is SectionSetting.Segment -> ChoiceSetting(setting.label, setting.options, segmented = true)
                is SectionSetting.Toggles -> ChoiceSetting(setting.label, setting.options, segmented = false)
            }
        }
    }
}

@Composable
private fun SettingLabel(text: String) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = text.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontWeight = FontWeight.Medium,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
        Box(Modifier.weight(1f).size(width = 0.dp, height = 1.dp).background(scheme.outline))
    }
}

@Composable
private fun ChoiceSetting(
    label: String,
    options: List<SectionChoice>,
    segmented: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    Column {
        SettingLabel(label)
        Row(
            Modifier
                .padding(start = if (segmented) 10.dp else 0.dp)
                .then(if (segmented) Modifier.widthIn(max = 280.dp).fillMaxWidth() else Modifier)
                .clip(CircleShape)
                .then(if (segmented) Modifier.background(scheme.secondary, CircleShape).padding(3.dp) else Modifier),
            horizontalArrangement = Arrangement.spacedBy(if (segmented) 0.dp else 8.dp),
        ) {
            for (option in options) {
                Box(
                    Modifier
                        .then(if (segmented) Modifier.weight(1f) else Modifier)
                        .heightIn(min = if (segmented) 38.dp else 40.dp)
                        .clip(CircleShape)
                        .background(
                            if (option.selected) (if (segmented) scheme.background else scheme.secondaryContainer) else Color.Transparent,
                        ).then(if (!segmented) Modifier.border(1.dp, scheme.outline, CircleShape) else Modifier)
                        .clickable(role = Role.Button, onClick = option.onPick)
                        .semantics { selected = option.selected }
                        .padding(horizontal = 16.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(option.label, color = scheme.onBackground, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun SwitchSetting(setting: SectionSetting.Switch) {
    val scheme = MaterialTheme.colorScheme
    Column {
        SettingLabel(setting.label)
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(15.dp))
                .clickable(role = Role.Switch, onClick = setting.onToggle)
                .semantics { stateDescription = if (setting.on) "Ligado" else "Desligado" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier
                    .size(width = 44.dp, height = 26.dp)
                    .clip(CircleShape)
                    .background(if (setting.on) braidBrand() else scheme.secondaryContainer),
                contentAlignment = if (setting.on) Alignment.CenterEnd else Alignment.CenterStart,
            ) {
                Box(Modifier.padding(3.dp).size(20.dp).background(scheme.background, CircleShape))
            }
            if (setting.hint != null) {
                Text(setting.hint, color = scheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
            }
            Spacer(Modifier.weight(1f))
        }
    }
}
