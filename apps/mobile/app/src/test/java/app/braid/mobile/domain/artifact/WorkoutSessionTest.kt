package app.braid.mobile.domain.artifact

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.domain.request.editEntityTypeOfArtifact
import app.braid.mobile.domain.task.hasInlineContent
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** O treino do relógio: o que `workoutViewOf` e a linha de lista do web devolveram, campo a campo. */
class WorkoutSessionTest {
    private val fixture = Fixtures.json("workout-session").jsonObject
    private val sessions = fixture.getValue("sessions").jsonArray.map { it.jsonObject }

    private fun artifactOf(case: JsonObject): Artifact =
        BraidJson.decodeFromJsonElement(ArtifactDto.serializer(), case.getValue("artifact")).toDomain()

    private fun viewOf(artifact: Artifact) = workoutViewOf(artifact.type, artifact.data as WorkoutSessionData)

    @Test
    fun `the lead of a session is what the web wrote`() {
        for (case in sessions) {
            val artifact = artifactOf(case)
            val view = viewOf(artifact)
            val web = case.getValue("view").jsonObject

            assertEquals(artifact.id, web.text("title"), view.title)
            assertEquals(artifact.id, figureOf(web.getValue("headline")), view.headline)
            assertEquals(artifact.id, figureOf(web.getValue("side")), view.side)
            assertEquals(artifact.id, web.objects("stats").map { WorkoutStat(it.text("value"), it.text("label")) }, view.stats)
        }
    }

    @Test
    fun `the route, the splits and the running form are what the web wrote`() {
        for (case in sessions) {
            val artifact = artifactOf(case)
            val view = viewOf(artifact)
            val web = case.getValue("view").jsonObject

            assertEquals(artifact.id, routeOf(web.getValue("route")), view.route)
            val splits =
                web.objects("splits").map {
                    WorkoutSplitRow(
                        label = it.text("label"),
                        pace = it.text("pace"),
                        speed = it.getValue("speed").jsonPrimitive.int,
                        partial = it.getValue("partial").jsonPrimitive.boolean,
                        heartRate = it.textOrNull("heartRate"),
                        calories = it.textOrNull("calories"),
                        cadence = it.textOrNull("cadence"),
                    )
                }
            assertEquals(artifact.id, splits, view.splits)
            val form =
                web.objects("form").map {
                    WorkoutFormRow(
                        it.text("name"),
                        it.text("value"),
                        it.text("min"),
                        it.text("max"),
                        it.getValue("position").jsonPrimitive.int,
                    )
                }
            assertEquals(artifact.id, form, view.form)
        }
    }

    @Test
    fun `the zones, the signals and the training effect are what the web wrote`() {
        for (case in sessions) {
            val artifact = artifactOf(case)
            val view = viewOf(artifact)
            val web = case.getValue("view").jsonObject

            val zones =
                web.objects("zones").map {
                    WorkoutZone(
                        zone = it.getValue("zone").jsonPrimitive.int,
                        label = it.text("label"),
                        time = it.textOrNull("time"),
                        percent = it.textOrNull("percent"),
                        seconds = it.getValue("seconds").jsonPrimitive.double,
                    )
                }
            assertEquals(artifact.id, zones, view.zones)
            val signals = web.objects("signals").map { WorkoutSignal(it.text("name"), it.text("value"), it.textOrNull("aside")) }
            assertEquals(artifact.id, signals, view.signals)
            val effect =
                (web.getValue("effect") as? JsonObject)?.let { effect ->
                    WorkoutEffect(
                        effect.objects("rows").map {
                            WorkoutEffectRow(it.text("name"), it.text("value"), it.getValue("amount").jsonPrimitive.double)
                        },
                        effect.textOrNull("load"),
                    )
                }
            assertEquals(artifact.id, effect, view.effect)
        }
    }

    @Test
    fun `the fixture covers every type, with and without each section`() {
        val views = sessions.map { artifactOf(it) }.map { it.type to viewOf(it) }

        assertEquals(WORKOUT_SESSION_ARTIFACT_TYPES, views.map { it.first }.toSet())
        assertTrue(views.any { (_, view) -> view.route != null && view.splits.isNotEmpty() && view.form.size == 3 })
        assertTrue(views.any { (type, view) -> type == ArtifactType.Treadmill && view.route == null && view.splits.isNotEmpty() })
        assertTrue(views.any { (_, view) -> view.side == null && view.stats.isEmpty() && view.zones.isEmpty() && view.effect == null })
        assertTrue(views.any { (_, view) -> view.side?.value == "0 kcal" })
        assertTrue(views.any { (_, view) -> view.effect?.rows?.isEmpty() == true && view.effect?.load != null })
        assertTrue(views.any { (_, view) -> view.splits.any { it.partial } })
    }

    @Test
    fun `the list row of a session is what the web wrote`() {
        val now = Instant.parse(fixture.getValue("now").jsonPrimitive.content)
        for (case in sessions) {
            val artifact = artifactOf(case)
            val facts = artifactRowFacts(artifact, now)
            val web = case.getValue("facts").jsonObject
            val layout = artifactRowLayout(facts)
            val webLayout = case.getValue("layout").jsonObject

            val support = web.objects("support").map { it.text("text") to it.textOrNull("style") }
            assertEquals(artifact.id, support, facts.support.map { it.text to it.style?.code })
            assertEquals(artifact.id, web.getValue("tags").jsonArray.map { it.jsonPrimitive.content }, facts.tags)
            assertNull(artifact.id, facts.figure)
            assertEquals(artifact.id, webLayout.textOrNull("rightMeta"), layout.rightMeta)
            assertEquals(artifact.id, webLayout.text("secondLine"), layout.secondLine)
        }
    }

    @Test
    fun `a session shows inside the task and has no way to be edited`() {
        for (artifact in sessions.map { artifactOf(it) }) {
            assertTrue(artifact.id, hasInlineContent(artifact))
            assertNull(artifact.id, editEntityTypeOfArtifact(artifact.type, artifact.global))
            assertEquals(artifact.id, false, artifact.type.isFreeText)
        }
    }

    @Test
    fun `the route is drawn as the web draws it`() {
        for (case in fixtureCases("workout-session", "workoutRouteOf")) {
            val points =
                (case.args[0] as? JsonArray)?.map { point ->
                    point.jsonArray[0].jsonPrimitive.double to point.jsonArray[1].jsonPrimitive.double
                }

            assertEquals(case.toString(), routeOf(case.result), workoutRouteOf(points))
        }
    }

    @Test
    fun `clock, kilometres and pace are written as the web writes them`() {
        for (case in fixtureCases("workout-session", "workoutClock")) {
            assertEquals(case.toString(), case.resultString, workoutClock(case.args[0].jsonPrimitive.double))
        }
        for (case in fixtureCases("workout-session", "workoutKilometres")) {
            assertEquals(case.toString(), case.resultString, workoutKilometres(case.args[0].jsonPrimitive.double))
        }
        for (case in fixtureCases("workout-session", "workoutPaceSeconds")) {
            val meters =
                case.args[0]
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.double
            val expected =
                case.result
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.int
                    ?.toLong()

            assertEquals(case.toString(), expected, workoutPaceSeconds(meters, case.args[1].jsonPrimitive.double))
        }
    }

    /** O `JSON.stringify` do gerador tira os campos `undefined`: ausente e nulo são a mesma coisa. */
    private fun JsonObject.textOrNull(key: String): String? = get(key)?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.objects(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    private fun figureOf(element: JsonElement): WorkoutFigure? =
        (element as? JsonObject)?.let { WorkoutFigure(it.text("label"), it.text("value"), it.textOrNull("unit")) }

    private fun routeOf(element: JsonElement): WorkoutRoute? =
        (element as? JsonObject)?.let { route ->
            fun point(key: String) =
                route.getValue(key).jsonArray.let { WorkoutRoutePoint(it[0].jsonPrimitive.double, it[1].jsonPrimitive.double) }
            WorkoutRoute(route.text("path"), point("start"), point("end"))
        }
}
