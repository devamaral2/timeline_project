package app.braid.mobile.ui.picker

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import app.braid.mobile.domain.chat.FAVORITES_BLOCK
import app.braid.mobile.domain.chat.IN_USE_BLOCK
import app.braid.mobile.domain.chat.ModelBlock
import app.braid.mobile.domain.chat.blockAtScroll
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** A rolagem da lista: o bloco que a faixa marca, o salto até uma empresa e a linha que fica onde a pessoa a tocou. */
@Stable
internal class PickerScroll(
    private val list: LazyListState,
    private val scope: CoroutineScope,
    private val blocks: () -> List<ModelBlock>,
    private val follow: () -> Boolean,
    private val reduced: Boolean,
) {
    /** O bloco tocado na faixa, que segue marcado até a pessoa arrastar a lista. */
    var held by mutableStateOf<String?>(null)
    var anchor by mutableStateOf<Pair<String, Int>?>(null)
    var revealed by mutableStateOf<String?>(null)
    var atTop by mutableStateOf<String?>(null)

    val current: String? get() = held ?: atTop

    fun jump(blockId: String) {
        held = blockId
        // Os favoritos são o alto da lista, com "Igual à conversa" e "Em uso".
        val index = if (blockId == FAVORITES_BLOCK) 0 else indexOf(headerKey(blockId)) ?: return
        scope.launch { if (reduced) list.scrollToItem(index) else list.animateScrollToItem(index) }
    }

    /** Antes de uma escolha: o que cresce acima da linha tocada não a tira de debaixo do dedo. */
    fun keep(row: String) {
        val item = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == row } ?: return
        anchor = row to item.offset
    }

    /** Depois de escolher na busca: a linha do modelo, se saiu da vista, volta a ela. */
    fun reveal(modelId: String) {
        revealed = modelId
    }

    /** A posição de uma chave na lista, contando a linha de seguir a conversa, quando há. */
    private fun indexOf(key: String): Int? {
        var index = if (follow()) 1 else 0
        for (block in blocks()) {
            if (headerKey(block.id) == key) return index
            index += 1 + block.extra
            for (entry in block.rows) {
                if (rowKey(block.id, entry.model.id) == key) return index
                index += 1
            }
        }
        return null
    }

    suspend fun settle() {
        withFrameNanos { }
        anchor?.let { (row, offset) ->
            val item = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == row }
            if (item != null) list.scrollBy((item.offset - offset).toFloat())
            anchor = null
        }
        revealed?.let { modelId ->
            val shown = list.layoutInfo.visibleItemsInfo.any { (it.key as? String)?.endsWith("|$modelId") == true }
            val block = blocks().firstOrNull { found -> found.rows.any { it.model.id == modelId } }
            if (!shown && block != null) indexOf(rowKey(block.id, modelId))?.let { list.scrollToItem(it) }
            revealed = null
        }
    }
}

@Composable
internal fun rememberPickerScroll(
    list: LazyListState,
    blocks: List<ModelBlock>,
    follow: Boolean,
    reduced: Boolean,
): PickerScroll {
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(blocks)
    val following by rememberUpdatedState(follow)
    val scroll = remember(list) { PickerScroll(list, scope, { latest }, { following }, reduced) }
    val slack = with(LocalDensity.current) { 8.dp.toPx() }
    val atTop by remember(list) {
        derivedStateOf {
            val tops =
                list.layoutInfo.visibleItemsInfo.mapNotNull { item -> blockOfKey(item.key)?.let { it to item.offset.toFloat() } }
            val found = blockAtScroll(tops, 0f, slack)
            // "Em uso" não está na faixa: conta como o alto, os favoritos.
            if (found == IN_USE_BLOCK) FAVORITES_BLOCK else found
        }
    }
    LaunchedEffect(atTop) { scroll.atTop = atTop }
    val dragged by list.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { if (dragged) scroll.held = null }
    LaunchedEffect(scroll.anchor, scroll.revealed, blocks) { scroll.settle() }
    return scroll
}
