package app.braid.mobile.ui.picker

import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.sentSelection
import app.braid.mobile.domain.chat.storedView
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelSelection

/**
 * O que o seletor preso a um alvo (a ficha de um agente, o Roteador, o modelo padrão) mostra enquanto está aberto: ele não grava nada, quem o
 * abriu usa a escolha ao fechar, e só se a pessoa escolheu ([changed]).
 */
data class EmbeddedPick(
    val asked: ModelSelection?,
    val memory: PickerMemory,
    val changed: Boolean = false,
) {
    fun choose(
        asked: ModelSelection?,
        memory: PickerMemory,
    ) = EmbeddedPick(asked, memory, changed = true)

    /** O modelo como ele vale e vai no pedido; `null` sem modelo próprio. */
    fun model(companies: List<ModelCompany>): ModelSelection? = asked?.let { sentSelection(it, companies, memory) }

    /** O que se guarda do pedido, para a próxima abertura: o nível pedido vai junto. */
    fun kept(): PickerMemory = asked?.let { memory.copy(effort = it.effort) } ?: memory
}

/** A abertura do seletor sobre o modelo guardado no alvo. */
fun embeddedPick(
    value: ModelSelection?,
    companies: List<ModelCompany>,
    memory: PickerMemory,
): EmbeddedPick = storedView(value, companies, memory).let { EmbeddedPick(it.asked, it.memory) }
