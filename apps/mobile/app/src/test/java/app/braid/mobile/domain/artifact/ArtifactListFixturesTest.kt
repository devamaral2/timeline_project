package app.braid.mobile.domain.artifact

import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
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
            assertEquals("support of ${artifact.id}", support, facts.support.map { it.text to it.style?.code })
            assertEquals("tags of ${artifact.id}", expected.getValue("tags").jsonArray.map { it.jsonPrimitive.content }, facts.tags)
            assertEquals("figure of ${artifact.id}", expected.textOrNull("figure"), facts.figure)
            assertEquals("status of ${artifact.id}", expected.textOrNull("agentStatus"), facts.agentStatus?.code)
        }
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
    fun `the row puts the figure or the first support on the right and the rest below`() {
        val withFigure =
            artifactRowLayout(
                ArtifactRowFacts(
                    support = listOf(ArtifactRowPart("Hoje, 09:00"), ArtifactRowPart("Corrida", ArtifactRowPartStyle.Fill)),
                    tags = listOf("a", "b", "c", "d"),
                    figure = "45 min",
                ),
            )
        assertEquals("45 min", withFigure.rightMeta)
        assertEquals(true, withFigure.figure)
        assertEquals("Hoje, 09:00 · Corrida", withFigure.secondLine)
        assertEquals(listOf("a", "b", "c"), withFigure.tags)
        assertEquals(1, withFigure.hiddenTags)

        val plain = artifactRowLayout(ArtifactRowFacts(support = listOf(ArtifactRowPart("Ontem, 21:12")), tags = emptyList()))
        assertEquals("Ontem, 21:12", plain.rightMeta)
        assertEquals(false, plain.figure)
        assertEquals("", plain.secondLine)
    }
}
