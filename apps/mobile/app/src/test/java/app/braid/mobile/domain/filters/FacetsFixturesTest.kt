package app.braid.mobile.domain.filters

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.artifactFacetDefs
import app.braid.mobile.domain.task.AGENDA_HIDDEN_KINDS
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.taskFacetDefs
import app.braid.mobile.domain.task.taskStatusFacetValue
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * A gaveta de filtros: o motor das facetas, as facetas das tarefas e as dos artefatos, conferidas contra as funções do
 * web (`facets.ts`, `task-facets.ts`, `artifact-facets.ts`) rodando sobre os mesmos itens (fixtures `facets-*.json`).
 */
class FacetsFixturesTest {
    private fun JsonElement.strings(): List<String> = jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun selectionOf(element: JsonElement): FacetSelection = element.jsonObject.mapValues { (_, values) -> values.strings() }

    /** As fileiras como o web as calculou, no mesmo formato de [render]. */
    private fun expectedViews(element: JsonElement): List<String> =
        element.jsonArray.map { view ->
            val facet = view.jsonObject
            val options =
                facet.getValue("options").jsonArray.joinToString("|") { option ->
                    val item = option.jsonObject
                    "${item.text("id")}=${item.text("label")}" +
                        (if (item.getValue("selected").jsonPrimitive.boolean) "+" else "") +
                        (if (item.getValue("empty").jsonPrimitive.boolean) "~" else "")
                }
            "${facet.text("id")}/${facet.text("label")}: $options"
        }

    private fun render(views: List<FacetView>): List<String> =
        views.map { facet ->
            val options =
                facet.options.joinToString("|") {
                    "${it.id}=${it.label}" + (if (it.selected) "+" else "") + (if (it.empty) "~" else "")
                }
            "${facet.id}/${facet.label}: $options"
        }

    // --- O motor -----------------------------------------------------------------------------------------------------

    private class Item(
        val id: String,
        val values: Map<String, List<String>>,
    )

    @Test
    fun `the engine orders, empties and combines the chips the way the web does`() {
        val fixture = Fixtures.json("facets-engine").jsonObject
        val items =
            fixture.getValue("items").jsonArray.map { raw ->
                Item(
                    raw.jsonObject.text("id"),
                    raw.jsonObject
                        .getValue("values")
                        .jsonObject
                        .mapValues { it.value.strings() },
                )
            }
        val defs =
            fixture.getValue("definitions").jsonArray.map { raw ->
                val definition = raw.jsonObject
                val labels = definition.getValue("labels").jsonObject.mapValues { it.value.jsonPrimitive.content }
                val prefix = definition["prefix"]?.jsonPrimitive?.content
                FacetDef<Item>(
                    id = definition.text("id"),
                    label = definition.text("label"),
                    valuesOf = { it.values[definition.text("id")].orEmpty() },
                    labelOf = { value -> if (prefix != null) "$prefix$value" else labels[value] ?: value },
                    order = definition["order"]?.strings(),
                )
            }

        val cases = fixture.getValue("cases").jsonArray
        assertTrue(cases.size > 5)
        for (raw in cases) {
            val case = raw.jsonObject
            val selection = selectionOf(case.getValue("selection"))
            assertEquals("$selection count", case.getValue("count").jsonPrimitive.int, facetSelectionCount(selection))
            assertEquals("$selection ids", case.getValue("ids").strings(), filterByFacets(items, defs, selection).map { it.id })
            assertEquals("$selection views", expectedViews(case.getValue("views")), render(facetViews(items, defs, selection)))
        }
    }

    @Test
    fun `a value hidden by default stays out until its facet has a choice, as on the web`() {
        val fixture = Fixtures.json("facets-engine").jsonObject
        val items =
            fixture.getValue("items").jsonArray.map { raw ->
                Item(
                    raw.jsonObject.text("id"),
                    raw.jsonObject
                        .getValue("values")
                        .jsonObject
                        .mapValues { it.value.strings() },
                )
            }
        val hidden = fixture.getValue("hidden").jsonObject
        val defs =
            fixture.getValue("definitions").jsonArray.map { raw ->
                val definition = raw.jsonObject
                val id = definition.text("id")
                val labels = definition.getValue("labels").jsonObject.mapValues { it.value.jsonPrimitive.content }
                val prefix = definition["prefix"]?.jsonPrimitive?.content
                FacetDef<Item>(
                    id = id,
                    label = definition.text("label"),
                    valuesOf = { it.values[id].orEmpty() },
                    labelOf = { value -> if (prefix != null) "$prefix$value" else labels[value] ?: value },
                    order = definition["order"]?.strings(),
                    hiddenByDefault = if (id == hidden.text("facet")) hidden.getValue("values").strings() else emptyList(),
                )
            }

        val cases = hidden.getValue("cases").jsonArray
        assertTrue(cases.size > 5)
        for (raw in cases) {
            val case = raw.jsonObject
            val selection = selectionOf(case.getValue("selection"))
            assertEquals("$selection ids", case.getValue("ids").strings(), filterByFacets(items, defs, selection).map { it.id })
            assertEquals("$selection views", expectedViews(case.getValue("views")), render(facetViews(items, defs, selection)))
        }
    }

    @Test
    fun `toggling marks and unmarks, and a facet left with no chip leaves the selection`() {
        val fixture = Fixtures.json("facets-engine").jsonObject
        var selection: FacetSelection = emptyMap()
        for (raw in fixture.getValue("toggles").jsonArray) {
            val step = raw.jsonObject
            selection = toggleFacet(selection, step.text("facet"), step.text("value"))
            assertEquals("${step.text("facet")}/${step.text("value")}", selectionOf(step.getValue("selection")), selection)
            assertEquals(step.getValue("count").jsonPrimitive.int, facetSelectionCount(selection))
        }
    }

    // --- Tarefas -----------------------------------------------------------------------------------------------------

    private val tasks = Fixtures.json("facets-tasks").jsonObject
    private val cards: List<TaskCard> =
        tasks
            .getValue("cards")
            .jsonArray
            .map { BraidJson.decodeFromJsonElement(TaskCardDto.serializer(), it).toDomain() }

    private fun instantOf(raw: JsonElement): Instant? =
        raw
            .takeIf { it != JsonNull }
            ?.jsonPrimitive
            ?.content
            ?.let(Instant::parse)

    @Test
    fun `the status chip is the displayed name, shared by a person and an agent`() {
        val expected = tasks.getValue("statusValues").jsonObject
        for (card in cards) assertEquals(card.id, expected.text(card.id), taskStatusFacetValue(card))
        assertEquals(expected.text("t-cancel"), expected.text("t-agent-cancelled"))
        assertEquals("Cancelado", taskStatusFacetValue(cards.first { it.id == "t-agent-cancelled" }))
        assertEquals("Só agenda", taskStatusFacetValue(cards.first { it.id == "t-reference" }))
    }

    @Test
    fun `every task facet gives the web's values and names, around the day and week boundaries`() {
        for (raw in tasks.getValue("values").jsonArray) {
            val entry = raw.jsonObject
            val now = instantOf(entry.getValue("now"))
            val defs = taskFacetDefs(cards, now)
            val expectedDefs = entry.getValue("defs").jsonArray.map { it.jsonObject }

            assertEquals("$now ids", expectedDefs.map { it.text("id") }, defs.map { it.id })
            assertEquals("$now labels", expectedDefs.map { it.text("label") }, defs.map { it.label })
            assertEquals("$now orders", expectedDefs.map { it["order"]?.takeIf { o -> o != JsonNull }?.strings() }, defs.map { it.order })
            val byCard = entry.getValue("cards").jsonObject
            for (card in cards) {
                val expected = byCard.getValue(card.id).jsonObject
                for (def in defs) assertEquals("$now ${card.id} ${def.id}", expected.getValue(def.id).strings(), def.valuesOf(card))
            }
            val labels = entry.getValue("labels").jsonObject
            for (def in defs) {
                for ((value, label) in labels.getValue(def.id).jsonObject) {
                    assertEquals("$now ${def.id} $value", label.jsonPrimitive.content, def.labelOf(value))
                }
            }
        }
    }

    @Test
    fun `the task chips and the rows that pass match the web for every selection and clock`() {
        val cases = tasks.getValue("cases").jsonArray
        assertTrue(cases.size > 30)
        for (raw in cases) {
            val case = raw.jsonObject
            val now = instantOf(case.getValue("now"))
            val selection = selectionOf(case.getValue("selection"))
            val defs = taskFacetDefs(cards, now)
            assertEquals("$now $selection ids", case.getValue("ids").strings(), filterByFacets(cards, defs, selection).map { it.id })
            assertEquals("$now $selection views", expectedViews(case.getValue("views")), render(facetViews(cards, defs, selection)))
        }
    }

    @Test
    fun `the agenda hides the AI chat until its chip is chosen, as on the web`() {
        val agenda = tasks.getValue("agenda").jsonObject
        assertEquals(agenda.getValue("hiddenKinds").strings(), AGENDA_HIDDEN_KINDS)
        val all = cards + BraidJson.decodeFromJsonElement(TaskCardDto.serializer(), agenda.getValue("chatCard")).toDomain()
        val cases = agenda.getValue("cases").jsonArray
        assertTrue(cases.size > 20)
        for (raw in cases) {
            val case = raw.jsonObject
            val now = instantOf(case.getValue("now"))
            val selection = selectionOf(case.getValue("selection"))
            val defs = taskFacetDefs(all, now, AGENDA_HIDDEN_KINDS)
            assertEquals("$now $selection ids", case.getValue("ids").strings(), filterByFacets(all, defs, selection).map { it.id })
            assertEquals("$now $selection views", expectedViews(case.getValue("views")), render(facetViews(all, defs, selection)))
        }
    }

    // --- Artefatos ---------------------------------------------------------------------------------------------------

    private val artifactsFixture = Fixtures.json("facets-artifacts").jsonObject
    private val artifacts: List<Artifact> =
        artifactsFixture
            .getValue("artifacts")
            .jsonArray
            .map { BraidJson.decodeFromJsonElement(ArtifactDto.serializer(), it).toDomain() }

    @Test
    fun `the type chips keep the contract order and the type the app does not know keeps its code`() {
        assertEquals(artifactsFixture.getValue("typeOrder").strings(), ArtifactType.known.map { it.code })
        val unknown = artifacts.first { it.id == "a-unknown" }
        assertEquals("hologram", unknown.typeCode)
        val type = artifactFacetDefs(Instant.parse(artifactsFixture.getValue("nows").strings().first())).first { it.id == "type" }
        assertEquals(listOf("hologram"), type.valuesOf(unknown))
        assertEquals("hologram", type.labelOf("hologram"))
    }

    @Test
    fun `every artifact facet gives the web's values and names, around the day, week and month boundaries`() {
        for (raw in artifactsFixture.getValue("values").jsonArray) {
            val entry = raw.jsonObject
            val now = Instant.parse(entry.text("now"))
            val defs = artifactFacetDefs(now)
            val expectedDefs = entry.getValue("defs").jsonArray.map { it.jsonObject }

            assertEquals("$now ids", expectedDefs.map { it.text("id") }, defs.map { it.id })
            assertEquals("$now labels", expectedDefs.map { it.text("label") }, defs.map { it.label })
            assertEquals("$now orders", expectedDefs.map { it["order"]?.takeIf { o -> o != JsonNull }?.strings() }, defs.map { it.order })
            val byArtifact = entry.getValue("artifacts").jsonObject
            for (artifact in artifacts) {
                val expected = byArtifact.getValue(artifact.id).jsonObject
                for (def in defs) assertEquals("$now ${artifact.id} ${def.id}", expected.getValue(def.id).strings(), def.valuesOf(artifact))
            }
            val labels = entry.getValue("labels").jsonObject
            for (def in defs) {
                for ((value, label) in labels.getValue(def.id).jsonObject) {
                    assertEquals("$now ${def.id} $value", label.jsonPrimitive.content, def.labelOf(value))
                }
            }
        }
    }

    @Test
    fun `the artifact chips and the rows that pass match the web for every selection and clock`() {
        val cases = artifactsFixture.getValue("cases").jsonArray
        assertTrue(cases.size > 30)
        for (raw in cases) {
            val case = raw.jsonObject
            val now = Instant.parse(case.text("now"))
            val selection = selectionOf(case.getValue("selection"))
            val defs = artifactFacetDefs(now)
            assertEquals("$now $selection ids", case.getValue("ids").strings(), filterByFacets(artifacts, defs, selection).map { it.id })
            assertEquals("$now $selection views", expectedViews(case.getValue("views")), render(facetViews(artifacts, defs, selection)))
        }
    }
}
