package app.braid.mobile.core.designsystem

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** `--hairline` do web: o fio sutil das divisórias e das bordas do detalhe, o token gerado de `packages/theme`. */
@Composable
fun hairlineColor(): Color = braidTokens().hairline
