package app.braid.mobile.ui.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.braid.mobile.domain.filters.FacetView

/**
 * O menu da seção mora no shell, mas quem sabe filtrar é a tela. Cada tela publica aqui o que o menu dela mostra, como
 * no web (`lib/navigation/section-menu.ts`): as facetas (fileiras de fichas), a busca e a configuração. O estado fica
 * na tela; o menu só chama as funções que ela entrega. A fileira "Quem" (Você, Agentes) é do shell.
 */
data class SectionMenuModel(
    /** O número ao lado do nome da seção. */
    val count: Int? = null,
    /** De quantos as facetas tiraram [count]: com ele o título diz "4 de 18". */
    val total: Int? = null,
    val facets: List<SectionFacet> = emptyList(),
    val search: SectionSearch? = null,
    /** O que a engrenagem abre; sem nada, a engrenagem não aparece. */
    val settings: List<SectionSetting> = emptyList(),
    /** Há busca ou ficha escolhida: a aba ganha o ponto e o título, o "Limpar". A escolha de executor o shell soma. */
    val filtered: Boolean = false,
    val onClear: (() -> Unit)? = null,
)

/** Uma ficha de uma faceta: um valor que a tela sabe filtrar. */
data class SectionFacetOption(
    val id: String,
    val label: String,
    val selected: Boolean,
    /** Com as outras escolhas, esta ficha não traria nada: ela aparece apagada (45%) e ainda pode ser tocada. */
    val empty: Boolean,
    val onToggle: () -> Unit,
)

/** Uma fileira da gaveta: o nome da faceta e as fichas dela. */
data class SectionFacet(
    val id: String,
    val label: String,
    val options: List<SectionFacetOption>,
    /** A faceta está estreitando a lista. O padrão de "Quem" tem as duas fichas marcadas e não filtra nada. */
    val narrowing: Boolean = options.any { it.selected },
)

/** Liga as fileiras calculadas por `facetViews` à função da tela que marca e desmarca uma ficha. */
fun sectionFacets(
    views: List<FacetView>,
    onToggle: (facetId: String, value: String) -> Unit,
): List<SectionFacet> =
    views.map { view ->
        SectionFacet(
            id = view.id,
            label = view.label,
            options = view.options.map { SectionFacetOption(it.id, it.label, it.selected, it.empty) { onToggle(view.id, it.id) } },
        )
    }

data class SectionSearch(
    val label: String,
    val value: String,
    val onChange: (String) -> Unit,
)

data class SectionChoice(
    val label: String,
    val selected: Boolean,
    val onPick: () -> Unit,
)

/** Uma linha da configuração, aberta pela engrenagem. */
sealed interface SectionSetting {
    val label: String

    data class Segment(
        override val label: String,
        val options: List<SectionChoice>,
    ) : SectionSetting

    data class Toggles(
        override val label: String,
        val options: List<SectionChoice>,
    ) : SectionSetting

    data class Switch(
        override val label: String,
        val hint: String? = null,
        val on: Boolean,
        val onToggle: () -> Unit,
    ) : SectionSetting
}

/** O que cada seção publicou; o menu e o ponto da aba leem daqui. */
class SectionMenus {
    private val models = mutableStateMapOf<MainTab, SectionMenuModel>()

    /** O menu da lista de Execuções: ela não é uma aba, mas mostra a barra com a Agenda marcada e abre a gaveta pelo mesmo gesto. */
    var threads: SectionMenuModel? by mutableStateOf(null)
        private set

    operator fun get(tab: MainTab): SectionMenuModel? = models[tab]

    internal fun publishThreads(model: SectionMenuModel) {
        threads = model
    }

    internal fun withdrawThreads() {
        threads = null
    }

    internal fun publish(
        tab: MainTab,
        model: SectionMenuModel,
    ) {
        models[tab] = model
    }

    internal fun withdraw(tab: MainTab) {
        models.remove(tab)
    }
}

val LocalSectionMenus = compositionLocalOf { SectionMenus() }

/** A lista de Execuções publica a gaveta de filtros das threads a cada composição e a retira ao sair. */
@Composable
fun PublishThreadsMenu(model: SectionMenuModel) {
    val menus = LocalSectionMenus.current
    SideEffect { menus.publishThreads(model) }
    DisposableEffect(menus) { onDispose { menus.withdrawThreads() } }
}

/** A tela publica o menu dela a cada composição e o retira ao sair. */
@Composable
fun PublishSectionMenu(
    tab: MainTab,
    model: SectionMenuModel,
) {
    val menus = LocalSectionMenus.current
    SideEffect { menus.publish(tab, model) }
    DisposableEffect(menus, tab) { onDispose { menus.withdraw(tab) } }
}
