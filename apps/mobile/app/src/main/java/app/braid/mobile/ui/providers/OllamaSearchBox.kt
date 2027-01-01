package app.braid.mobile.ui.providers

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.FIRST_VERSIONS
import app.braid.mobile.domain.machines.MAX_OLLAMA_QUERY
import app.braid.mobile.domain.machines.OllamaModel
import app.braid.mobile.domain.machines.OllamaTags
import app.braid.mobile.domain.machines.OllamaVersion
import app.braid.mobile.domain.machines.ollamaDetail
import app.braid.mobile.domain.machines.ollamaVersions

private val FieldCorner = RoundedCornerShape(24.dp)
private val ChipCorner = RoundedCornerShape(8.dp)

/**
 * Procurar por palavra outros modelos na biblioteca do Ollama (ADR 0100), como o `ollama-search.tsx` do web: as famílias que casam
 * e, na aberta, as versões com o disco e a RAM de cada uma. Com mais de um computador, a pessoa escolhe em qual baixar.
 */
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
internal fun OllamaSearchBox(
    state: ComputerRowState,
    actions: ServiceRowActions,
) {
    val scheme = MaterialTheme.colorScheme
    val search = state.ollama
    val view = remember { BringIntoViewRequester() }
    Column(
        Modifier.fillMaxWidth().bringIntoViewRequester(view),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            ComputerModelTexts.OLLAMA_SEARCH,
            Modifier.clearAndSetSemantics {},
            color = scheme.onBackground,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        OllamaField(search.query, actions.onSearchOllama, view)
        val found = search.found
        if (found != null && state.targets.size > 1) {
            Text(ComputerModelTexts.OLLAMA_TARGET, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
            FlowRow(
                Modifier.fillMaxWidth().selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (group in state.targets) {
                    TargetChip(group.machineName, group.machineId == state.target?.machineId) {
                        actions.onChooseOllamaTarget(group.machineId)
                    }
                }
            }
        }
        when (found) {
            null -> Unit
            OllamaRead.Loading -> Status(ComputerModelTexts.OLLAMA_SEARCHING)
            is OllamaRead.Failed -> Failure(found.text)
            is OllamaRead.Ready ->
                if (found.value.isEmpty()) {
                    Status(ComputerModelTexts.OLLAMA_NONE)
                } else {
                    Column(Modifier.fillMaxWidth().semantics { contentDescription = ComputerModelTexts.OLLAMA_RESULTS }) {
                        for (model in found.value) {
                            key(model.name) { Family(model, state, actions) }
                        }
                    }
                }
        }
    }
}

/** O campo da busca: 48 dp, com o "x" que limpa e o "buscar" do teclado que só o fecha (a busca sai sozinha). */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun OllamaField(
    value: String,
    onChange: (String) -> Unit,
    view: BringIntoViewRequester,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val focus = LocalFocusManager.current
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    // A linha abre perto do pé da página: o campo com o foco sobe para ficar acima do teclado e da busca de serviços.
    LaunchedEffect(focused) {
        if (!focused) return@LaunchedEffect
        withFrameNanos {}
        view.bringIntoView()
    }
    BasicTextField(
        value = value,
        onValueChange = { onChange(it.take(MAX_OLLAMA_QUERY)) },
        singleLine = true,
        interactionSource = interaction,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = scheme.onBackground),
        cursorBrush = SolidColor(tokens.brandAccent),
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = ComputerModelTexts.OLLAMA_SEARCH },
        decorationBox = { field ->
            Row(
                Modifier
                    .heightIn(min = 48.dp)
                    .background(scheme.surface, FieldCorner)
                    .border(1.dp, if (focused) tokens.brand else scheme.outlineVariant, FieldCorner)
                    .padding(start = 16.dp, end = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(BraidIcons.search, size = 20.dp, color = scheme.onSurfaceVariant)
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) {
                        Text(
                            ComputerModelTexts.OLLAMA_PLACEHOLDER,
                            Modifier.clearAndSetSemantics {},
                            color = tokens.faint,
                            fontSize = 16.sp,
                        )
                    }
                    field()
                }
                if (value.isNotEmpty()) {
                    Box(
                        Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .clickable(role = Role.Button) { onChange("") }
                            .semantics { contentDescription = ComputerModelTexts.OLLAMA_CLEAR },
                        contentAlignment = Alignment.Center,
                    ) {
                        SvgIcon(BraidIcons.close, size = 18.dp, color = scheme.onSurfaceVariant)
                    }
                }
            }
        },
    )
}

/** Um computador a escolher para o download: um de vários botões de rádio. */
@Composable
private fun TargetChip(
    name: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .clip(ChipCorner)
            .background(if (selected) scheme.surface else scheme.background)
            .border(if (selected) 2.dp else 1.dp, if (selected) braidTokens().brand else scheme.outlineVariant, ChipCorner)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(name, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Status(text: String) {
    Text(
        text,
        Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

@Composable
private fun Failure(text: String) {
    Text(
        text,
        Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** Uma família: o nome, o que o Ollama diz dela (em inglês), as versões e os downloads; aberta, as versões a baixar. */
@Composable
private fun Family(
    model: OllamaModel,
    state: ComputerRowState,
    actions: ServiceRowActions,
) {
    val scheme = MaterialTheme.colorScheme
    val open = state.ollama.open?.takeIf { it.name == model.name }
    val toggle = { actions.onToggleOllamaFamily(model.name) }
    Column(Modifier.fillMaxWidth()) {
        Hairline()
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = toggle)
                .semantics {
                    if (open != null) {
                        collapse {
                            toggle()
                            true
                        }
                    } else {
                        expand {
                            toggle()
                            true
                        }
                    }
                }.padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(model.name, color = scheme.onBackground, fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
                model.description?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp) }
                ollamaDetail(model)?.let { Text(it, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp) }
            }
            SvgIcon(
                if (open != null) BraidIcons.chevronUp else BraidIcons.chevronDown,
                size = 20.dp,
                color = scheme.onSurfaceVariant,
            )
        }
        if (open != null) Versions(open, state, actions)
    }
}

@Composable
private fun Versions(
    open: OllamaFamily,
    state: ComputerRowState,
    actions: ServiceRowActions,
) {
    when (val read = open.versions) {
        OllamaRead.Loading -> Status(ComputerModelTexts.OLLAMA_LOADING_VERSIONS)
        is OllamaRead.Failed -> Failure(read.text)
        is OllamaRead.Ready -> VersionList(open, read.value, state, actions)
    }
}

@Composable
private fun VersionList(
    open: OllamaFamily,
    tags: OllamaTags,
    state: ComputerRowState,
    actions: ServiceRowActions,
) {
    val versions = ollamaVersions(tags, state.target)
    if (versions.isEmpty()) {
        Status(ComputerModelTexts.OLLAMA_NO_VERSIONS)
        return
    }
    val shown = if (open.all) versions else versions.take(FIRST_VERSIONS)
    val machineId = state.target?.machineId.orEmpty()
    Column(Modifier.fillMaxWidth().semantics { contentDescription = ComputerModelTexts.ollamaVersionsOf(open.name) }) {
        for (version in shown) {
            key(version.id) {
                VersionItem(version, "$machineId|${version.id}" in state.sending, state.errors["$machineId|${version.id}"], actions)
            }
        }
    }
    if (shown.size < versions.size) {
        ProvidersButton(
            ComputerModelTexts.ollamaMore(versions.size - shown.size),
            ButtonTone.Ghost,
            onClick = actions.onShowAllOllamaVersions,
            modifier = Modifier.heightIn(min = 48.dp),
        )
    }
}

/** Uma versão: a etiqueta, o disco e a RAM, o que ela já é no computador, ou o botão de baixar. */
@Composable
private fun VersionItem(
    version: OllamaVersion,
    sending: Boolean,
    error: String?,
    actions: ServiceRowActions,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(version.tag, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
            Text(version.needs, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
            version.known?.let {
                Text(
                    it,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
            error?.let { Failure(it) }
        }
        if (version.known == null) {
            ProvidersButton(
                ComputerModelTexts.DOWNLOAD,
                ButtonTone.Outline,
                onClick = { if (!sending) actions.onDownloadOllama(version) },
                modifier = Modifier.heightIn(min = 48.dp),
                description = version.label,
                enabled = !sending,
            )
        }
    }
}
