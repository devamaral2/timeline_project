package app.braid.mobile.ui.shell

/*
 * O modo de busca da gaveta de filtros (`components/shell/section-menu.tsx`, `searching`): ao focar o campo o teclado sobe,
 * a gaveta fica logo acima dele e mostra só os filtros escolhidos e o campo. Estas são as regras sem tela, para testar
 * sem aparelho; o desenho e o teclado são de `SectionMenu.kt` e `BottomBar.kt`.
 */

/** A gaveta está no modo de busca: aberta e com o campo em foco. Fechada, nunca. */
fun isSearchMode(
    open: Boolean,
    fieldFocused: Boolean,
): Boolean = open && fieldFocused

/** Um filtro escolhido de qualquer faceta (a "Quem" inclusive), com a chave que o identifica no trilho. */
data class ChosenOption(
    val key: String,
    val option: SectionFacetOption,
)

/** As fichas escolhidas nas facetas que filtram, na ordem da gaveta: o trilho "Filtros escolhidos" do modo de busca. */
fun chosenOptions(facets: List<SectionFacet>): List<ChosenOption> =
    facets
        .filter { it.narrowing }
        .flatMap { facet -> facet.options.filter { it.selected }.map { ChosenOption("${facet.id}:${it.id}", it) } }

/** O nome que o leitor de tela anuncia para tirar uma ficha escolhida. */
fun removeChosenLabel(option: SectionFacetOption): String = "Tirar ${option.label}"

/**
 * Para onde vai o acompanhamento do teclado: [seen] diz que ele já esteve à vista nesta busca e [collapse] que ele sumiu
 * sozinho (o voltar do sistema, a tecla de esconder, um teclado flutuante dispensado) e o foco tem de sair com ele.
 */
data class KeyboardTrack(
    val seen: Boolean,
    val collapse: Boolean,
)

/**
 * Passo do acompanhamento: o teclado que subiu e desceu com o campo ainda em foco leva o foco junto, e a gaveta volta
 * inteira. Sem teclado de tela (um físico) ele nunca foi visto e o foco só sai pelo botão ou ao fechar a gaveta.
 */
fun trackKeyboard(
    searching: Boolean,
    keyboardOpen: Boolean,
    seen: Boolean,
): KeyboardTrack =
    when {
        !searching -> KeyboardTrack(seen = false, collapse = false)
        keyboardOpen -> KeyboardTrack(seen = true, collapse = false)
        seen -> KeyboardTrack(seen = false, collapse = true)
        else -> KeyboardTrack(seen = false, collapse = false)
    }
