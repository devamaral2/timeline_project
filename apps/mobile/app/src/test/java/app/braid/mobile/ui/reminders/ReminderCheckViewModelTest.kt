package app.braid.mobile.ui.reminders

import app.braid.mobile.domain.reminder.ReminderDelivery
import app.braid.mobile.domain.reminder.ReminderGate
import app.braid.mobile.domain.reminder.isTest
import app.braid.mobile.domain.reminder.missingGates
import app.braid.mobile.domain.reminder.testReminder
import app.braid.mobile.support.FakeReminderAlarms
import app.braid.mobile.support.FakeReminderDevice
import app.braid.mobile.support.MutableClock
import app.braid.mobile.support.TestReminderStores
import app.braid.mobile.support.awaitStored
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.Instant

/** A seção "Lembretes" de Configurações: só os ajustes do aparelho, o AlarmManager e o relógio são trocados. */
@OptIn(ExperimentalCoroutinesApi::class)
class ReminderCheckViewModelTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val now = Instant.parse("2026-09-14T17:00:00Z")
    private val device = FakeReminderDevice()
    private val alarms = FakeReminderAlarms()
    private val created = mutableListOf<ReminderCheckViewModel>()
    private lateinit var stores: TestReminderStores

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        stores = TestReminderStores(folder.root.resolve("reminders.preferences_pb"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        runBlocking { stores.close() }
        Dispatchers.resetMain()
    }

    private fun newViewModel() =
        ReminderCheckViewModel(device, alarms, stores.schedule, stores.deliveries, MutableClock(now)).also { created += it }

    @Test
    fun `coming back from the system settings reads them again`() =
        runBlocking {
            device.current = device.current.copy(overlayAllowed = false)
            val viewModel = newViewModel()
            assertEquals(
                listOf(ReminderGate.Overlay),
                viewModel.state.value.device
                    .missingGates(),
            )

            viewModel.openSettings(ReminderGate.Overlay)
            device.current = device.current.copy(overlayAllowed = true)
            viewModel.refresh()

            assertEquals(listOf(ReminderGate.Overlay), device.opened)
            viewModel.state.awaitStored { it.device.missingGates().isEmpty() }
            Unit
        }

    @Test
    fun `it shows the nearest reminder ahead, never one that already passed`() =
        runBlocking {
            val ahead = testReminder(now)
            stores.schedule.write(
                listOf(
                    ahead.copy(key = "depois", triggerAt = now.plusSeconds(600)),
                    ahead.copy(key = "passou", triggerAt = now.minusSeconds(60)),
                    ahead.copy(key = "logo", triggerAt = now.plusSeconds(60)),
                ),
            )
            val viewModel = newViewModel()

            viewModel.refresh()

            assertEquals(
                "logo",
                viewModel.state
                    .awaitStored { it.next != null }
                    .next
                    ?.key,
            )
        }

    @Test
    fun `a reminder that arrives shows up without reading again`() =
        runBlocking {
            val viewModel = newViewModel()
            val delivery = ReminderDelivery("Reunião", now, now.plusSeconds(2), opened = false)

            stores.deliveries.write(delivery)
            viewModel.state.awaitStored { it.last == delivery }
            stores.deliveries.write(delivery.copy(opened = true))

            assertEquals(
                true,
                viewModel.state
                    .awaitStored { it.last?.opened == true }
                    .last
                    ?.opened,
            )
        }

    @Test
    fun `the test schedules one alarm outside the saved schedule, and a second tap while it waits does nothing`() =
        runBlocking {
            val viewModel = newViewModel()

            viewModel.test()
            viewModel.test()

            val test = alarms.tests.single()
            assertTrue(test.isTest)
            assertEquals(now.plusSeconds(15), test.triggerAt)
            assertTrue(alarms.scheduled.isEmpty())
            assertTrue(viewModel.state.value.testing)
        }
}
