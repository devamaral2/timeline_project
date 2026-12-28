package app.braid.mobile.ui.providers

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp

/**
 * A coluna de um formulário de chave. O formulário inteiro, com "Salvar", fica acima do teclado e da busca quando um aviso
 * ([message]) o faz crescer. Com o teclado, só o do campo com o foco sobe: a linha do OpenCode tem dois formulários, e os
 * dois brigariam.
 */
@Composable
internal fun KeyFormColumn(
    message: String?,
    content: @Composable ColumnScope.() -> Unit,
) {
    val view = remember { BringIntoViewRequester() }
    val keyboard = WindowInsets.ime.getBottom(LocalDensity.current)
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(message) {
        if (message == null) return@LaunchedEffect
        withFrameNanos {}
        view.bringIntoView()
    }
    LaunchedEffect(keyboard, focused) {
        if (!focused) return@LaunchedEffect
        withFrameNanos {}
        view.bringIntoView()
    }
    Column(
        Modifier.fillMaxWidth().onFocusChanged { focused = it.hasFocus }.bringIntoViewRequester(view),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}
