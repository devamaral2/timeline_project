package app.braid.mobile.ui.artifactview

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.domain.artifact.ViewAmount

// As peças que mais de um bloco desenha.

/** O número com a unidade miúda ao lado: `612,5 kcal`, `4 h 23 min`. */
internal fun amountText(
    amount: List<ViewAmount>,
    value: SpanStyle,
    unit: SpanStyle,
): AnnotatedString =
    buildAnnotatedString {
        amount.forEach { part ->
            if (length > 0) append(" ")
            withStyle(value) { append(part.value) }
            part.unit?.let { withStyle(unit) { append(" $it") } }
        }
    }

/** Um número em mono tabular, numa linha só. */
@Composable
internal fun Mono(
    text: String,
    modifier: Modifier = Modifier,
    size: Float = 13.5f,
    color: Color = MaterialTheme.colorScheme.onBackground,
    weight: FontWeight = FontWeight.Medium,
    lineHeight: Float = 20f,
    textAlign: TextAlign? = null,
) {
    Text(
        text,
        modifier = modifier,
        color = color,
        fontFamily = BraidMonoFont,
        fontSize = size.sp,
        lineHeight = lineHeight.sp,
        fontWeight = weight,
        textAlign = textAlign,
        maxLines = 1,
        softWrap = false,
        style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
    )
}

/** Um trilho `--line` de cantos [radius] preenchido até [fraction]; o preenchimento tem os cantos [fillRadius]. */
@Composable
internal fun Bar(
    fraction: Float,
    color: Color,
    modifier: Modifier,
    height: Dp,
    radius: Dp,
    fillRadius: Dp,
) {
    val track = MaterialTheme.colorScheme.outline
    Canvas(modifier.height(height).clip(RoundedCornerShape(radius))) {
        drawRect(track)
        if (fraction > 0f) {
            drawRoundRect(color, size = Size(size.width * fraction, size.height), cornerRadius = CornerRadius(fillRadius.toPx()))
        }
    }
}

/**
 * A pílula de um comparativo: neutra (não diz se subir é bom ou ruim), em mono 11 e raio 5, fundo `--soft` e texto
 * `--muted`.
 */
@Composable
internal fun Pill(text: String) {
    Text(
        text,
        modifier =
            Modifier
                .background(MaterialTheme.colorScheme.secondary, RoundedCornerShape(5.dp))
                .padding(horizontal = 6.dp, vertical = 1.dp),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontFamily = BraidMonoFont,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        maxLines = 1,
        softWrap = false,
    )
}

internal const val PERCENT = 100f
