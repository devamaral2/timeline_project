package app.braid.mobile.ui.providers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens

private val ButtonCorner = RoundedCornerShape(8.dp)
private const val DISABLED_ALPHA = 0.6f

internal enum class ButtonTone { Primary, Outline, Ghost, Destructive }

/** O botão da página: 44 dp, cantos de 8, com o nome acessível [description] quando o texto sozinho não diz do que é. */
@Composable
internal fun ProvidersButton(
    label: String,
    tone: ButtonTone,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    description: String? = null,
    enabled: Boolean = true,
    icon: List<SvgPart>? = null,
) {
    val scheme = MaterialTheme.colorScheme
    val fill =
        when (tone) {
            ButtonTone.Primary -> scheme.primary
            ButtonTone.Destructive -> scheme.error
            ButtonTone.Outline, ButtonTone.Ghost -> Color.Transparent
        }
    val content =
        when (tone) {
            ButtonTone.Primary -> scheme.onPrimary
            ButtonTone.Destructive -> scheme.onError
            ButtonTone.Outline, ButtonTone.Ghost -> scheme.onBackground
        }
    Box(
        modifier
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .heightIn(min = 44.dp)
            .clip(ButtonCorner)
            .background(fill)
            .border(1.dp, if (tone == ButtonTone.Outline) scheme.outlineVariant else Color.Transparent, ButtonCorner)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { if (description != null) contentDescription = description }
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) SvgIcon(icon, size = 16.dp, color = content)
            Text(label, color = content, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

/** O fio das divisórias. */
@Composable
internal fun Hairline(color: Color = braidTokens().hairline) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(color))
}
