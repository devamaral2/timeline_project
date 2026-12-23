package app.braid.mobile.ui.artifactview

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewFact
import app.braid.mobile.domain.artifact.ViewPart
import app.braid.mobile.domain.artifact.ViewPartsBar
import app.braid.mobile.domain.artifact.ViewRow
import app.braid.mobile.domain.artifact.ViewRowGroup

// Os blocos que são listas com fio: as partes de um total, os fatos, os itens, os pares e os passos.

/** O menor peso de um trecho da barra das partes, em parte do total: o `min-width: 2px` do web. */
private const val MIN_PART_SHARE = 0.006

/** A barra proporcional e, abaixo, cada parte: em linhas ou em colunas. */
@Composable
internal fun PartsView(block: ViewBlock.Parts) {
    Column(verticalArrangement = Arrangement.spacedBy(if (block.columns) 14.dp else 10.dp)) {
        PartsBarView(block)
        when {
            block.columns -> PartColumns(block.items)
            else -> PartRows(block.items, block.dense)
        }
    }
}

@Composable
private fun PartsBarView(block: ViewBlock.Parts) {
    val shown = block.items.filter { it.weight > 0 }
    if (block.bar == ViewPartsBar.None || shown.isEmpty()) return
    val height =
        when {
            block.bar == ViewPartsBar.Thick -> 12.dp
            block.columns -> 4.dp
            else -> 5.dp
        }
    val total = shown.sumOf { it.weight }
    Row(
        Modifier.fillMaxWidth().height(height).semantics { block.say?.let { contentDescription = it } },
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        shown.forEach { part ->
            Box(
                Modifier
                    .weight(maxOf(part.weight, total * MIN_PART_SHARE).toFloat())
                    .fillMaxHeight()
                    .background(viewColor(part.color), RoundedCornerShape(2.dp)),
            )
        }
    }
}

@Composable
private fun Dot(
    part: ViewPart,
    modifier: Modifier = Modifier,
) {
    Box(modifier.size(8.dp).background(viewColor(part.color), CircleShape))
}

/** As partes lado a lado: os macros da refeição. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PartColumns(items: List<ViewPart>) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { part ->
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Dot(part)
                    Text(
                        part.label,
                        color = muted,
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.Bottom) {
                    Text(
                        amountText(
                            part.amount,
                            value =
                                SpanStyle(
                                    fontSize = 22.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    letterSpacing = (-0.025).em,
                                    fontFeatureSettings = "tnum",
                                ),
                            unit = SpanStyle(fontSize = 12.sp, color = muted),
                        ),
                        modifier = Modifier.semantics { part.say?.let { contentDescription = it } },
                        color = MaterialTheme.colorScheme.onBackground,
                        lineHeight = 24.sp,
                        maxLines = 1,
                    )
                    part.share?.let { Text(it, color = documentTokens().faint, fontSize = 13.sp, lineHeight = 20.sp) }
                }
            }
        }
    }
}

/** Uma parte por linha: os estágios do sono (com a pílula) e, apertadas ([dense]), as zonas de frequência. */
@Composable
private fun PartRows(
    items: List<ViewPart>,
    dense: Boolean,
) {
    Column {
        HorizontalDivider(color = hairlineColor())
        items.forEach { part ->
            if (dense) DensePartRow(part) else PartRow(part)
            HorizontalDivider(color = hairlineColor())
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PartRow(part: ViewPart) {
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 40.dp)
            .padding(vertical = 8.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top,
    ) {
        Row(
            Modifier.weight(1f, fill = false),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Dot(part, Modifier.padding(top = 7.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Text(part.label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.5.sp, lineHeight = 22.sp)
                part.pill?.let { Pill(it) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Bottom) {
            Mono(part.amount.joinToString(" ") { listOfNotNull(it.value, it.unit).joinToString(" ") }, size = 13f, lineHeight = 22f)
            part.share?.let {
                Mono(it, size = 11.5f, color = documentTokens().faint, weight = FontWeight.Normal, lineHeight = 22f)
            }
        }
    }
}

@Composable
private fun DensePartRow(part: ViewPart) {
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 34.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f, fill = false),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Dot(part)
            Text(part.label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.5.sp, lineHeight = 20.sp)
            part.pill?.let { Pill(it) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Mono(
                part.amount.joinToString(" ") { listOfNotNull(it.value, it.unit).joinToString(" ") },
                Modifier.alignByBaseline(),
                size = 13f,
            )
            Mono(
                part.share.orEmpty(),
                Modifier.alignByBaseline().widthIn(min = 44.dp),
                size = 11.5f,
                color = documentTokens().faint,
                weight = FontWeight.Normal,
                textAlign = TextAlign.End,
            )
        }
    }
}

/**
 * O nome à esquerda e o valor à direita, com o complemento. Folgados (a noite), há um fio depois de cada linha; apertados
 * ([ViewBlock.Facts.dense], o treino do relógio), só entre elas.
 */
@Composable
internal fun FactsView(block: ViewBlock.Facts) {
    Column {
        HorizontalDivider(color = hairlineColor())
        block.items.forEachIndexed { index, fact ->
            FactLine(fact, block.dense)
            if (!block.dense || index < block.items.lastIndex) HorizontalDivider(color = hairlineColor())
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FactLine(
    fact: ViewFact,
    dense: Boolean,
) {
    val lineHeight = if (dense) 20f else 22f
    val align = if (dense) Alignment.CenterVertically else Alignment.Top
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 42.dp)
            .padding(vertical = if (dense) 0.dp else 10.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = align,
    ) {
        Text(fact.label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = lineHeight.sp)
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            val aside: @Composable () -> Unit = {
                fact.aside?.let {
                    Mono(it, size = 11.5f, color = documentTokens().faint, weight = FontWeight.Normal, lineHeight = lineHeight)
                }
            }
            if (fact.asideFirst) aside()
            // O valor de texto de um registro pode ser longo: ele quebra a linha em vez de sair da tela.
            Text(
                fact.value,
                color = MaterialTheme.colorScheme.onBackground,
                fontFamily = BraidMonoFont,
                fontWeight = FontWeight.Medium,
                fontSize = 13.5.sp,
                lineHeight = lineHeight.sp,
                textAlign = TextAlign.End,
            )
            if (!fact.asideFirst) aside()
            fact.pill?.let { Pill(it) }
        }
    }
}

/** Uma linha por item (os alimentos, os treinos), com fio; o que tem grupos abre na própria tela. */
@Composable
internal fun RowsView(block: ViewBlock.Rows) {
    Column {
        block.items.forEachIndexed { index, row ->
            HorizontalDivider(color = hairlineColor())
            RowLine(row, index, block.large)
        }
        HorizontalDivider(color = hairlineColor())
    }
}

@Composable
private fun RowLine(
    row: ViewRow,
    index: Int,
    large: Boolean,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val expandable = row.groups.isNotEmpty()
    var open by rememberSaveable(index, row.title) { mutableStateOf(false) }
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = if (large) 64.dp else 56.dp)
                .then(
                    if (expandable) {
                        Modifier.clickable(role = Role.Button, onClick = { open = !open }).semantics {
                            stateDescription = if (open) "Aberto" else "Fechado"
                        }
                    } else {
                        Modifier.semantics(mergeDescendants = true) {}
                    },
                ).padding(vertical = if (large) 0.dp else 6.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    row.title,
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 15.sp,
                    lineHeight = 22.sp,
                    fontWeight = if (large || expandable) FontWeight.SemiBold else FontWeight.Medium,
                )
                row.caption?.let { Text(it, color = muted, fontSize = 13.sp, lineHeight = 20.sp) }
            }
            RowAmount(row)
            when {
                expandable ->
                    SvgIcon(
                        BraidIcons.chevronDown,
                        size = 16.dp,
                        color = documentTokens().faint,
                        modifier = Modifier.rotate(if (open) 180f else 0f),
                    )
                large -> Box(Modifier.width(16.dp))
            }
        }
        if (expandable && open) {
            Column(Modifier.padding(bottom = 14.dp)) { row.groups.forEach { RowGroup(it) } }
        }
    }
}

@Composable
private fun RowAmount(row: ViewRow) {
    if (row.amount.isEmpty()) return
    Text(
        amountText(
            row.amount,
            value =
                SpanStyle(fontSize = 18.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.025).em, fontFeatureSettings = "tnum"),
            unit = SpanStyle(fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant),
        ),
        modifier = Modifier.semantics { row.amountSay?.let { contentDescription = it } },
        color = MaterialTheme.colorScheme.onBackground,
        lineHeight = 24.sp,
        maxLines = 1,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RowGroup(group: ViewRowGroup) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.widthIn(max = 140.dp)) {
            Text(
                group.title,
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Medium,
            )
            Text(group.caption, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp)
        }
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            group.chips.forEach { chip ->
                Text(
                    chip,
                    modifier = Modifier.border(1.dp, hairlineColor(), CircleShape).padding(horizontal = 10.dp, vertical = 3.dp),
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    maxLines = 1,
                )
            }
        }
    }
}

/** Um nome e um valor por linha: os ingredientes. */
@Composable
internal fun PairsView(block: ViewBlock.Pairs) {
    Column {
        block.items.forEach { pair ->
            HorizontalDivider(color = hairlineColor())
            Row(
                Modifier.fillMaxWidth().padding(vertical = 9.dp).semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(pair.label, Modifier.weight(1f), color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 22.sp)
                Text(pair.value, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 22.sp)
            }
        }
        HorizontalDivider(color = hairlineColor())
    }
}

/** Passos numerados: o modo de preparo. */
@Composable
internal fun StepsView(block: ViewBlock.Steps) {
    Column {
        block.items.forEachIndexed { index, step ->
            HorizontalDivider(color = hairlineColor())
            Row(
                Modifier.fillMaxWidth().padding(vertical = 9.dp).semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.size(22.dp).border(1.dp, hairlineColor(), CircleShape), contentAlignment = Alignment.Center) {
                    Text(
                        "${index + 1}",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontFamily = BraidMonoFont,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                    )
                }
                Text(step, Modifier.weight(1f), color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 22.sp)
            }
        }
        HorizontalDivider(color = hairlineColor())
    }
}
