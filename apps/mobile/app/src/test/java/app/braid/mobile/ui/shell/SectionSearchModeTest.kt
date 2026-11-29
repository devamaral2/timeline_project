package app.braid.mobile.ui.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** O modo de busca da gaveta: o que entra no trilho dos filtros escolhidos e quando o teclado leva o foco embora. */
class SectionSearchModeTest {
    private fun option(
        id: String,
        label: String,
        selected: Boolean,
    ) = SectionFacetOption(id, label, selected, empty = false) {}

    private val facets =
        listOf(
            SectionFacet("who", "Quem", listOf(option("human", "Você", true), option("agent", "Agentes", false))),
            SectionFacet("status", "Status", listOf(option("A fazer", "A fazer", true), option("Feito", "Feito", true))),
            SectionFacet("tag", "Tag", listOf(option("casa", "#casa", false))),
        )

    @Test
    fun `the search mode is the open drawer with the field focused`() {
        assertTrue(isSearchMode(open = true, fieldFocused = true))
        assertFalse(isSearchMode(open = true, fieldFocused = false))
        // Fechada, a gaveta nunca está em modo de busca, mesmo com um foco que ficou para trás.
        assertFalse(isSearchMode(open = false, fieldFocused = true))
    }

    @Test
    fun `the rail holds the chips chosen in every facet, the who row included, in the drawer order`() {
        val chosen = chosenOptions(facets)

        assertEquals(listOf("who:human", "status:A fazer", "status:Feito"), chosen.map { it.key })
        assertEquals(listOf("Você", "A fazer", "Feito"), chosen.map { it.option.label })
        assertEquals(listOf("Tirar Você", "Tirar A fazer", "Tirar Feito"), chosen.map { removeChosenLabel(it.option) })
    }

    @Test
    fun `the who row at its default, both chips on, is not a chosen filter`() {
        val who = SectionFacet("who", "Quem", listOf(option("human", "Você", true), option("agent", "Agentes", true)), narrowing = false)

        assertEquals(listOf("status:A fazer", "status:Feito"), chosenOptions(listOf(who, facets[1])).map { it.key })
    }

    @Test
    fun `with nothing chosen there is no rail`() {
        assertTrue(chosenOptions(facets.map { facet -> facet.copy(options = facet.options.map { it.copy(selected = false) }) }).isEmpty())
        assertTrue(chosenOptions(emptyList()).isEmpty())
    }

    @Test
    fun `taking a chip off the rail toggles it and leaves the others`() {
        var toggled: String? = null
        val withToggle =
            facets.map { facet -> facet.copy(options = facet.options.map { o -> o.copy(onToggle = { toggled = "${facet.id}:${o.id}" }) }) }

        chosenOptions(withToggle).first { it.key == "status:Feito" }.option.onToggle()

        assertEquals("status:Feito", toggled)
        assertEquals(3, chosenOptions(withToggle).size)
    }

    @Test
    fun `a keyboard that rose and went away by itself takes the focus with it`() {
        var track = trackKeyboard(searching = true, keyboardOpen = false, seen = false)
        // Focado, mas o teclado ainda não subiu (a animação não começou): nada acontece.
        assertEquals(KeyboardTrack(seen = false, collapse = false), track)

        track = trackKeyboard(searching = true, keyboardOpen = true, seen = track.seen)
        assertEquals(KeyboardTrack(seen = true, collapse = false), track)

        track = trackKeyboard(searching = true, keyboardOpen = false, seen = track.seen)
        assertEquals(KeyboardTrack(seen = false, collapse = true), track)
    }

    @Test
    fun `without a soft keyboard the focus stays until the button or the drawer closing takes it`() {
        repeat(3) { assertFalse(trackKeyboard(searching = true, keyboardOpen = false, seen = false).collapse) }
    }

    @Test
    fun `leaving the search mode forgets that the keyboard was seen`() {
        assertEquals(KeyboardTrack(seen = false, collapse = false), trackKeyboard(searching = false, keyboardOpen = true, seen = true))
        assertEquals(KeyboardTrack(seen = false, collapse = false), trackKeyboard(searching = false, keyboardOpen = false, seen = true))
    }
}
