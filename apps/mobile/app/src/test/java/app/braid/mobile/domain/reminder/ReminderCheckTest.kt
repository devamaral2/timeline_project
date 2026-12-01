package app.braid.mobile.domain.reminder

import app.braid.mobile.support.FakeReminderDevice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Duration
import java.time.Instant
import java.time.ZoneId

/** O que falta ligar no aparelho, o lembrete de ensaio e os textos de como o último chegou. */
class ReminderCheckTest {
    private val zone = ZoneId.of("America/Sao_Paulo")
    private val now = Instant.parse("2026-09-14T17:00:00Z")
    private val ready = FakeReminderDevice().current

    @Test
    fun `nothing is missing when everything is on`() {
        assertEquals(emptyList<ReminderGate>(), ready.missingGates())
    }

    @Test
    fun `each setting that is off is the one missing`() {
        val off =
            mapOf(
                ReminderGate.Notifications to ready.copy(notificationsEnabled = false),
                ReminderGate.Channel to ready.copy(channelAlerts = false),
                ReminderGate.FullScreen to ready.copy(fullScreenAllowed = false),
                ReminderGate.Overlay to ready.copy(overlayAllowed = false),
                ReminderGate.Battery to ready.copy(batteryUnrestricted = false),
                ReminderGate.ExactAlarm to ready.copy(exactAlarmsAllowed = false),
                ReminderGate.DoNotDisturb to ready.copy(silencesAlarms = true),
            )

        assertEquals(ReminderGate.entries.toSet(), off.keys)
        for ((gate, state) in off) assertEquals(listOf(gate), state.missingGates())
    }

    @Test
    fun `the test reminder fires in 15 seconds, is nobody's task and is told apart from a real one`() {
        val test = testReminder(now)

        assertEquals(now.plusSeconds(15), test.triggerAt)
        assertEquals("", test.taskId)
        assertTrue(test.isTest)
        assertFalse(test.copy(key = "meeting:2026-09-14T18:00:00.000Z:60").isTest)
        assertTrue(isStillRelevant(test, test.triggerAt))
    }

    @Test
    fun `the next reminder says the time today and the day when it is another one`() {
        val next = testReminder(now).copy(name = "Reunião", triggerAt = Instant.parse("2026-09-14T17:30:00Z"))

        assertEquals("Próximo: 14:30 · Reunião", nextReminderText(next, now, zone))
        assertEquals(
            "Próximo: 15/09 às 14:30 · Reunião",
            nextReminderText(next.copy(triggerAt = next.triggerAt.plus(Duration.ofDays(1))), now, zone),
        )
        assertEquals("Nenhum lembrete agendado.", nextReminderText(null, now, zone))
    }

    @Test
    fun `the last reminder says whether it was late and whether the screen opened`() {
        val trigger = Instant.parse("2026-09-14T16:30:00Z")
        val onTime = ReminderDelivery("Reunião", trigger, trigger.plusSeconds(59), opened = true)

        assertEquals("Último: 13:30, chegou na hora e abriu a tela cheia", lastDeliveryText(onTime, now, zone))
        assertEquals(
            "Último: 13:30, chegou na hora e a tela cheia não abriu",
            lastDeliveryText(onTime.copy(opened = false), now, zone),
        )
        assertEquals(
            "Último: 13:30, chegou 1 minuto atrasado e abriu a tela cheia",
            lastDeliveryText(onTime.copy(arrivedAt = trigger.plusSeconds(60)), now, zone),
        )
        assertEquals(
            "Último: 13:30, chegou 12 minutos atrasado e abriu a tela cheia",
            lastDeliveryText(onTime.copy(arrivedAt = trigger.plusSeconds(720)), now, zone),
        )
        assertNull(lastDeliveryText(null, now, zone))
    }
}
