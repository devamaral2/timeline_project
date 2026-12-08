package app.braid.mobile.domain.timeline

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.tasks.ScheduleDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** A regra dos horários da tarefa agendada, conferida contra `packages/timeline/src/schedule.ts`. */
class ScheduleRuleTest {
    private val cases =
        Fixtures
            .json("schedule-rule")
            .jsonObject
            .getValue("cases")
            .jsonArray
            .map { it.jsonObject }

    private fun nullable(element: kotlinx.serialization.json.JsonElement) = element.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    @Test
    fun `error, sentence and next runs are the ones the TS rule gives`() {
        assertTrue(cases.size > 30)
        var compared = 0
        for (case in cases) {
            val name = case.getValue("name").jsonPrimitive.content
            val json = case.getValue("schedule").jsonObject
            // O intervalo ou o dia quebrado (1,5) não cabe no modelo: o app não lê esse agendamento.
            if (listOf("interval", "monthDay").any { json.getValue(it).jsonPrimitive.double % 1 != 0.0 }) {
                assertNull(name, BraidJson.decodeFromJsonElement(ScheduleDto.serializer(), json).toDomain())
                continue
            }
            val schedule = checkNotNull(BraidJson.decodeFromJsonElement(ScheduleDto.serializer(), json).toDomain()) { name }
            val now = Instant.parse(case.getValue("now").jsonPrimitive.content)

            assertEquals("$name: erro", nullable(case.getValue("error")), scheduleError(schedule))
            assertEquals("$name: o que impede salvar", nullable(case.getValue("problem")), scheduleProblem(schedule, now))
            nullable(case.getValue("label"))?.let { assertEquals("$name: frase", it, scheduleLabel(schedule)) }
            assertEquals(
                "$name: próximas",
                case.getValue("next").jsonArray.map { Instant.parse(it.jsonPrimitive.content) },
                nextRuns(schedule, now, 4),
            )
            compared++
        }
        assertTrue(compared > 30)
    }

    @Test
    fun `the form opens with the same schedule the web opens with, in the device zone`() {
        val defaults =
            Fixtures
                .json("schedule-defaults")
                .jsonObject
                .getValue("cases")
                .jsonArray
                .map { it.jsonObject }
        for (case in defaults) {
            val now = Instant.parse(case.getValue("now").jsonPrimitive.content)
            val zone = case.getValue("timeZone").jsonPrimitive.content
            val expected = BraidJson.decodeFromJsonElement(ScheduleDto.serializer(), case.getValue("schedule")).toDomain()

            assertEquals(zone, expected, defaultSchedule(now, zone))
        }
    }

    @Test
    fun `a schedule with a mode or a frequency this app does not know is not read, without failing`() {
        val json = cases.first().getValue("schedule").jsonObject
        val dto = BraidJson.decodeFromJsonElement(ScheduleDto.serializer(), json)

        assertNull(dto.copy(mode = "lunar").toDomain())
        assertNull(dto.copy(frequency = "yearly").toDomain())
    }
}
