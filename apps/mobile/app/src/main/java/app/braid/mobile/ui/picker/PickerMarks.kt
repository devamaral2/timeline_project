package app.braid.mobile.ui.picker

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.braid.mobile.core.designsystem.AGENT_ICONS
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.LocalBraidDarkTheme
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.chat.GENERIC_MARK
import app.braid.mobile.domain.chat.providerMarkId
import app.braid.mobile.domain.machines.isMachineProviderId
import app.braid.mobile.ui.settings.SettingsIcons

/** Quem desligou as animações no sistema (escala 0) não vê nada se mexer no seletor. */
@Composable
internal fun rememberPickerReducedMotion(): Boolean {
    val resolver = LocalContext.current.contentResolver
    return remember(resolver) {
        runCatching { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }.getOrDefault(false)
    }
}

/** Um logo num quadro quadrado, sem nome acessível: quem o usa o diz. */
@Composable
internal fun BrandMark(
    mark: String,
    size: Dp,
    modifier: Modifier = Modifier,
) {
    val art = BRAND_ART[mark] ?: BRAND_ART.getValue(GENERIC_MARK)
    Image(
        painter = painterResource(if (LocalBraidDarkTheme.current) art.dark else art.light),
        contentDescription = null,
        colorFilter = if (art.tinted) ColorFilter.tint(MaterialTheme.colorScheme.onBackground) else null,
        modifier = modifier.size(size),
    )
}

private val DrawEasing = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
private const val ICON_GRID = 24f
private const val ICON_STROKE = 1.75f

/** O logo de quem atende. Um computador da pessoa não tem marca: vale o ícone de computador. */
@Composable
internal fun ProviderLogo(
    providerId: String,
    size: Dp,
) {
    if (isMachineProviderId(providerId)) {
        SvgIcon(SettingsIcons.monitor, size = size, color = MaterialTheme.colorScheme.onBackground)
    } else {
        BrandMark(providerMarkId(providerId, BRAND_ART.keys), size)
    }
}

/**
 * O ícone de um agente, da Conversa ou do Roteador; um id desconhecido vale como o robô. Com [draw], os traços se refazem uma
 * vez quando o ícone muda.
 */
@Composable
internal fun AgentIcon(
    icon: String,
    modifier: Modifier = Modifier,
    size: Dp = 24.dp,
    color: Color = LocalContentColor.current,
    draw: Boolean = false,
) {
    val paths =
        remember(icon) { (AGENT_ICONS[icon] ?: AGENT_ICONS.getValue("bot")).map { PathParser().parsePathString(it.pathData).toPath() } }
    val lengths = remember(paths) { paths.map { path -> PathMeasure().apply { setPath(path, false) }.length } }
    val drawn = remember(icon) { Animatable(if (draw) 0f else 1f) }
    LaunchedEffect(icon) { if (draw) drawn.animateTo(1f, tween(Motion.ICON_DRAW_MS, easing = DrawEasing)) }
    Canvas(modifier.size(size)) {
        val factor = this.size.width / ICON_GRID
        scale(factor, factor, pivot = Offset.Zero) {
            paths.forEachIndexed { index, path ->
                val length = lengths[index]
                val progress = drawn.value
                val effect =
                    if (progress < 1f && length > 0f) {
                        PathEffect.dashPathEffect(floatArrayOf(length, length), length * (1f - progress))
                    } else {
                        null
                    }
                drawPath(path, color, style = Stroke(ICON_STROKE, cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = effect))
            }
        }
    }
}
