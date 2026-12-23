package app.braid.mobile.ui.artifactview

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.core.designsystem.kindColor
import app.braid.mobile.domain.artifact.ArtifactView
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import app.braid.mobile.domain.artifact.ViewSectionStyle
import app.braid.mobile.domain.artifact.ViewStatusTone
import app.braid.mobile.domain.artifact.ViewTextStyle

/*
 * O tradutor do Android para a tela de um artefato (ADR 0074): um desenho nativo por bloco, o mesmo no detalhe do
 * artefato, dentro da tarefa e nas telas geradas do chat. O par no web é `components/artifact-view`.
 */

/** A cor `type` da tela: o matiz dela; `null` (tela sem matiz e chat) usa a cor da marca. */
private val LocalViewTypeColor = compositionLocalOf<Color?> { null }

private val BLOCK_GAP = 16.dp
private val LOOSE_GAP = 26.dp

/** A tela inteira de um artefato. */
@Composable
fun ArtifactViewContent(
    view: ArtifactView,
    modifier: Modifier = Modifier,
) {
    CompositionLocalProvider(LocalViewTypeColor provides view.hue?.let { kindColor(it) }) {
        Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(if (view.loose) LOOSE_GAP else BLOCK_GAP)) {
            ViewBlocks(view.blocks)
        }
    }
}

/** Os blocos, um abaixo do outro na coluna de quem chama, que dá o respiro entre eles. */
@Composable
fun ViewBlocks(blocks: List<ViewBlock>) {
    blocks.forEach { ViewBlockContent(it) }
}

@Composable
fun ViewBlockContent(block: ViewBlock) {
    when (block) {
        is ViewBlock.Title -> TitleView(block)
        is ViewBlock.Figures -> FiguresView(block)
        is ViewBlock.Progress -> ProgressView(block)
        is ViewBlock.Stats -> StatsView(block)
        is ViewBlock.Parts -> PartsView(block)
        is ViewBlock.Facts -> FactsView(block)
        is ViewBlock.Rows -> RowsView(block)
        is ViewBlock.Pairs -> PairsView(block)
        is ViewBlock.Steps -> StepsView(block)
        is ViewBlock.Table -> TableView(block)
        is ViewBlock.Ranges -> RangesView(block)
        is ViewBlock.Scale -> ScaleView(block)
        is ViewBlock.Route -> RouteView(block)
        is ViewBlock.Bars -> BarsView(block)
        is ViewBlock.Line -> LineView(block)
        is ViewBlock.Text -> TextBlockView(block)
        is ViewBlock.Status -> StatusView(block)
        is ViewBlock.Section ->
            ViewSection(block.style, block.title, count = block.count, badge = block.badge) { ViewBlocks(block.children) }
        is ViewBlock.Group ->
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(BLOCK_GAP)) { ViewBlocks(block.children) }
        // Um bloco de um servidor mais novo: o texto dele, se veio, em vez de derrubar a tela.
        is ViewBlock.Unknown -> block.say?.let { TextBlockView(ViewBlock.Text(it)) }
    }
}

@Composable
internal fun viewColor(color: ViewColor): Color =
    when (color) {
        ViewColor.Type -> LocalViewTypeColor.current ?: braidTokens().brand
        ViewColor.Brand -> braidTokens().brand
        ViewColor.Sleep -> documentTokens().sleep
        ViewColor.Routine -> braidTokens().routine
        ViewColor.Warning -> braidTokens().warning
        ViewColor.Danger -> MaterialTheme.colorScheme.error
        ViewColor.Faint -> documentTokens().faint
        ViewColor.Ink -> MaterialTheme.colorScheme.onBackground
        ViewColor.MacroProtein -> documentTokens().protein
        ViewColor.MacroCarbs -> documentTokens().carbohydrates
        ViewColor.MacroFat -> documentTokens().fat
    }

/**
 * Um grupo com título: o fio, a contagem ou o selo ao lado dele. O conteúdo é de quem chama, porque as seções do chat
 * também guardam botões e formulários.
 */
@Composable
fun ViewSection(
    style: ViewSectionStyle,
    title: String,
    modifier: Modifier = Modifier,
    count: Int? = null,
    badge: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val column = modifier.fillMaxWidth()
    when (style) {
        ViewSectionStyle.Rule ->
            Column(column, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                RuledHeading(title)
                content()
            }
        ViewSectionStyle.List ->
            Column(column) {
                ListHeading(title, count)
                content()
            }
        ViewSectionStyle.Head ->
            Column(column, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    ListHeading(title)
                    badge?.let { Badge(it) }
                }
                content()
            }
        ViewSectionStyle.Sub ->
            Column(column) {
                Text(
                    title,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(bottom = 4.dp).semantics { heading() },
                )
                content()
            }
    }
}

/** O título de uma seção: a legenda em mono apagada e o fio até a margem. */
@Composable
private fun RuledHeading(title: String) {
    Row(
        Modifier.fillMaxWidth().semantics { heading() },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            title.uppercase(),
            color = documentTokens().faint,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
            fontWeight = FontWeight.Medium,
        )
        HorizontalDivider(Modifier.weight(1f), color = hairlineColor())
    }
}

/** O título de uma lista, com a contagem. */
@Composable
private fun ListHeading(
    title: String,
    count: Int? = null,
) {
    Row(
        Modifier.padding(bottom = 4.dp).semantics(mergeDescendants = true) { heading() },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            title.uppercase(),
            color = documentTokens().faint,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
            fontWeight = FontWeight.Medium,
        )
        count?.let { Text("$it", color = documentTokens().faint, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp) }
    }
}

@Composable
private fun Badge(text: String) {
    Text(
        text,
        modifier = Modifier.border(1.dp, hairlineColor(), CircleShape).padding(horizontal = 10.dp, vertical = 2.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 12.sp,
        lineHeight = 16.sp,
    )
}

/** O título da tela: o dia e a janela de uma noite ou de um treino do relógio. */
@Composable
private fun TitleView(block: ViewBlock.Title) {
    Text(
        block.text,
        modifier = Modifier.padding(bottom = if (block.large) 2.dp else 0.dp).semantics { heading() },
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = if (block.large) 24.sp else 16.sp,
        lineHeight = if (block.large) 28.sp else 22.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = if (block.large) (-0.02).em else 0.em,
    )
}

@Composable
private fun TextBlockView(block: ViewBlock.Text) {
    val body = block.style == ViewTextStyle.Body
    Text(
        block.text,
        color = if (body) MaterialTheme.colorScheme.onBackground else MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = if (body) 15.sp else 13.sp,
        lineHeight = if (body) 25.sp else 20.sp,
        style =
            if (block.style ==
                ViewTextStyle.Meta
            ) {
                LocalTextStyle.current.copy(fontFeatureSettings = "tnum")
            } else {
                LocalTextStyle.current
            },
    )
}

@Composable
private fun StatusView(block: ViewBlock.Status) {
    val live =
        when (block.tone) {
            ViewStatusTone.Pending -> Modifier.semantics { liveRegion = LiveRegionMode.Polite }
            ViewStatusTone.Error -> Modifier.semantics { liveRegion = LiveRegionMode.Assertive }
            ViewStatusTone.Info -> Modifier
        }
    Text(
        block.text,
        modifier = live,
        color =
            if (block.tone == ViewStatusTone.Error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
