package app.braid.mobile.domain.artifact

import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** As seções por tipo, a linha de cada artefato e a cor da cápsula, conferidas contra as saídas das funções do web (`documents-groups.json`). */
class ArtifactListFixturesTest {
    private val fixture = Fixtures.json("documents-groups").jsonObject
    private val now = Instant.parse(fixture.text("now"))
    private val json = Json { ignoreUnknownKeys = true }

    private val artifacts: List<Artifact> =
        cases("artifacts").map { json.decodeFromJsonElement(ArtifactDto.serializer(), it).toDomain() }

    private fun cases(name: String): List<JsonObject> = fixture.getValue(name).jsonArray.map { it.jsonObject }

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = get(name)?.takeIf { it != JsonNull }?.jsonPrimitive?.content

    @Test
    fun `the sections keep the web order, title and rows, one per unknown type`() {
        val expected =
            cases("groups").map { group ->
                Triple(group.text("type"), group.text("title"), group.getValue("ids").jsonArray.map { it.jsonPrimitive.content })
            }

        assertEquals(
            expected,
            artifactTypeGroupsOf(artifacts).map { group -> Triple(group.typeCode, group.title, group.artifacts.map { it.id }) },
        )
    }

    @Test
    fun `the strip has every type in the order, also the empty ones, and the unknown ones at the end`() {
        val expected =
            cases("allGroups").map { group -> group.text("type") to group.getValue("ids").jsonArray.map { it.jsonPrimitive.content } }

        val all = allArtifactTypeGroupsOf(artifacts)
        assertEquals(expected, all.map { group -> group.typeCode to group.artifacts.map { it.id } })
        // Os 15 tipos do contrato vêm primeiro, com ou sem artefato; os desconhecidos presentes vão depois, na ordem em que apareceram.
        assertEquals(ArtifactType.known.map { it.code }, all.take(ArtifactType.known.size).map { it.typeCode })
        assertEquals(
            artifactTypeGroupsOf(artifacts).map { it.typeCode }.filter { code ->
                ArtifactType.known.none { it.code == code }
            },
            all.drop(ArtifactType.known.size).map { it.typeCode },
        )
        // Um tipo sem artefato é uma seção vazia com o nome no singular.
        assertEquals(emptyList<String>(), allArtifactTypeGroupsOf(emptyList()).flatMap { group -> group.artifacts.map { it.id } })
        assertEquals(ArtifactType.known.size, allArtifactTypeGroupsOf(emptyList()).size)
        assertEquals("Nota", allArtifactTypeGroupsOf(emptyList()).first().title)
    }

    @Test
    fun `each row says what the web row says`() {
        val rows = cases("rows")
        assertEquals(rows.size, artifacts.size)
        rows.zip(artifacts).forEach { (row, artifact) ->
            val expected = row.getValue("facts").jsonObject
            val facts = artifactRowFacts(artifact, now)
            val support =
                expected
                    .getValue("support")
                    .jsonArray
                    .map { it.jsonObject }
                    .map { it.text("text") to it.textOrNull("style") }
            assertEquals("updated of ${artifact.id}", expected.text("updated"), facts.updated)
            assertEquals("support of ${artifact.id}", support, facts.support.map { it.text to it.style?.code })
            assertEquals("tags of ${artifact.id}", expected.getValue("tags").jsonArray.map { it.jsonPrimitive.content }, facts.tags)
            assertEquals("figure of ${artifact.id}", expected.textOrNull("figure"), facts.figure)
            assertEquals("status of ${artifact.id}", expected.textOrNull("agentStatus"), facts.agentStatus?.code)
        }
    }

    @Test
    fun `the sleep row puts the length, the score and the deep sleep on the third line`() {
        fun layoutOf(id: String) = artifactRowLayout(artifactRowFacts(artifacts.first { it.id == id }, now))

        val deep = layoutOf("doc-sleep-deep")
        assertEquals(null, deep.figure)
        assertEquals("3 h 15 · Pontuação 41 · 48 min profundo", deep.description)
        assertEquals("7 h 30 · Pontuação 82,5 · 1 h 48 profundo", layoutOf("doc-sleep-deep-hours").description)
        assertEquals("7 h 30 · Pontuação 87", layoutOf("doc-sleep").description)
        // Profundo zero não aparece e, sem tempo registrado, só a pontuação fica.
        assertEquals("Pontuação 30", layoutOf("doc-sleep-deep-zero").description)
    }

    @Test
    fun `the third line starts with the first text line of the content, markers trimmed`() {
        fun layoutOf(id: String) = artifactRowLayout(artifactRowFacts(artifacts.first { it.id == id }, now))

        assertEquals("Título com marcador", layoutOf("doc-text-heading").description)
        assertEquals("", layoutOf("doc-text-empty").description)
        assertEquals("Primeiro ponto", layoutOf("doc-email-rule").description)
        // O tipo desconhecido não tem a linha, ainda que traga `body`.
        assertEquals("", layoutOf("doc-future").description)
        assertEquals("Sopa de legumes", layoutOf("doc-food-multiline").description)
    }

    @Test
    fun `the first text line skips blank lines and markdown markers`() {
        assertEquals("", firstTextLine(""))
        assertEquals("Título", firstTextLine("  \r\n\t\r\n# Título \r\nresto"))
        assertEquals("texto", firstTextLine("***\n* * *\ntexto"))
    }

    @Test
    fun `each capsule has the web hue and name, and an unknown type is neutral`() {
        for (case in cases("capsules")) {
            val type = case.text("type")
            assertEquals("hue of $type", case.textOrNull("hue")?.toDouble(), artifactTypeHue(type))
            assertEquals("name of $type", case.text("name"), artifactTypeName(type))
        }
    }

    @Test
    fun `the row says the update, the figure and the description, like the web`() {
        cases("rows").zip(artifacts).forEach { (row, artifact) ->
            val expected = row.getValue("layout").jsonObject
            val layout = artifactRowLayout(artifactRowFacts(artifact, now))
            assertEquals("updated of ${artifact.id}", expected.text("updated"), layout.updated)
            assertEquals("figure of ${artifact.id}", expected.textOrNull("figure"), layout.figure)
            assertEquals("description of ${artifact.id}", expected.text("description"), layout.description)
            assertEquals("alert of ${artifact.id}", expected.getValue("alert").jsonPrimitive.boolean, layout.alert)
            assertEquals("tags of ${artifact.id}", expected.getValue("tags").jsonArray.map { it.jsonPrimitive.content }, layout.tags)
            assertEquals("hidden tags of ${artifact.id}", expected.getValue("hiddenTags").jsonPrimitive.int, layout.hiddenTags)
            assertEquals("status of ${artifact.id}", expected.textOrNull("agentStatus"), layout.agentStatus?.code)
        }
    }

    @Test
    fun `the open type is the chosen one, or the first when none was chosen or it left the view`() {
        val groups = artifactTypeGroupsOf(artifacts)
        val types = groups.map { it.typeCode }
        assertEquals(types.indexOf("food"), openTypeIndex(groups, "food"))
        assertEquals(0, openTypeIndex(groups, null))
        assertEquals(0, openTypeIndex(groups, "router-gone"))
        assertEquals(0, openTypeIndex(emptyList(), "food"))
    }
}
