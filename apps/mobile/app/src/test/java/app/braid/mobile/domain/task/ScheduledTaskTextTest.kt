package app.braid.mobile.domain.task

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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

        assertEquals(11, names.size)
        for (entry in names) {
            val status = TaskStatus.fromCode(entry.getValue("status").jsonPrimitive.content)
            assertEquals(status.code, entry.getValue("task").jsonPrimitive.content, scheduledTaskStatusName(status))
            assertEquals(status.code, entry.getValue("run").jsonPrimitive.content, scheduledRunStatusName(status))
        }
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

        assertTrue(expected.size > 20)
        for (entry in expected) {
            val id = entry.getValue("id").jsonPrimitive.content
            assertEquals(id, entry.getValue("when").jsonPrimitive.content, cardWhenLabel(cards.getValue(id), now))
        }
    }

    @Test
    fun `a run lasts in seconds under a minute and in rounded minutes after that`() {
        val start = Instant.parse("2026-09-14T10:00:00.000Z")

        assertEquals("0 s", runDurationLabel(start, start))
        assertEquals("42 s", runDurationLabel(start, start.plusMillis(41_600)))
        assertEquals("1 min", runDurationLabel(start, start.plusSeconds(60)))
        assertEquals("3 min", runDurationLabel(start, start.plusSeconds(190)))
        assertEquals("2 min", runDurationLabel(start, start.plusSeconds(90)))
        assertNull(runDurationLabel(start, null))
        assertNull(runDurationLabel(null, start))
    }
}
