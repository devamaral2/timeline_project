package app.braid.mobile.core.designsystem

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

/**
 * A janela de uma folha montada num `Dialog`: o véu é o da folha, sem o escurecimento da janela por cima, e o relógio e os botões de
 * navegação do Android contrastam com o que está atrás deles. [behindStatus] é a cor do véu; [behindButtons], a da folha encostada no
 * pé da tela ou, numa tela larga, a do véu.
 */
@Composable
internal fun SheetWindow(
    behindStatus: Color,
    behindButtons: Color,
) {
    val view = LocalView.current
    val window = (view.parent as? DialogWindowProvider)?.window ?: return
    SideEffect {
        window.setDimAmount(0f)
        // Até o Android 14 a janela herda do tema do app uma barra preta, e os botões escuros sumiriam nela; do 15 em diante não muda nada.
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.Transparent.toArgb()
        WindowCompat.getInsetsController(window, view).apply {
            isAppearanceLightStatusBars = behindStatus.isLight()
            isAppearanceLightNavigationBars = behindButtons.isLight()
        }
    }
}

private fun Color.isLight() = luminance() > 0.5f
