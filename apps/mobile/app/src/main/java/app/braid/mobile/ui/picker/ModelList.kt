package app.braid.mobile.ui.picker

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.COMPUTER_BLOCK
import app.braid.mobile.domain.chat.FAVORITES_BLOCK
import app.braid.mobile.domain.chat.ModelBlock
import app.braid.mobile.domain.chat.ModelEntry
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.companyMarkId
import app.braid.mobile.domain.chat.connectionKey
import app.braid.mobile.domain.chat.isChosen
import app.braid.mobile.domain.chat.isPinned
import app.braid.mobile.domain.chat.providerMarkId
import app.braid.mobile.domain.machines.ComputerPickerGroup
import app.braid.mobile.domain.machines.ComputerPickerRow
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.request.CompanyModel
import app.braid.mobile.domain.request.ModelConnection
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.freeRowText

/** A linha "Igual à conversa" (ou "Modelo do app"). */
internal class FollowRow(
    val label: String,
    val chosen: Boolean,
    val onPick: () -> Unit,
)

private const val FOLLOW_KEY = "follow"
private const val EXPLANATION_KEY = "explanation"
private const val EMPTY_KEY = "empty"

private fun headerKey(blockId: String) = "head|$blockId"

internal fun rowKey(
    blockId: String,
    modelId: String,
) = "$blockId|$modelId"

private val HeadHeight = 44.dp
private val RowHeight = 48.dp

/** Os modelos da aba à mostra (ou os resultados da busca, de baixo para cima, o melhor junto do campo). */
@Composable
internal fun ModelList(
    /** A aba à mostra. */
    block: ModelBlock?,
    results: List<ModelEntry>?,
    list: LazyListState,
    options: ModelOptions,
    asked: ModelSelection?,
    favorites: List<String>,
    /** Os modelos que os computadores da pessoa têm ou podem instalar: as linhas da aba do computador. */
    computer: ComputerPickerGroup?,
    /** Os modelos do computador que vêm depois dos demais: os guardados nos favoritos, na aba deles, e os achados pela busca. */
    starredComputer: List<ComputerPickerRow>,
    /** O modelo do computador que a conversa usa agora (ADR 0093). */
    computerChosen: LocalModelChoice?,
    /** O toque num modelo de um computador ligado; ausente fora da conversa: a aba só se lê. */
    onPickComputer: ((ComputerPickerRow) -> Unit)?,
    follow: FollowRow?,
    reduced: Boolean,
    onPick: (CompanyModel, String) -> Unit,
    onConnection: (ModelConnection, String) -> Unit,
    onStar: (String, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val row: @Composable (String, ModelEntry, Boolean) -> Unit = { key, entry, first ->
        ModelRow(
            entry = entry,
            first = first,
            selected = isChosen(entry.model, asked),
            favorite = entry.model.id in favorites,
            asked = asked,
            freeText = entry.model.connections.firstNotNullOfOrNull { freeRowText(options, it.provider, it.model) },
            reduced = reduced,
            onPick = { onPick(entry.model, key) },
            onConnection = { onConnection(it, key) },
            onStar = { onStar(entry.model.id, key) },
        )
    }
    val computerRow: @Composable (String, ComputerPickerRow, String?) -> Unit = { key, entry, explanation ->
        val favoriteId = entry.favoriteId
        ComputerRow(
            entry = entry,
            explanation = explanation,
            selected = computerChosen?.let { it.machineId == entry.machineId && it.modelId == entry.modelId } == true,
            favorite = favoriteId != null && favoriteId in favorites,
            onPick = onPickComputer?.takeIf { entry.selectable }?.let { pick -> { pick(entry) } },
            onStar = favoriteId?.let { id -> { onStar(id, key) } },
        )
    }
    if (results != null) {
        LazyColumn(
            modifier.fillMaxWidth().semantics { contentDescription = PickerTexts.RESULTS },
            state = list,
            reverseLayout = true,
            contentPadding = PaddingValues(horizontal = 20.dp),
        ) {
            if (results.isEmpty() && starredComputer.isEmpty()) {
                item {
                    Text(
                        PickerTexts.NO_RESULTS,
                        Modifier.padding(vertical = 16.dp),
                        color = scheme.onSurfaceVariant,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                    )
                }
            }
            itemsIndexed(results, key = { _, entry -> "results|${entry.model.id}" }) { index, entry ->
                row("results|${entry.model.id}", entry, index == 0)
            }
            items(starredComputer, key = { "results|${it.key}" }) { computerRow("results|${it.key}", it, null) }
        }
        return
    }
    LazyColumn(modifier.fillMaxWidth(), state = list, contentPadding = PaddingValues(horizontal = 20.dp)) {
        if (follow != null) item(key = FOLLOW_KEY) { Follow(follow) }
        if (block == null) return@LazyColumn
        item(key = headerKey(block.id)) { BlockHead(block) }
        if (block.id == COMPUTER_BLOCK && computer != null) {
            item(key = rowKey(COMPUTER_BLOCK, EXPLANATION_KEY)) { Explanation(computer.explanation) }
            items(computer.rows, key = { rowKey(COMPUTER_BLOCK, it.key) }) {
                computerRow(rowKey(COMPUTER_BLOCK, it.key), it, computer.explanation)
            }
        }
        if (block.id == FAVORITES_BLOCK && block.count == 0) item(key = EMPTY_KEY) { Explanation(PickerTexts.NO_FAVORITES) }
        items(block.rows, key = { rowKey(block.id, it.model.id) }) { row(rowKey(block.id, it.model.id), it, false) }
        if (block.id == FAVORITES_BLOCK) {
            items(starredComputer, key = { rowKey(FAVORITES_BLOCK, it.key) }) { computerRow(rowKey(FAVORITES_BLOCK, it.key), it, null) }
        }
    }
}

@Composable
private fun Follow(follow: FollowRow) {
    val scheme = MaterialTheme.colorScheme
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .selectable(selected = follow.chosen, role = Role.RadioButton, onClick = follow.onPick),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SvgIcon(LINK_ICON, size = 20.dp, color = scheme.onBackground)
            Text(
                follow.label,
                Modifier.weight(1f),
                color = scheme.onBackground,
                fontSize = 16.sp,
                fontWeight = if (follow.chosen) FontWeight.SemiBold else FontWeight.Normal,
            )
            if (follow.chosen) SvgIcon(BraidIcons.check, size = 20.dp, color = scheme.onBackground)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
    }
}

@Composable
private fun BlockHead(block: ModelBlock) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
        Row(
            Modifier.fillMaxWidth().height(HeadHeight - 1.dp).padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Bottom,
        ) {
            Text(block.name, color = scheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
            Text("${block.count}", color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(braidTokens().hairline))
    }
}

/** Por que os modelos do computador não se escolhem aqui, ou, na conversa, que a mensagem vai até o computador. */
@Composable
private fun Explanation(text: String) {
    Text(
        text,
        Modifier.padding(top = 8.dp, bottom = 4.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/**
 * Um modelo do computador: o logo, o nome e o tamanho. Na conversa o de um computador ligado se escolhe ([onPick]); o de um
 * desligado fica à vista e diz por quê. O instalado se guarda nos favoritos ([onStar]). Fora da conversa o leitor de tela o lê,
 * mas ele não se escolhe nem se favorita.
 */
@Composable
private fun ComputerRow(
    entry: ComputerPickerRow,
    /** Só na aba do computador, onde ela está escrita. */
    explanation: String?,
    selected: Boolean,
    favorite: Boolean,
    onPick: (() -> Unit)?,
    /** Ausente no que não se guarda nos favoritos. */
    onStar: (() -> Unit)?,
) {
    val scheme = MaterialTheme.colorScheme
    val reason = entry.reason
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().heightIn(min = RowHeight), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = RowHeight)
                    .then(
                        if (onPick != null) {
                            Modifier.selectable(selected = selected, role = Role.Button, onClick = onPick)
                        } else {
                            Modifier.semantics(mergeDescendants = true) {
                                role = Role.Button
                                disabled()
                                contentDescription = "${entry.name}, ${entry.detail}${reason?.let { ". $it" }.orEmpty()}"
                                if (explanation != null) stateDescription = explanation
                            }
                        },
                    ),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BrandMark(companyMarkId(entry.companyId, BRAND_ART.keys), 22.dp)
                Text(
                    entry.name,
                    Modifier.weight(1f),
                    color = scheme.onBackground,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    entry.detail,
                    Modifier.widthIn(max = 180.dp),
                    color = scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    textAlign = TextAlign.End,
                )
                if (selected) SvgIcon(BraidIcons.check, size = 20.dp, color = scheme.onBackground)
            }
            if (onStar != null) StarButton(entry.name, favorite, onStar)
        }
        if (reason != null) {
            Text(
                reason,
                Modifier.padding(bottom = 8.dp),
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
    }
}

@Composable
private fun StarButton(
    name: String,
    favorite: Boolean,
    onStar: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val label = if (favorite) PickerTexts.unfavorite(name) else PickerTexts.favorite(name)
    Box(
        Modifier
            .size(44.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button, onClick = onStar)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        SvgIcon(
            listOf(SvgPart(STAR_PATH, fill = favorite, outline = if (favorite) scheme.onBackground else null, outlineWidth = 1.6f)),
            size = 18.dp,
            color = if (favorite) scheme.onBackground else scheme.onSurfaceVariant,
            strokeWidth = 1.6f,
        )
    }
}

/** A estrela do modelo grátis: sempre cheia, e não se toca. */
@Composable
private fun PinnedStar(name: String) {
    val color = MaterialTheme.colorScheme.onBackground
    Box(
        Modifier.size(44.dp).semantics { contentDescription = PickerTexts.pinned(name) },
        contentAlignment = Alignment.Center,
    ) {
        SvgIcon(
            listOf(SvgPart(STAR_PATH, fill = true, outline = color, outlineWidth = 1.6f)),
            size = 18.dp,
            color = color,
            strokeWidth = 1.6f,
        )
    }
}

/** Uma linha: o logo de quem fez o modelo, o nome, a marca de escolhido, a estrela e, na escolhida, as conexões. */
@Composable
private fun ModelRow(
    entry: ModelEntry,
    first: Boolean,
    selected: Boolean,
    favorite: Boolean,
    asked: ModelSelection?,
    freeText: String?,
    reduced: Boolean,
    onPick: () -> Unit,
    onConnection: (ModelConnection) -> Unit,
    onStar: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val (company, model) = entry
    Column(
        Modifier
            .fillMaxWidth()
            .then(
                if (first) {
                    Modifier
                        .clip(
                            RoundedCornerShape(12.dp),
                        ).background(scheme.surfaceVariant)
                        .padding(horizontal = 8.dp)
                } else {
                    Modifier
                },
            ),
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = if (first) 52.dp else RowHeight), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = RowHeight)
                    .clip(RoundedCornerShape(10.dp))
                    .selectable(selected = selected, role = Role.RadioButton, onClick = onPick),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BrandMark(companyMarkId(company.id, BRAND_ART.keys), 22.dp)
                Text(
                    model.name,
                    Modifier.weight(1f),
                    color = scheme.onBackground,
                    fontSize = 16.sp,
                    lineHeight = 24.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (freeText != null) {
                    Text(freeText, color = scheme.onSurfaceVariant, fontFamily = BraidMonoFont, fontSize = 11.sp, lineHeight = 16.sp)
                }
                if (selected) SvgIcon(BraidIcons.check, size = 20.dp, color = scheme.onBackground)
            }
            if (isPinned(model)) PinnedStar(model.name) else StarButton(model.name, favorite, onStar)
        }
        if (selected && model.connections.size > 1) Connections(model.connections, asked, reduced, onConnection)
        if (!first) Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
    }
}

private val EaseOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** As pílulas "Por qual conexão"; a faixa abre com a escolhida à vista. */
@Composable
private fun Connections(
    connections: List<ModelConnection>,
    asked: ModelSelection?,
    reduced: Boolean,
    onConnection: (ModelConnection) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val at = connections.indexOfFirst { it.provider == asked?.provider && it.model == asked.model }
    val list = rememberLazyListState(initialFirstVisibleItemIndex = at.coerceAtLeast(0))
    LaunchedEffect(at) { if (at >= 0) list.animateScrollToItem(at) }
    val open = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(Unit) { open.animateTo(1f, tween(Motion.DURATION_SLOW_MS, easing = EaseOut)) }
    LazyRow(
        state = list,
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics { contentDescription = PickerTexts.CONNECTIONS }
                .graphicsLayer {
                    alpha = open.value
                    translationY = -6.dp.toPx() * (1f - open.value)
                },
        contentPadding = PaddingValues(start = 34.dp, top = 4.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        itemsIndexed(connections, key = { _, connection -> connectionKey(connection.provider, connection.model) }) { index, connection ->
            val on = index == at
            val shape = RoundedCornerShape(22.dp)
            Row(
                Modifier
                    .height(44.dp)
                    .clip(shape)
                    .border(1.dp, if (on) scheme.onBackground else scheme.outline, shape)
                    .selectable(selected = on, role = Role.RadioButton) { onConnection(connection) }
                    .padding(horizontal = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BrandMark(providerMarkId(connection.provider.code, BRAND_ART.keys), 16.dp)
                Text(connection.name, color = if (on) scheme.onBackground else scheme.onSurfaceVariant, fontSize = 14.sp, maxLines = 1)
            }
        }
    }
}

internal val LINK_ICON =
    listOf(
        SvgPart("M9 17H7A5 5 0 0 1 7 7h2"),
        SvgPart("M15 7h2a5 5 0 1 1 0 10h-2"),
        SvgPart("M8 12h8"),
    )
