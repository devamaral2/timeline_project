package app.braid.mobile.core.designsystem

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private const val HAIRLINE_ALPHA = 0.6f

/** `--hairline` do web: o fio sutil das divisórias e das bordas do detalhe (o contorno do tema, mais leve). */
@Composable
fun hairlineColor(): Color = MaterialTheme.colorScheme.outline.copy(alpha = HAIRLINE_ALPHA)
