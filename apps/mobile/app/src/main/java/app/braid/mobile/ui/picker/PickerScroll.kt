package app.braid.mobile.ui.picker

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import app.braid.mobile.domain.chat.ModelBlock
import app.braid.mobile.domain.chat.isChosen
import app.braid.mobile.domain.request.ModelSelection

/** Quantas linhas ficam à vista acima da escolhida quando a aba abre nela. */
private const val ROWS_ABOVE = 3

/** O cabeçalho da aba e a linha de seguir a conversa, quando há, vêm antes das linhas. */
private fun rowsStart(follows: Boolean) = if (follows) 2 else 1

/** Onde a aba começa: no alto, ou perto do modelo escolhido se ele fica longe dele. */
internal fun startIndex(
    block: ModelBlock?,
    asked: ModelSelection?,
    follows: Boolean,
): Int {
    val at = block?.rows?.indexOfFirst { isChosen(it.model, asked) } ?: -1
    return if (at <= ROWS_ABOVE) 0 else rowsStart(follows) + at - ROWS_ABOVE
}

/** A rolagem da aba à mostra: a linha que fica onde a pessoa a tocou e a que volta à vista depois da busca. */
@Stable
internal class PickerScroll(
    private val list: () -> LazyListState,
    private val block: () -> ModelBlock?,
    private val follows: () -> Boolean,
) {
    var anchor by mutableStateOf<Pair<String, Int>?>(null)
    var revealed by mutableStateOf<String?>(null)

    /** Antes de uma escolha: o que cresce acima da linha tocada não a tira de debaixo do dedo. */
    fun keep(row: String) {
        val item = list().layoutInfo.visibleItemsInfo.firstOrNull { it.key == row } ?: return
        anchor = row to item.offset
    }

    /** Depois de escolher na busca: a linha do modelo, se está fora da vista, volta a ela. */
    fun reveal(modelId: String) {
        revealed = modelId
    }

    suspend fun settle() {
        withFrameNanos { }
        val state = list()
        anchor?.let { (row, offset) ->
            val item = state.layoutInfo.visibleItemsInfo.firstOrNull { it.key == row }
            if (item != null) state.scrollBy((item.offset - offset).toFloat())
            anchor = null
        }
        revealed?.let { modelId ->
            val shown = state.layoutInfo.visibleItemsInfo.any { (it.key as? String)?.endsWith("|$modelId") == true }
            val at = block()?.rows?.indexOfFirst { it.model.id == modelId } ?: -1
            if (!shown && at >= 0) state.scrollToItem(rowsStart(follows()) + at)
            revealed = null
        }
    }
}

@Composable
internal fun rememberPickerScroll(
    list: LazyListState,
    block: ModelBlock?,
    follows: Boolean,
): PickerScroll {
    val latestList by rememberUpdatedState(list)
    val latestBlock by rememberUpdatedState(block)
    val following by rememberUpdatedState(follows)
    val scroll = remember { PickerScroll({ latestList }, { latestBlock }, { following }) }
    LaunchedEffect(scroll.anchor, scroll.revealed, block) { scroll.settle() }
    return scroll
}
