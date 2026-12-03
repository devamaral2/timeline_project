package app.braid.mobile.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

private const val CAPSULE_BACKGROUND_ALPHA = 0.14f
private const val CAPSULE_BORDER_ALPHA = 0.24f

/** A cor sólida do tipo de matiz [hue] no tema ativo: a luminosidade e o croma de `kind` do tema. */
@Composable
fun kindColor(hue: Double): Color {
    val dark = LocalBraidDarkTheme.current
    val rgb =
        oklchRgb(
            hue,
            if (dark) DarkTokens.kindLightness else LightTokens.kindLightness,
            if (dark) DarkTokens.kindChroma else LightTokens.kindChroma,
        )
    return Color(0xFF000000.toInt() or rgb)
}

/**
 * A cápsula de tipo das linhas (`TypeCapsule` do web): 20×20, raio 5, o desenho de 13 no meio, fundo e borda na cor do
 * tipo a 14% e 24%. [hue] nulo é o tipo que o app não conhece: a cápsula sai neutra em vez de inventar uma cor. [label]
 * é o nome do tipo para o leitor de tela, que não vê a cor.
 */
@Composable
fun TypeCapsule(
    hue: Double?,
    label: String,
    glyph: List<SvgPart>,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(5.dp)
    val color: Color
    val background: Color
    val border: Color
    if (hue == null) {
        color = MaterialTheme.colorScheme.onSurfaceVariant
        background = MaterialTheme.colorScheme.secondary
        border = MaterialTheme.colorScheme.outline
    } else {
        color = kindColor(hue)
        background = color.copy(alpha = CAPSULE_BACKGROUND_ALPHA)
        border = color.copy(alpha = CAPSULE_BORDER_ALPHA)
    }
    Box(
        modifier
            .size(20.dp)
            .background(background, shape)
            .border(1.dp, border, shape)
            .semantics {
                contentDescription = label
                role = Role.Image
            },
        contentAlignment = Alignment.Center,
    ) {
        SvgIcon(glyph, size = 13.dp, color = color, strokeWidth = 1.85f)
    }
}
