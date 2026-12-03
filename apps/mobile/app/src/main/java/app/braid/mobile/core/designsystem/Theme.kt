package app.braid.mobile.core.designsystem

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** Se o tema ativo é a Noite; lido por quem escolhe tokens fora do `colorScheme`, como a marca. */
val LocalBraidDarkTheme = staticCompositionLocalOf { false }

/** Névoa ou Noite, seguindo o esquema do sistema como o web faz sem escolha salva. */
@Composable
fun BraidTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(LocalBraidDarkTheme provides darkTheme) {
        MaterialTheme(
            colorScheme = if (darkTheme) BraidDarkColorScheme else BraidLightColorScheme,
            typography = BraidTypography,
            shapes = BraidShapes,
            content = content,
        )
    }
}

/** `--brand` do tema ativo: o ponto verde-água da marca e o foco dos campos. */
@Composable
fun braidBrand(): Color = if (LocalBraidDarkTheme.current) DarkTokens.brand else LightTokens.brand

/** Os tokens do tema ativo que o `colorScheme` do Material não carrega: o web os usa pelo nome. */
@Immutable
class BraidTokens(
    val brand: Color,
    val brandAccent: Color,
    val brandSoft: Color,
    val routine: Color,
    val warning: Color,
    val success: Color,
    /** `--on-primary-brand`: o ponto de hoje sobre o dia escolhido. */
    val onPrimaryBrand: Color,
    /** `--faint`: o texto de exemplo dos campos do Hermes. */
    val faint: Color,
    val kindLightness: Float,
    val kindChroma: Float,
)

private val LightBraidTokens =
    BraidTokens(
        brand = LightTokens.brand,
        brandAccent = LightTokens.brandAccent,
        brandSoft = LightTokens.brandSoft,
        routine = LightTokens.routine,
        warning = LightTokens.warning,
        success = LightTokens.success,
        onPrimaryBrand = LightTokens.strandDestaque,
        faint = LightTokens.faint,
        kindLightness = LightTokens.kindLightness,
        kindChroma = LightTokens.kindChroma,
    )

private val DarkBraidTokens =
    BraidTokens(
        brand = DarkTokens.brand,
        brandAccent = DarkTokens.brandAccent,
        brandSoft = DarkTokens.brandSoft,
        routine = DarkTokens.routine,
        warning = DarkTokens.warning,
        success = DarkTokens.success,
        onPrimaryBrand = DarkTokens.strandDestaque,
        faint = DarkTokens.faint,
        kindLightness = DarkTokens.kindLightness,
        kindChroma = DarkTokens.kindChroma,
    )

@Composable
fun braidTokens(): BraidTokens = if (LocalBraidDarkTheme.current) DarkBraidTokens else LightBraidTokens
