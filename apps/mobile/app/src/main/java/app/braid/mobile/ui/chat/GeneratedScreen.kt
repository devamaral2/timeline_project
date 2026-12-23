package app.braid.mobile.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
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
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.artifact.ViewSectionStyle
import app.braid.mobile.domain.generativeui.UiBlock
import app.braid.mobile.domain.generativeui.UiScheduleItem
import app.braid.mobile.domain.generativeui.UiScheduleKind
import app.braid.mobile.domain.generativeui.UiTone
import app.braid.mobile.domain.generativeui.readScreen
import app.braid.mobile.domain.generativeui.toViewBlock
import app.braid.mobile.ui.artifactview.ViewBlockContent
import app.braid.mobile.ui.artifactview.ViewSection

/**
 * Uma tela que o agente escreveu em OpenUI Lang (ADR 0073), com os componentes do app: o par de
 * `components/generative-ui` do web. Sem [onSend] os botões e o formulário ficam desligados (resposta antiga). Um programa
 * que não se lê vira um aviso: o código nunca aparece para a pessoa.
 */
@Composable
internal fun GeneratedScreen(
    program: String,
    onSend: ((String) -> Unit)?,
) {
    val blocks = remember(program) { readScreen(program) }
    if (blocks == null) {
        Label("Não foi possível desenhar esta parte da resposta.", size = 14.sp)
        return
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        ScreenBlocks(blocks, onSend)
    }
}

@Composable
private fun ScreenBlocks(
    blocks: List<UiBlock>,
    onSend: ((String) -> Unit)?,
) {
    for (block in blocks) {
        when (block) {
            is UiBlock.Section ->
                ViewSection(ViewSectionStyle.Rule, block.title) { ScreenBlocks(block.blocks, onSend) }
            is UiBlock.Paragraph -> Body(block.text)
            is UiBlock.Callout -> CalloutBlock(block)
            // Números, gráficos, medidor e tabela são os blocos dos artefatos.
            is UiBlock.Stats, is UiBlock.Bars, is UiBlock.Line, is UiBlock.Breakdown, is UiBlock.Meter, is UiBlock.Table ->
                block.toViewBlock()?.let { ViewBlockContent(it) }
            is UiBlock.Schedule -> ScheduleBlock(block)
            is UiBlock.Options -> OptionsBlock(block, onSend)
            is UiBlock.Buttons -> ButtonsBlock(block, onSend)
            is UiBlock.Link -> LinkBlock(block)
            is UiBlock.Form -> GeneratedForm(block, onSend)
        }
    }
}

@Composable
internal fun Body(
    text: String,
    modifier: Modifier = Modifier,
    weight: FontWeight = FontWeight.Normal,
    color: Color = MaterialTheme.colorScheme.onBackground,
) {
    Text(text, modifier, color = color, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = weight)
}

@Composable
internal fun Label(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    size: TextUnit = 12.sp,
) {
    Text(text, modifier, color = color, fontSize = size, lineHeight = 16.sp)
}

/** A observação: o ponto na cor do tom e o texto apagado. */
@Composable
private fun CalloutBlock(block: UiBlock.Callout) {
    val color =
        when (block.tone) {
            UiTone.Neutral -> documentTokens().faint
            UiTone.Good -> braidTokens().success
            UiTone.Warn -> braidTokens().warning
            UiTone.Bad -> MaterialTheme.colorScheme.error
        }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.padding(top = 6.dp).size(8.dp).background(color, CircleShape))
        Text(block.text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
    }
}

/** Um horário por linha, com fio: a hora em mono, o ponto na cor do tipo, o título e o detalhe. */
@Composable
private fun ScheduleBlock(block: UiBlock.Schedule) {
    Column(Modifier.fillMaxWidth()) {
        block.items.forEach { item ->
            ScheduleRow(item)
            HorizontalDivider(color = hairlineColor())
        }
    }
}

@Composable
private fun ScheduleRow(item: UiScheduleItem) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val color =
        when (item.kind) {
            UiScheduleKind.Routine -> braidTokens().routine
            UiScheduleKind.Meal -> documentTokens().meal
            UiScheduleKind.Training -> documentTokens().training
            UiScheduleKind.Sleep -> documentTokens().sleep
            null -> muted
        }
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            item.time,
            Modifier.widthIn(min = 44.dp),
            color = MaterialTheme.colorScheme.onBackground,
            fontFamily = BraidMonoFont,
            fontWeight = FontWeight.Medium,
            fontSize = 13.sp,
            lineHeight = 22.sp,
            style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
        )
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.padding(top = 7.dp).size(8.dp).background(color, CircleShape))
            Column {
                Text(
                    item.title,
                    color = MaterialTheme.colorScheme.onBackground,
                    fontSize = 15.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Medium,
                )
                if (item.detail.isNotEmpty()) Text(item.detail, color = muted, fontSize = 13.sp, lineHeight = 20.sp)
            }
        }
    }
}

/** Os caminhos, um por linha com fio: o título, o detalhe, os pontos e "Escolher" à direita. */
@Composable
private fun OptionsBlock(
    block: UiBlock.Options,
    onSend: ((String) -> Unit)?,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.fillMaxWidth()) {
        for (option in block.options) {
            Row(
                Modifier.fillMaxWidth().padding(vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        option.title,
                        color = MaterialTheme.colorScheme.onBackground,
                        fontSize = 15.sp,
                        lineHeight = 22.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(option.detail, color = muted, fontSize = 13.sp, lineHeight = 20.sp)
                    for (point in option.points) {
                        Row {
                            Box(
                                Modifier
                                    .padding(top = 9.dp, end = 7.dp)
                                    .width(7.dp)
                                    .height(1.dp)
                                    .background(muted),
                            )
                            Text(point, color = muted, fontSize = 13.sp, lineHeight = 20.sp)
                        }
                    }
                }
                ActionButton("Escolher", onSend?.let { { it(option.send) } }, description = "Escolher ${option.title}")
            }
            HorizontalDivider(color = hairlineColor())
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ButtonsBlock(
    block: UiBlock.Buttons,
    onSend: ((String) -> Unit)?,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (button in block.buttons) ActionButton(button.label, onSend?.let { { it(button.send) } }, primary = button.primary)
    }
}

/** Um botão da tela gerada; sem [onClick] ele fica desligado e apagado. */
@Composable
internal fun ActionButton(
    label: String,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    primary: Boolean = false,
    description: String = label,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier
            .alpha(if (onClick == null) DISABLED_ALPHA else 1f)
            .heightIn(min = 44.dp)
            .clip(shape)
            .background(if (primary) scheme.primary else scheme.surface)
            .border(1.dp, if (primary) scheme.primary else scheme.outline, shape)
            .clickable(enabled = onClick != null, role = Role.Button) { onClick?.invoke() }
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Body(label, weight = FontWeight.SemiBold, color = if (primary) scheme.onPrimary else scheme.onBackground)
    }
}

private const val DISABLED_ALPHA = 0.6f

@Composable
private fun LinkBlock(block: UiBlock.Link) {
    val url = block.url
    if (url == null) {
        Body(block.label)
        return
    }
    val style = SpanStyle(color = braidTokens().brandAccent, textDecoration = TextDecoration.Underline)
    Text(
        buildAnnotatedString { withLink(LinkAnnotation.Url(url, TextLinkStyles(style))) { append(block.label) } },
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}
