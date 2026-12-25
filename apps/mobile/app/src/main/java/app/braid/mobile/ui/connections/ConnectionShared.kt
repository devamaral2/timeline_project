package app.braid.mobile.ui.connections

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.core.network.thirdPartyImageLoader
import app.braid.mobile.domain.connections.ToolAccess
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.label
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.Message
import coil3.compose.SubcomposeAsyncImage
import java.net.URL
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal val EditorialCorner = RoundedCornerShape(4.dp)
internal val EditorialTagCorner = RoundedCornerShape(2.dp)
internal val EditorialFilterCorner = RoundedCornerShape(3.dp)
internal val EditorialMarkCorner = RoundedCornerShape(1.dp)
internal val LogoListSize = 32.dp
internal val LogoDetailSize = 40.dp
private const val DISABLED_ALPHA = 0.6f
private const val DANGER_FILL_ALPHA = 0.12f
private const val CONFIRMING_FILL_ALPHA = 0.14f

private val GUIDE_LOCK_DAY = DateTimeFormatter.ofPattern("dd/MM")

/** No lugar do botão de atualizar o guia, enquanto o limite da semana não libera: "… · libera em 23/12" (igual ao web). */
internal fun guideRefreshLockLabel(
    refreshAvailableAt: String,
    zone: ZoneId = ZoneId.systemDefault(),
): String {
    val day = runCatching { Instant.parse(refreshAvailableAt).atZone(zone).format(GUIDE_LOCK_DAY) }.getOrNull()
    return if (day == null) "Limite de 3 atualizações por semana" else "Limite de 3 atualizações por semana · libera em $day"
}

/** Aceita apenas URLs `http:` ou `https:` com host válido; devolve `null` para qualquer outro esquema. */
internal fun safeHttpUrl(raw: String?): String? {
    val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val parsed = runCatching { URL(trimmed) }.getOrNull() ?: return null
    val protocol = parsed.protocol.lowercase()
    if ((protocol != "http" && protocol != "https") || parsed.host.isNullOrBlank()) return null
    return trimmed
}

internal object ConnectionIcons {
    val externalLink =
        listOf(
            SvgPart("M15 3h6v6"),
            SvgPart("M10 14 21 3"),
            SvgPart("M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"),
        )

    val sparkles =
        listOf(
            SvgPart(
                "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936" +
                    "A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5" +
                    "A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063" +
                    "a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",
            ),
            SvgPart("M20 3v4"),
            SvgPart("M22 5h-4"),
            SvgPart("M4 17v2"),
            SvgPart("M5 18H3"),
        )
}

internal enum class ActionTone { Neutral, PrimarySolid, BrandOutline, Danger }

/** Logo do serviço em caixa quadrada de 4dp com borda de fio, ou a inicial quando não há logo. */
@Composable
internal fun ToolkitLogo(
    toolkit: Toolkit,
    size: Dp = LogoListSize,
) {
    val scheme = MaterialTheme.colorScheme
    val initial: @Composable () -> Unit = {
        Box(
            Modifier
                .size(size)
                .clip(EditorialCorner)
                .background(scheme.surfaceVariant)
                .border(1.dp, hairlineColor(), EditorialCorner),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                toolkit.name.take(1).uppercase(),
                color = scheme.onSurfaceVariant,
                fontSize = if (size >= LogoDetailSize) 16.sp else 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
    val logo = toolkit.logo
    if (logo == null) {
        Box(Modifier.clearAndSetSemantics {}) { initial() }
        return
    }
    SubcomposeAsyncImage(
        model = logo,
        imageLoader = thirdPartyImageLoader(LocalContext.current),
        contentDescription = null,
        contentScale = ContentScale.Fit,
        modifier =
            Modifier
                .size(size)
                .clip(EditorialCorner)
                .background(scheme.surfaceVariant)
                .border(1.dp, hairlineColor(), EditorialCorner)
                .clearAndSetSemantics {},
        loading = { initial() },
        error = { initial() },
    )
}

/** Linha de estado inline em mono caixa alta com marcador quadrado de 6dp. */
@Composable
internal fun StatusInline(
    label: String,
    active: Boolean,
    danger: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val tint =
        when {
            active -> tokens.brandAccent
            danger -> scheme.error
            else -> scheme.onSurfaceVariant
        }
    Row(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(6.dp).clip(EditorialMarkCorner).background(tint))
        Text(
            text = label.uppercase(),
            color = tint,
            fontFamily = BraidMonoFont,
            fontSize = 11.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.06.em,
        )
    }
}

/** Aviso plano com acento esquerdo de 2dp e raio 0dp, no padrão Editorial Caderno. */
@Composable
internal fun EditorialNotice(notice: ConnectionsNotice) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val accent = if (notice.ok) tokens.brand else scheme.error
    val bg = if (notice.ok) tokens.brandSoft else scheme.error.copy(alpha = DANGER_FILL_ALPHA)
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .background(bg)
            .semantics { liveRegion = if (notice.ok) LiveRegionMode.Polite else LiveRegionMode.Assertive },
    ) {
        Box(Modifier.width(2.dp).fillMaxHeight().background(accent))
        Text(
            text = notice.text,
            modifier = Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 10.dp),
            color = scheme.onBackground,
            fontSize = 13.5.sp,
            lineHeight = 19.sp,
        )
    }
}

/** No lugar da tela, sem chave: o que falta e o caminho até Provedores. Nem o catálogo aparece. */
@Composable
internal fun ComposioKeyMissing(onOpenProviders: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Message(COMPOSIO_KEY_MISSING)
        EditorialActionButton(label = "Abrir Provedores", enabled = true, tone = ActionTone.BrandOutline, onClick = onOpenProviders)
    }
}

/** Botão seco de 4dp (Editorial Caderno), substituindo pílulas e raios grandes. */
@Composable
internal fun EditorialActionButton(
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    description: String = label,
    tone: ActionTone = ActionTone.Neutral,
    confirming: Boolean = false,
    showPlugIcon: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val bg =
        when {
            confirming -> scheme.error.copy(alpha = CONFIRMING_FILL_ALPHA)
            tone == ActionTone.PrimarySolid -> scheme.primary
            else -> Color.Transparent
        }
    val border =
        when {
            confirming -> scheme.error
            tone == ActionTone.PrimarySolid -> scheme.primary
            tone == ActionTone.BrandOutline -> tokens.brand
            else -> scheme.outline
        }
    val textTint =
        when {
            tone == ActionTone.PrimarySolid -> scheme.onPrimary
            tone == ActionTone.BrandOutline -> tokens.brandAccent
            tone == ActionTone.Danger -> scheme.error
            else -> scheme.onBackground
        }
    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = EditorialCorner,
        color = bg,
        border = BorderStroke(1.dp, border),
        modifier =
            Modifier
                .heightIn(min = 38.dp)
                .alpha(if (enabled) 1f else DISABLED_ALPHA)
                .semantics { contentDescription = description },
    ) {
        Row(
            Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (showPlugIcon) {
                SvgIcon(SettingsIcons.plug, size = 15.dp, color = textTint, modifier = Modifier.clearAndSetSemantics {})
            }
            Text(
                text = label,
                color = textTint,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = if (tone == ActionTone.PrimarySolid) FontWeight.SemiBold else FontWeight.Medium,
                maxLines = 1,
            )
        }
    }
}

/** Campo de busca sem caixa: lupa e traço inferior de 1dp (2dp em foco na cor da marca). */
@Composable
internal fun UnderlineSearchField(
    query: String,
    placeholder: String,
    contentDescriptionText: String,
    onQuery: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 42.dp)
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            SvgIcon(
                BraidIcons.search,
                size = 17.dp,
                color = if (focused) tokens.brand else scheme.onSurfaceVariant,
                modifier = Modifier.clearAndSetSemantics {},
            )
            BasicTextField(
                value = query,
                onValueChange = onQuery,
                singleLine = true,
                interactionSource = interaction,
                textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, color = scheme.onBackground),
                cursorBrush = SolidColor(tokens.brand),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                modifier = Modifier.weight(1f).semantics { contentDescription = contentDescriptionText },
                decorationBox = { inner ->
                    Box(Modifier.heightIn(min = 38.dp).padding(vertical = 6.dp), contentAlignment = Alignment.CenterStart) {
                        if (query.isEmpty()) {
                            Text(
                                text = placeholder,
                                color = tokens.faint,
                                fontSize = 14.5.sp,
                                maxLines = 1,
                            )
                        }
                        inner()
                    }
                },
            )
            if (query.isNotEmpty()) {
                Box(
                    Modifier
                        .size(32.dp)
                        .clip(EditorialCorner)
                        .clickable(role = Role.Button) { onQuery("") }
                        .semantics { contentDescription = "Limpar busca" },
                    contentAlignment = Alignment.Center,
                ) {
                    SvgIcon(BraidIcons.close, size = 14.dp, color = scheme.onSurfaceVariant, modifier = Modifier.clearAndSetSemantics {})
                }
            }
        }
        HorizontalDivider(
            thickness = if (focused) 2.dp else 1.dp,
            color = if (focused) tokens.brand else scheme.outline,
        )
    }
}

/** Selo de permissão (LEITURA, ESCRITA, ENVIO), idêntico ao `.permTag` do web. */
@Composable
internal fun ToolAccessBadge(
    access: ToolAccess,
    hintText: String? = null,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val borderColor =
        when (access) {
            ToolAccess.Read -> tokens.brand
            ToolAccess.Write -> scheme.outline
            ToolAccess.Send -> tokens.warning
        }
    val bgColor =
        when (access) {
            ToolAccess.Read -> tokens.brandSoft
            ToolAccess.Write -> Color.Transparent
            ToolAccess.Send -> Color.Transparent
        }
    val textColor =
        when (access) {
            ToolAccess.Read -> tokens.brandAccent
            ToolAccess.Write -> scheme.onSurfaceVariant
            ToolAccess.Send -> tokens.warning
        }
    val label = if (hintText.isNullOrBlank()) access.label() else "${access.label()} · $hintText"
    Box(
        Modifier
            .clip(EditorialTagCorner)
            .background(bgColor)
            .border(1.dp, borderColor, EditorialTagCorner)
            .padding(horizontal = 6.dp, vertical = 2.dp),
    ) {
        Text(
            text = label,
            color = textColor,
            fontFamily = BraidMonoFont,
            fontSize = 10.5.sp,
            lineHeight = 14.sp,
            fontWeight = FontWeight.Medium,
            letterSpacing = 0.06.em,
        )
    }
}
