package app.braid.mobile.core.designsystem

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

private const val CAPSULE_BORDER_ALPHA_LIGHT = 0.5f
private const val CAPSULE_BORDER_ALPHA_DARK = 0.45f
private const val CAPSULE_BORDER_ALPHA_BLACK = 0.5f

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
 * A cápsula de tipo das linhas (`TypeCapsule` do web): 20×20, raio 5, sem fundo, o desenho de 14 no meio e um fio na
 * cor do tipo, com a mesma presença visual do claro ao escuro (50% no claro, 45% no Noite e 50% no Preto, onde o matiz
 * claro do tema pesa mais). [hue] nulo é o tipo que o app não conhece: a cápsula sai neutra em vez de inventar uma cor.
 * [label] é o nome do tipo para o leitor de tela, que não vê a cor.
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
    val border: Color
    if (hue == null) {
        color = MaterialTheme.colorScheme.onSurfaceVariant
        border = MaterialTheme.colorScheme.outline
    } else {
        color = kindColor(hue)
        val alpha =
            when {
                LocalBraidDarkTheme.current && LocalBraidBlackTheme.current -> CAPSULE_BORDER_ALPHA_BLACK
                LocalBraidDarkTheme.current -> CAPSULE_BORDER_ALPHA_DARK
                else -> CAPSULE_BORDER_ALPHA_LIGHT
            }
        border = color.copy(alpha = alpha)
    }
    Box(
        modifier
            .size(20.dp)
            .border(1.dp, border, shape)
            .semantics {
                contentDescription = label
                role = Role.Image
            },
        contentAlignment = Alignment.Center,
    ) {
        // 1,4 dp na tela: o desenho vem da grade de 24.
        SvgIcon(glyph, size = 14.dp, color = color, strokeWidth = 2.4f)
    }
}
