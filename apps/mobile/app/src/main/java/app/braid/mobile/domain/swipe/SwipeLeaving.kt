package app.braid.mobile.domain.swipe

/*
 * As linhas que estão de saída depois de um gesto (`SwipeableRow`), como o `swipe-leaving.ts` do web. A gravação parte ao soltar,
 * mas a tela segue a animação da linha, não a resposta do servidor: até a linha fechar de volta ela mostra e conta o item como era
 * ([Leaving.shown] falso); daí até a animação terminar mostra o estado novo, ainda no lugar de antes. O mapa guarda o item como
 * era ao soltar.
 */

/** Uma linha de saída: o item como era ao soltar e se a linha já passou a mostrar o estado novo. */
data class Leaving<T>(
    val before: T,
    val shown: Boolean = false,
)

/**
 * Onde cada item aparece enquanto está de saída: os que saem entram como eram antes do gesto (para ficar na mesma aba e na mesma
 * posição); os demais, como estão.
 */
fun <T> placeLeaving(
    items: List<T>,
    leaving: Map<String, Leaving<T>>,
    idOf: (T) -> String,
): List<T> = if (leaving.isEmpty()) items else items.map { leaving[idOf(it)]?.before ?: it }

/**
 * O que a linha mostra e o que as abas contam: o item de antes enquanto a linha não passou a mostrar o estado novo (mesmo que a
 * gravação ou a releitura já tenham voltado); depois, o item como está.
 */
fun <T> showLeaving(
    items: List<T>,
    leaving: Map<String, Leaving<T>>,
    idOf: (T) -> String,
): List<T> =
    if (leaving.isEmpty()) {
        items
    } else {
        items.map { item -> leaving[idOf(item)]?.takeIf { !it.shown }?.before ?: item }
    }

/** O que a aba de destino mostra enquanto uma linha chega: qual aba e que ação (a cor vem dela). */
data class SwipeLanding<K>(
    val key: K,
    val tone: SwipeTone,
)

/** A cor que a aba de destino toma: a da ação do gesto (Feito e Finalizar, Reservar, Cancelar, voltar a Em aberto). */
enum class SwipeTone { Success, Warning, Destructive, Muted, Accent }
