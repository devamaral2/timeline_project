package app.braid.mobile.ui.artifactview

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewFigure
import app.braid.mobile.domain.artifact.ViewStat
import app.braid.mobile.domain.artifact.ViewTone

/** A frase que substitui o que a tela mostra para quem a ouve; sem ela, os textos são lidos juntos. */
private fun Modifier.spoken(say: String?): Modifier = semantics(mergeDescendants = true) { say?.let { contentDescription = it } }

/** O número principal à esquerda e, ao lado, a medida de apoio. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FiguresView(block: ViewBlock.Figures) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(12.dp),
        itemVerticalAlignment = Alignment.Bottom,
    ) {
        MainFigure(block.main, block.large)
        block.side?.let { SideFigure(it, block.large) }
    }
}

@Composable
private fun FigureLabel(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
}

/** [large] é o número da refeição, do treino e da noite (48); o menor, o do treino do relógio e dos tipos da pessoa (38). */
@Composable
private fun MainFigure(
    figure: ViewFigure,
    large: Boolean,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.spoken(figure.say), verticalArrangement = Arrangement.spacedBy(if (large) 8.dp else 6.dp)) {
        FigureLabel(figure.label)
        Text(
            amountText(
                figure.amount,
                value =
                    SpanStyle(
                        fontSize = if (large) 48.sp else 38.sp,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = (-0.025).em,
                        fontFeatureSettings = "tnum",
                    ),
                unit = SpanStyle(fontSize = if (large) 14.sp else 13.sp, color = muted),
            ),
            color = MaterialTheme.colorScheme.onBackground,
            lineHeight = if (large) 48.sp else 42.sp,
            maxLines = 1,
            softWrap = false,
        )
    }
}

/** A medida de apoio, à direita: em Sans ao lado do número grande, em mono ao lado do menor. */
@Composable
private fun SideFigure(
    figure: ViewFigure,
    large: Boolean,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(
        Modifier.spoken(figure.say),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(if (large) 8.dp else 6.dp),
    ) {
        FigureLabel(figure.label)
        Text(
            amountText(
                figure.amount,
                value =
                    SpanStyle(
                        fontSize = if (large) 28.sp else 22.sp,
                        fontWeight = FontWeight.SemiBold,
                        fontFamily = if (large) null else BraidMonoFont,
                        letterSpacing = (-0.015).em,
                        fontFeatureSettings = "tnum",
                    ),
                unit = SpanStyle(fontSize = 12.sp, color = muted),
            ),
            color = MaterialTheme.colorScheme.onBackground,
            lineHeight = if (large) 28.sp else 26.sp,
            maxLines = 1,
            softWrap = false,
        )
    }
}

/** A barra fina de uma parte de um total; com rótulo, o nome e o valor em cima dela. */
@Composable
internal fun ProgressView(block: ViewBlock.Progress) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!block.label.isNullOrEmpty()) {
            Row(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    block.label,
                    Modifier.weight(1f).alignByBaseline(),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                )
                block.value?.let { Mono(it, Modifier.alignByBaseline()) }
            }
        }
        Bar(
            fraction = (block.percent / PERCENT).toFloat().coerceIn(0f, 1f),
            color = viewColor(block.color),
            modifier = Modifier.fillMaxWidth().semantics { block.say?.let { contentDescription = it } },
            height = 4.dp,
            radius = 2.dp,
            fillRadius = 2.dp,
        )
    }
}

/** As métricas que cabem num cartão. */
private const val STATS_PER_CARD = 4

/** Métricas num cartão, em colunas iguais separadas por um fio; o artefato traz até quatro, o chat pode trazer mais. */
@Composable
internal fun StatsView(block: ViewBlock.Stats) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        block.items.chunked(STATS_PER_CARD).forEach { StatsCard(it) }
    }
}

@Composable
private fun StatsCard(stats: List<ViewStat>) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .background(MaterialTheme.colorScheme.surface, shape)
            .border(1.dp, hairlineColor(), shape),
    ) {
        stats.forEachIndexed { index, stat ->
            if (index > 0) VerticalDivider(color = hairlineColor())
            Column(
                Modifier
                    .weight(1f)
                    .semantics(mergeDescendants = true) {}
                    .padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                // Com a letra grande o número encolhe até caber: quebrado no meio ("13:5" e "1") ele se lê errado.
                BasicText(
                    stat.value,
                    style =
                        LocalTextStyle.current.copy(
                            color = MaterialTheme.colorScheme.onBackground,
                            lineHeight = 28.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.02).em,
                            fontFeatureSettings = "tnum",
                        ),
                    maxLines = 1,
                    softWrap = false,
                    autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = 22.sp),
                )
                Text(stat.label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp)
                stat.hint?.let { StatHint(it, stat.tone) }
            }
        }
    }
}

@Composable
private fun StatHint(
    hint: String,
    tone: ViewTone,
) {
    val color =
        when (tone) {
            ViewTone.Neutral -> documentTokens().faint
            ViewTone.Good -> braidTokens().success
            ViewTone.Warn -> braidTokens().warning
            ViewTone.Bad -> MaterialTheme.colorScheme.error
        }
    Text(hint, color = color, fontFamily = BraidMonoFont, fontSize = 11.sp, lineHeight = 16.sp)
}
