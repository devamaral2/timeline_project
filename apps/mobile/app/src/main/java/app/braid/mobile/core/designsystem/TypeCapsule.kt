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

private val CapsuleShape = RoundedCornerShape(5.dp)
private const val CAPSULE_BG_ALPHA = 0.14f
private const val CAPSULE_BORDER_ALPHA = 0.24f

/**
 * A cápsula de tipo das linhas (`TypeCapsule` do web): 20×20 dp, canto 5 dp, fundo e borda na cor OKLCH do tipo a 14%
 * e 24%. Quando [hue] é nulo (tipo desconhecido), cai na cápsula neutra.
 */
@Composable
fun TypeCapsule(
    hue: Double?,
    label: String,
    modifier: Modifier = Modifier,
    content: @Composable (Color) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val tint =
        if (hue == null) {
            scheme.onSurfaceVariant
        } else {
            Color(oklchRgb(hue, tokens.kindLightness, tokens.kindChroma))
        }
    val background = if (hue == null) scheme.secondary else tint.copy(alpha = CAPSULE_BG_ALPHA)
    val border = if (hue == null) scheme.outline else tint.copy(alpha = CAPSULE_BORDER_ALPHA)

    Box(
        modifier =
            modifier
                .size(20.dp)
                .background(background, CapsuleShape)
                .border(1.dp, border, CapsuleShape)
                .semantics(mergeDescendants = true) {
                    role = Role.Image
                    contentDescription = label
                },
        contentAlignment = Alignment.Center,
    ) {
        content(tint)
    }
}
