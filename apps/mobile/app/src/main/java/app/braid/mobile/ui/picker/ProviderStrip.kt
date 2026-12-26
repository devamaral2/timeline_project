package app.braid.mobile.ui.picker

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.COMPUTER_BLOCK
import app.braid.mobile.domain.chat.FAVORITES_BLOCK
import app.braid.mobile.domain.chat.ModelBlock
import app.braid.mobile.domain.chat.PickerTexts
import app.braid.mobile.domain.chat.providerMarkId
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.ui.settings.SettingsIcons

internal const val STAR_PATH = "M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"

/** As abas do seletor: "Favoritos", "Computador" e os provedores ligados. Um toque troca a lista; a faixa rola de lado. No fim, o "+" ([onAdd]) leva a Provedores. */
@Composable
internal fun ProviderStrip(
    blocks: List<ModelBlock>,
    current: String,
    onPick: (String) -> Unit,
    /** Nulo onde sair da tela perderia o que está sendo preenchido. */
    onAdd: (() -> Unit)?,
) {
    val scheme = MaterialTheme.colorScheme
    val list = rememberLazyListState()
    val at = blocks.indexOfFirst { it.id == current }.coerceAtLeast(0)
    // A aba marcada fica no meio da faixa.
    LaunchedEffect(at) {
        val info = list.layoutInfo
        val width = info.viewportEndOffset - info.viewportStartOffset
        val item = info.visibleItemsInfo.firstOrNull { it.index == at }?.size ?: info.visibleItemsInfo.firstOrNull()?.size ?: 0
        list.animateScrollToItem(at, -(width - item) / 2)
    }
    Column(Modifier.semantics { contentDescription = PickerTexts.PROVIDERS }) {
        LazyRow(
            state = list,
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            items(blocks, key = { it.id }) { block ->
                val on = block.id == current
                // A aba do computador tem outro nome na faixa ("Computador") que no cabeçalho da lista ("No seu computador").
                val name = if (block.id == COMPUTER_BLOCK) ComputerModelTexts.PICKER_STRIP else block.name
                val label = "$name, ${PickerTexts.modelCount(block.count)}"
                Column(
                    Modifier
                        .widthIn(min = 64.dp, max = 124.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .selectable(selected = on, role = Role.Tab) { onPick(block.id) }
                        .clearAndSetSemantics {
                            contentDescription = label
                            selected = on
                            role = Role.Tab
                            onClick {
                                onPick(block.id)
                                true
                            }
                        }.padding(horizontal = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Box(
                        Modifier
                            .size(44.dp)
                            .background(scheme.surface, RoundedCornerShape(14.dp))
                            .border(1.dp, if (on) scheme.onBackground else scheme.outline, RoundedCornerShape(14.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (block.id == FAVORITES_BLOCK) {
                            SvgIcon(listOf(SvgPart(STAR_PATH)), size = 22.dp, color = scheme.onBackground, strokeWidth = 1.6f)
                        } else if (block.id == COMPUTER_BLOCK) {
                            SvgIcon(SettingsIcons.monitor, size = 22.dp, color = scheme.onBackground)
                        } else {
                            BrandMark(providerMarkId(block.id, BRAND_ART.keys), 22.dp)
                        }
                    }
                    Text(
                        name,
                        color = if (on) scheme.onBackground else scheme.onSurfaceVariant,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (onAdd != null) item(key = ADD_KEY) { AddProvider(onAdd) }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(braidTokens().hairline))
    }
}

private const val ADD_KEY = "add-provider"

/** O "+" no fim da faixa: um botão, não uma aba. O tracejado o separa delas, como no web. */
@Composable
private fun AddProvider(onAdd: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Column(
        Modifier
            .widthIn(min = 64.dp, max = 124.dp)
            .clip(RoundedCornerShape(14.dp))
            .clickable(role = Role.Button, onClick = onAdd)
            .padding(horizontal = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(
            Modifier
                .size(44.dp)
                .background(scheme.surface, RoundedCornerShape(14.dp))
                .drawBehind {
                    val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))
                    drawRoundRect(
                        scheme.outline,
                        cornerRadius = CornerRadius(14.dp.toPx()),
                        style = Stroke(1.dp.toPx(), pathEffect = dash),
                    )
                },
            contentAlignment = Alignment.Center,
        ) { SvgIcon(BraidIcons.plus, size = 22.dp, color = scheme.onBackground) }
        Text(
            PickerTexts.ADD_PROVIDER,
            color = scheme.onSurfaceVariant,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
