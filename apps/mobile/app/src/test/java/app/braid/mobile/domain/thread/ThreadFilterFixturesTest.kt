package app.braid.mobile.domain.thread

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.threads.ThreadPageDto
import app.braid.mobile.data.threads.toDomain
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A busca e as fichas de projeto da lista de threads conferidas contra o web (`filterThreads` e a faceta Projeto de
 * `threadFacetDefs`, fixture `threads-filter-model`) sobre as mesmas threads e os mesmos projetos.
 */
class ThreadFilterFixturesTest {
    private val threads = BraidJson.decodeFromString(ThreadPageDto.serializer(), Fixtures.text("threads-filter-list")).toDomain().items
    private val names =
        Fixtures.json("projects-list").jsonArray.associate {
            it.text("id") to it.text("name")
        }
    private val cases = Fixtures.json("threads-filter-model").jsonArray.map { it.jsonObject }

    private fun JsonElement.text(name: String): String = jsonObject.getValue(name).jsonPrimitive.content

    private fun JsonElement.flag(name: String): Boolean = jsonObject.getValue(name).jsonPrimitive.boolean

    private fun JsonElement.strings(): List<String> = jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.selection(): FacetSelection = getValue("selection").jsonObject.mapValues { (_, values) -> values.strings() }

    private fun render(views: List<FacetView>): List<String> =
        views.map { view ->
            val options =
                view.options.joinToString("|") {
                    "${it.id}=${it.label}" + (if (it.selected) "+" else "") + (if (it.empty) "~" else "")
                }
            "${view.id}/${view.label}: $options"
        }

    private fun expectedViews(element: JsonElement): List<String> =
        element.jsonArray.map { facet ->
            val options =
                facet.jsonObject.getValue("options").jsonArray.joinToString("|") { option ->
                    val selected = option.flag("selected")
                    val empty = option.flag("empty")
                    "${option.text("id")}=${option.text("label")}" + (if (selected) "+" else "") + (if (empty) "~" else "")
                }
            "${facet.text("id")}/${facet.text("label")}: $options"
        }

    @Test
    fun `the search and the project chips pass the same threads the web passes`() {
        assertTrue(cases.size >= 10)
        for (case in cases) {
            val filter = ThreadFilter(query = case.text("query"), selection = case.selection())
            assertEquals(
                "busca '${filter.query}' e fichas ${filter.selection}",
                case.getValue("ids").strings(),
                filterThreads(threads, filter, names).map { it.id },
            )
        }
    }

    @Test
    fun `the row of project chips is the web one, with the chips the search leaves and the empty ones faded`() {
        for (case in cases) {
            val searched = filterThreads(threads, ThreadFilter(query = case.text("query")), names)
            assertEquals(
                expectedViews(case.getValue("views")),
                render(facetViews(searched, threadFacetDefs(names), case.selection())),
            )
        }
    }

    @Test
    fun `a blank search or no chip is not filtering`() {
        assertFalse(ThreadFilter().active)
        assertFalse(ThreadFilter(query = "   ").active)
        assertTrue(ThreadFilter(query = "x").active)
        assertTrue(ThreadFilter(selection = mapOf("project" to listOf("project-acai"))).active)
    }
}
