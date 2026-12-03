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

/** Se o tema ativo é o Preto, a Noite de fundo puro; ele também é escuro (`LocalBraidDarkTheme` fica `true`). */
val LocalBraidBlackTheme = staticCompositionLocalOf { false }

/**
 * Névoa ou Noite, seguindo o esquema do sistema como o web faz sem escolha salva. [black] troca a Noite pelo Preto e só
 * vale com [darkTheme].
 */
@Composable
fun BraidTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    black: Boolean = false,
    content: @Composable () -> Unit,
) {
    val isBlack = darkTheme && black
    CompositionLocalProvider(LocalBraidDarkTheme provides darkTheme, LocalBraidBlackTheme provides isBlack) {
        MaterialTheme(
            colorScheme =
                when {
                    isBlack -> BraidBlackColorScheme
                    darkTheme -> BraidDarkColorScheme
                    else -> BraidLightColorScheme
                },
            typography = BraidTypography,
            shapes = BraidShapes,
            content = content,
        )
    }
}

/** `--brand` do tema ativo: o ponto verde-água da marca e o foco dos campos. */
@Composable
fun braidBrand(): Color =
    when {
        LocalBraidBlackTheme.current -> BlackTokens.brand
        LocalBraidDarkTheme.current -> DarkTokens.brand
        else -> LightTokens.brand
    }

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
    /** `--hairline`: o fio sutil das divisórias e das bordas do detalhe. */
    val hairline: Color,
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
        hairline = LightTokens.hairline,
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
        hairline = DarkTokens.hairline,
    )

private val BlackBraidTokens =
    BraidTokens(
        brand = BlackTokens.brand,
        brandAccent = BlackTokens.brandAccent,
        brandSoft = BlackTokens.brandSoft,
        routine = BlackTokens.routine,
        warning = BlackTokens.warning,
        success = BlackTokens.success,
        onPrimaryBrand = BlackTokens.strandDestaque,
        faint = BlackTokens.faint,
        hairline = BlackTokens.hairline,
    )

@Composable
fun braidTokens(): BraidTokens =
    when {
        LocalBraidBlackTheme.current -> BlackBraidTokens
        LocalBraidDarkTheme.current -> DarkBraidTokens
        else -> LightBraidTokens
    }
