// GERADO por scripts/mobile/generate-theme.ts — não edite
// A fonte da verdade está em packages/theme/src/tokens.ts.

package app.braid.mobile.core.designsystem

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

internal object DarkTokens {
    val background = Color(0xFF171720)
    val foreground = Color(0xFFECE8DF)
    val card = Color(0xFF1D1E2A)
    val cardForeground = Color(0xFFECE8DF)
    val primary = Color(0xFFECE8DF)
    val primaryForeground = Color(0xFF1D1E2A)
    val secondary = Color(0xFF202330)
    val secondaryForeground = Color(0xFFECE8DF)
    val muted = Color(0xFF202330)
    val mutedForeground = Color(0xFFA0A7CB)
    val accent = Color(0xFF2B2F43)
    val accentForeground = Color(0xFFECE8DF)
    val destructive = Color(0xFFFDA0A3)
    val destructiveForeground = Color(0xFF1D1E2A)
    val warning = Color(0xFFE2B57C)
    val success = Color(0xFF00B5AB)
    val border = Color(0xFF323444)
    val input = Color(0xFF666B7F)
    val ring = Color(0xFF00B5AB)
    val brand = Color(0xFF00B5AB)
    val brandAccent = Color(0xFF34CFC4)
    val brandSoft = Color(0xFF143B3D)
    val strandTile = Color(0xFF1D1E2A)
    val strandNevoa = Color(0xFF686E87)
    val strandDestaque = Color(0xFF00B5AB)
    val strandTinta = Color(0xFFECE8DF)
    val sleep = Color(0xFFBAB5F5)
    val training = Color(0xFFA5CB90)
    val meal = Color(0xFFE2B57C)
    val routine = Color(0xFF80C8EE)
    val faint = Color(0xFF8388A8)

    /** Cada cor pelo nome do token: o teste de tema a confere com os tokens de `packages/theme`. */
    val byName: Map<String, Color> =
        mapOf(
            "background" to background,
            "foreground" to foreground,
            "card" to card,
            "cardForeground" to cardForeground,
            "primary" to primary,
            "primaryForeground" to primaryForeground,
            "secondary" to secondary,
            "secondaryForeground" to secondaryForeground,
            "muted" to muted,
            "mutedForeground" to mutedForeground,
            "accent" to accent,
            "accentForeground" to accentForeground,
            "destructive" to destructive,
            "destructiveForeground" to destructiveForeground,
            "warning" to warning,
            "success" to success,
            "border" to border,
            "input" to input,
            "ring" to ring,
            "brand" to brand,
            "brandAccent" to brandAccent,
            "brandSoft" to brandSoft,
            "strandTile" to strandTile,
            "strandNevoa" to strandNevoa,
            "strandDestaque" to strandDestaque,
            "strandTinta" to strandTinta,
            "sleep" to sleep,
            "training" to training,
            "meal" to meal,
            "routine" to routine,
            "faint" to faint,
        )
    val tagLightness = 0.8f
    val tagChroma = 0.08f
    val kindLightness = 0.8f
    val kindChroma = 0.095f
}

internal object LightTokens {
    val background = Color(0xFFF1F5F6)
    val foreground = Color(0xFF152429)
    val card = Color(0xFFFFFFFF)
    val cardForeground = Color(0xFF152429)
    val primary = Color(0xFF203D46)
    val primaryForeground = Color(0xFFFFFFFF)
    val secondary = Color(0xFFE5EDF0)
    val secondaryForeground = Color(0xFF152429)
    val muted = Color(0xFFE5EDF0)
    val mutedForeground = Color(0xFF586A70)
    val accent = Color(0xFFDDE6EA)
    val accentForeground = Color(0xFF152429)
    val destructive = Color(0xFFAA474F)
    val destructiveForeground = Color(0xFFFFFFFF)
    val warning = Color(0xFF8F611E)
    val success = Color(0xFF2E8A7A)
    val border = Color(0xFFD9E3E6)
    val input = Color(0xFF808F95)
    val ring = Color(0xFF2E8A7A)
    val brand = Color(0xFF2E8A7A)
    val brandAccent = Color(0xFF1E796B)
    val brandSoft = Color(0xFFE2F5F2)
    val strandTile = Color(0xFFE5EDF0)
    val strandNevoa = Color(0xFFACC4CC)
    val strandDestaque = Color(0xFF3C9F91)
    val strandTinta = Color(0xFF203D46)
    val sleep = Color(0xFF6962A2)
    val training = Color(0xFF52783B)
    val meal = Color(0xFF8F611E)
    val routine = Color(0xFF19759B)
    val faint = Color(0xFF586A70)

    /** Cada cor pelo nome do token: o teste de tema a confere com os tokens de `packages/theme`. */
    val byName: Map<String, Color> =
        mapOf(
            "background" to background,
            "foreground" to foreground,
            "card" to card,
            "cardForeground" to cardForeground,
            "primary" to primary,
            "primaryForeground" to primaryForeground,
            "secondary" to secondary,
            "secondaryForeground" to secondaryForeground,
            "muted" to muted,
            "mutedForeground" to mutedForeground,
            "accent" to accent,
            "accentForeground" to accentForeground,
            "destructive" to destructive,
            "destructiveForeground" to destructiveForeground,
            "warning" to warning,
            "success" to success,
            "border" to border,
            "input" to input,
            "ring" to ring,
            "brand" to brand,
            "brandAccent" to brandAccent,
            "brandSoft" to brandSoft,
            "strandTile" to strandTile,
            "strandNevoa" to strandNevoa,
            "strandDestaque" to strandDestaque,
            "strandTinta" to strandTinta,
            "sleep" to sleep,
            "training" to training,
            "meal" to meal,
            "routine" to routine,
            "faint" to faint,
        )
    val tagLightness = 0.53f
    val tagChroma = 0.09f
    val kindLightness = 0.53f
    val kindChroma = 0.1f
}

internal object DarkAgentKindColors {
    val request = Color(0xFF6ED2C9)
    val chat = Color(0xFFE9A6CF)
    val build_request = Color(0xFF6DCEE1)
    val review_request = Color(0xFFF4A991)
    val search_request = Color(0xFF91C2FA)
    val inquiry_request = Color(0xFF8FD0A0)
    val save_content = Color(0xFFBAB4F8)
    val save_content_with_transcription = Color(0xFFF4A5AB)
    val cron = Color(0xFF7CC9F1)
    val step = Color(0xFF72CCE8)

    /** Cada cor pelo código do tipo: o teste de tema a confere com os tokens de `packages/theme`. */
    val byName: Map<String, Color> =
        mapOf(
            "request" to request,
            "chat" to chat,
            "build_request" to build_request,
            "review_request" to review_request,
            "search_request" to search_request,
            "inquiry_request" to inquiry_request,
            "save_content" to save_content,
            "save_content_with_transcription" to save_content_with_transcription,
            "cron" to cron,
            "step" to step,
        )
}

internal object LightAgentKindColors {
    val request = Color(0xFF007E76)
    val chat = Color(0xFF93537C)
    val build_request = Color(0xFF007A8D)
    val review_request = Color(0xFF9C553F)
    val search_request = Color(0xFF3D6EA4)
    val inquiry_request = Color(0xFF397C4E)
    val save_content = Color(0xFF6962A2)
    val save_content_with_transcription = Color(0xFF9D525A)
    val cron = Color(0xFF1B759C)
    val step = Color(0xFF007894)

    /** Cada cor pelo código do tipo: o teste de tema a confere com os tokens de `packages/theme`. */
    val byName: Map<String, Color> =
        mapOf(
            "request" to request,
            "chat" to chat,
            "build_request" to build_request,
            "review_request" to review_request,
            "search_request" to search_request,
            "inquiry_request" to inquiry_request,
            "save_content" to save_content,
            "save_content_with_transcription" to save_content_with_transcription,
            "cron" to cron,
            "step" to step,
        )
}

internal val BraidDarkColorScheme =
    darkColorScheme(
        primary = DarkTokens.primary,
        onPrimary = DarkTokens.primaryForeground,
        primaryContainer = DarkTokens.secondary,
        onPrimaryContainer = DarkTokens.secondaryForeground,
        secondary = DarkTokens.secondary,
        onSecondary = DarkTokens.secondaryForeground,
        secondaryContainer = DarkTokens.accent,
        onSecondaryContainer = DarkTokens.accentForeground,
        tertiary = DarkTokens.brandAccent,
        onTertiary = DarkTokens.background,
        tertiaryContainer = DarkTokens.routine,
        onTertiaryContainer = DarkTokens.foreground,
        background = DarkTokens.background,
        onBackground = DarkTokens.foreground,
        surface = DarkTokens.card,
        onSurface = DarkTokens.cardForeground,
        surfaceVariant = DarkTokens.muted,
        onSurfaceVariant = DarkTokens.mutedForeground,
        outline = DarkTokens.border,
        outlineVariant = DarkTokens.input,
        error = DarkTokens.destructive,
        onError = DarkTokens.destructiveForeground,
        errorContainer = DarkTokens.warning,
        onErrorContainer = DarkTokens.background,
        inverseSurface = DarkTokens.foreground,
        inverseOnSurface = DarkTokens.background,
        inversePrimary = DarkTokens.primary,
        scrim = Color.Black,
    )

internal val BraidLightColorScheme =
    lightColorScheme(
        primary = LightTokens.primary,
        onPrimary = LightTokens.primaryForeground,
        primaryContainer = LightTokens.secondary,
        onPrimaryContainer = LightTokens.secondaryForeground,
        secondary = LightTokens.secondary,
        onSecondary = LightTokens.secondaryForeground,
        secondaryContainer = LightTokens.accent,
        onSecondaryContainer = LightTokens.accentForeground,
        tertiary = LightTokens.brandAccent,
        onTertiary = LightTokens.background,
        tertiaryContainer = LightTokens.routine,
        onTertiaryContainer = LightTokens.foreground,
        background = LightTokens.background,
        onBackground = LightTokens.foreground,
        surface = LightTokens.card,
        onSurface = LightTokens.cardForeground,
        surfaceVariant = LightTokens.muted,
        onSurfaceVariant = LightTokens.mutedForeground,
        outline = LightTokens.border,
        outlineVariant = LightTokens.input,
        error = LightTokens.destructive,
        onError = LightTokens.destructiveForeground,
        errorContainer = LightTokens.warning,
        onErrorContainer = LightTokens.background,
        inverseSurface = LightTokens.foreground,
        inverseOnSurface = LightTokens.background,
        inversePrimary = LightTokens.primary,
        scrim = Color.Black,
    )
