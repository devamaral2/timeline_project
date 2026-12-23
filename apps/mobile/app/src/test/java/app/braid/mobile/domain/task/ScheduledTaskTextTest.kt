package app.braid.mobile.domain.task

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.tasks.ScheduleDto
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** Os textos da tarefa agendada e das execuções, conferidos contra as funções do web. */
class ScheduledTaskTextTest {
    @Test
    fun `the names of the schedule's and of a run's statuses are the web's`() {
        val names =
            Fixtures
                .json("schedule-status-names")
                .jsonObject
                .getValue("names")
                .jsonArray
                .map { it.jsonObject }

        assertEquals(9, names.size)
        for (entry in names) {
            val status = TaskStatus.fromCode(entry.getValue("status").jsonPrimitive.content)
            assertEquals(status.code, entry.getValue("task").jsonPrimitive.content, scheduledTaskStatusName(status))
            assertEquals(status.code, entry.getValue("run").jsonPrimitive.content, scheduledRunStatusName(status))
        }
    }

    @Test
    fun `waiting for the activation is not an open request, it only waits like a schedule`() {
        val card =
            BraidJson
                .decodeFromJsonElement(
                    ListSerializer(TaskCardDto.serializer()),
                    Fixtures.json("schedule-cards").jsonObject.getValue("cards"),
                ).map(TaskCardDto::toDomain)
                .first { it.status == TaskStatus.AwaitingActivation }

        assertFalse(isOpenAgentStatus(card.status))
        assertTrue(isAwaitingSchedule(card))
    }

    @Test
    fun `the when of a scheduled task is the web's`() {
        val fixture = Fixtures.json("schedule-cards").jsonObject
        val now = Instant.parse(fixture.getValue("now").jsonPrimitive.content)
        val cards =
            BraidJson
                .decodeFromJsonElement(ListSerializer(TaskCardDto.serializer()), fixture.getValue("cards"))
                .map(TaskCardDto::toDomain)
                .associateBy { it.id }
        val expected = fixture.getValue("when").jsonArray.map { it.jsonObject }

        assertTrue(expected.size > 5)
        for (entry in expected) {
            val id = entry.getValue("id").jsonPrimitive.content
            assertEquals(id, entry.getValue("when").jsonPrimitive.content, cardWhenLabel(cards.getValue(id), now))
        }
    }

    private fun cases(fixture: String) =
        Fixtures
            .json(fixture)
            .jsonObject
            .getValue("cases")
            .jsonArray
            .map { it.jsonObject }

    private fun schedule(element: JsonElement): Schedule =
        checkNotNull(BraidJson.decodeFromJsonElement(ScheduleDto.serializer(), element).toDomain())

    @Test
    fun `which attempt a run is, out of four, is the web's text`() {
        val attempts = cases("schedule-attempts")

        assertEquals(4, attempts.size)
        for (case in attempts) {
            val attempt = case.getValue("attempt").jsonPrimitive.int
            assertEquals(case.getValue("label").jsonPrimitive.content, scheduledRunAttemptLabel(attempt))
        }
    }

    @Test
    fun `what the person changes takes the device zone, and undoing it brings back what was saved`() {
        for (case in cases("schedule-edits")) {
            val patch = case.getValue("patch").jsonObject
            val current = case.getValue("current").jsonObject
            // O patch parcial do web vira o agendamento atual com os campos trocados.
            val patched = schedule(JsonObject(current + patch))

            assertEquals(
                case.getValue("name").jsonPrimitive.content,
                schedule(case.getValue("result")),
                editedSchedule(
                    saved = schedule(case.getValue("saved")),
                    current = schedule(current),
                    change = { patched },
                    timeZone = case.getValue("timeZone").jsonPrimitive.content,
                ),
            )
        }
    }

    @Test
    fun `changing the kind or the frequency puts back a hidden number that is not valid, as the web does`() {
        for (case in cases("schedule-switches")) {
            val patched = schedule(JsonObject(case.getValue("current").jsonObject + case.getValue("patch").jsonObject))

            assertEquals(
                case.getValue("name").jsonPrimitive.content,
                schedule(case.getValue("result")),
                switchedSchedule(patched),
            )
        }
    }

    @Test
    fun `the kind written on the detail of a schedule and of a run is the web's`() {
        val kinds = cases("schedule-kind-codes")

        assertEquals(1, kinds.size)
        for (case in kinds) {
            val kind = TaskKind.entries.first { it.code == case.getValue("kind").jsonPrimitive.content }
            assertEquals(case.getValue("code").jsonPrimitive.content, taskKindCode(kind))
        }
    }

    @Test
    fun `how long a run lasted is the web's text`() {
        val durations = cases("schedule-durations")

        assertTrue(durations.size > 5)
        for (case in durations) {
            fun instant(field: String): Instant? {
                val text = case.getValue(field).jsonPrimitive.contentOrNull
                return text?.let(Instant::parse)
            }
            assertEquals(
                case.toString(),
                case.getValue("label").jsonPrimitive.contentOrNull,
                runDurationLabel(instant("startedAt"), instant("finishedAt")),
            )
        }
    }
}
