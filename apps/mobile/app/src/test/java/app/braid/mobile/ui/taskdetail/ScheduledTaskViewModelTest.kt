package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.domain.task.ScheduleMode
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.agentProfileLabel
import app.braid.mobile.domain.task.scheduledRunAttemptLabel
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.scheduleLabel
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicInteger

/** O detalhe da tarefa agendada pela rede: o agendamento, o histórico, "Executar agora" e a releitura a cada 3 s. */
@OptIn(ExperimentalCoroutinesApi::class)
class ScheduledTaskViewModelTest {
    private val taskPath = "/api/tasks/task-cron"
    private val schedulePath = "/api/requests/scheduled/task-cron"
    private val runsPath = "/api/requests/scheduled/task-cron/runs"
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ScheduledTaskViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", userId = "user-7", email = "a@b.c", name = "Ana")
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun serve(schedule: String = "scheduled-task") {
        backend.route("GET", taskPath, fixture("task-detail-scheduled"))
        backend.route("GET", schedulePath, fixture(schedule))
    }

    private suspend fun newViewModel(): ScheduledTaskViewModel {
        graph.sessionRepository.restore()
        return ScheduledTaskViewModel(
            SavedStateHandle(mapOf("taskId" to "task-cron")),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            AppClock { now },
        ).also(created::add)
    }

    private suspend fun ScheduledTaskViewModel.until(condition: (ScheduledTaskUiState.Content) -> Boolean): ScheduledTaskUiState.Content =
        state.first { it is ScheduledTaskUiState.Content && condition(it) } as ScheduledTaskUiState.Content

    private suspend fun ScheduledTaskViewModel.loaded() = until { !it.loadingSchedule }

    private fun reads(path: String): Int = backend.requestsTo("GET", path).size

    private fun runKeys(): List<String?> = backend.requestsTo("POST", runsPath).map { it.getHeader("Idempotency-Key") }

    /** Espera o servidor de teste receber [count] leituras de [path], em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitReads(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (reads(path) < count) delay(5) }
    }

    private fun accepted() = fixture("scheduled-run-started", code = 202)

    @Test
    fun `it shows the rule, the next three runs and the history in the order the API sends`() =
        runTest {
            serve()

            val content = newViewModel().loaded()

            assertEquals("Resumo da manhã", content.task.card.name)
            assertEquals(TaskStatus.Queued, content.status)
            assertEquals("Todo dia · 07:00", scheduleLabel(checkNotNull(content.scheduled?.schedule)))
            assertEquals(
                listOf("2026-09-15T10:00:00Z", "2026-09-16T10:00:00Z", "2026-09-17T10:00:00Z").map(Instant::parse),
                content.nextRuns,
            )
            assertEquals(listOf("run-new", "run-nostart", "run-failed"), content.runs.map { it.id })
            assertEquals(
                listOf("Tentativa 2 de 4", "Tentativa 1 de 4", "Tentativa 1 de 4"),
                content.runs.map { scheduledRunAttemptLabel(it.attempt) },
            )
            assertFalse(content.busy)
            assertNull(content.problem)
        }

    @Test
    fun `the chosen agent is shown by its label, and a task without one shows none`() =
        runTest {
            serve("scheduled-task-agent")
            val chosen = newViewModel().loaded()
            assertEquals("email", chosen.agent)
            assertEquals("E-mail e treinos", chosen.agent?.let(::agentProfileLabel))

            serve()
            assertNull(newViewModel().loaded().agent)
        }

    @Test
    fun `a one-time task waiting for a new attempt has no next time and is still re-read`() =
        runTest {
            serve("scheduled-task-retrying")
            val viewModel = newViewModel()
            assertNull(viewModel.loaded().scheduled?.nextRunAt)
            val before = reads(schedulePath)

            viewModel.setVisible(true)
            advanceTimeBy(30_000)
            runCurrent()

            awaitReads(schedulePath, before + 1)
        }

    @Test
    fun `a task without a schedule says so and still shows the instruction`() =
        runTest {
            backend.route("GET", taskPath, fixture("task-detail-scheduled"))
            backend.route("GET", schedulePath, status(404))

            val content = newViewModel().loaded()

            assertEquals(ScheduleProblem.Missing, content.problem)
            assertFalse("no history to claim", content.showsRuns)
            assertTrue(content.task.description.isNotEmpty())
        }

    @Test
    fun `a schedule that does not load is a failure of its own`() =
        runTest {
            backend.route("GET", taskPath, fixture("task-detail-scheduled"))
            backend.route("GET", schedulePath, status(500))

            val content = newViewModel().loaded()

            assertEquals(ScheduleProblem.Failed, content.problem)
            assertFalse(content.showsRuns)
        }

    @Test
    fun `a task that does not exist is not found`() =
        runTest {
            backend.route("GET", taskPath, status(404))

            newViewModel().state.first { it == ScheduledTaskUiState.Missing }
        }

    @Test
    fun `a task that does not load can be tried again`() =
        runTest {
            backend.route("GET", taskPath, status(500), fixture("task-detail-scheduled"))
            backend.route("GET", schedulePath, fixture("scheduled-task"))
            val viewModel = newViewModel()
            viewModel.state.first { it == ScheduledTaskUiState.Failed }

            viewModel.retry()

            assertEquals("task-cron", viewModel.loaded().task.id)
        }

    @Test
    fun `run now posts with a key and no body, stays disabled and then shows the open run`() =
        runTest {
            serve()
            val gate = RequestGate()
            backend.route("POST", runsPath) {
                gate.pass()
                accepted()
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            backend.route("GET", schedulePath, fixture("scheduled-task-running"))
            gate.close()

            viewModel.runNow()
            val starting = viewModel.until { it.starting }
            assertTrue(starting.busy)
            viewModel.runNow()
            gate.open()
            val content = viewModel.until { !it.starting }

            assertEquals(TaskStatus.Running, content.status)
            assertTrue(content.busy)
            assertNull(content.runError)
            assertEquals("run-open", content.runs.first().id)
            val post = backend.requestsTo("POST", runsPath).single()
            assertEquals(0L, post.bodySize)
            assertFalse(post.getHeader("Idempotency-Key").isNullOrEmpty())
        }

    @Test
    fun `with an open run the button is off and nothing is posted`() =
        runTest {
            serve("scheduled-task-running")
            val viewModel = newViewModel()
            assertTrue(viewModel.loaded().busy)

            viewModel.runNow()

            assertTrue(runKeys().isEmpty())
        }

    @Test
    fun `a run already open is a notice, re-reads the task and the next attempt has a new key`() =
        runTest {
            serve()
            backend.route("POST", runsPath, status(409), accepted())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.runNow()
            val refused = viewModel.until { !it.starting && it.runError != null }

            assertEquals("Já há uma execução em andamento.", refused.runError)
            assertEquals(before + 1, reads(schedulePath))

            viewModel.runNow()
            viewModel.until { !it.starting && it.runError == null }

            val (first, second) = runKeys()
            assertNotEquals(first, second)
        }

    @Test
    fun `a failure keeps the key for the retry, and each answer gets a new one`() =
        runTest {
            serve()
            backend.route("POST", runsPath, status(500), accepted())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.runNow()
            val failed = viewModel.until { !it.starting && it.runError != null }

            assertEquals("Não foi possível executar agora. Tente de novo.", failed.runError)
            assertEquals("nothing was started, nothing to re-read", before, reads(schedulePath))

            viewModel.runNow()
            viewModel.until { !it.starting && it.runError == null }
            viewModel.runNow()
            viewModel.until { !it.starting }
            withContext(Dispatchers.Default) { withTimeout(5_000) { while (runKeys().size < 3) delay(5) } }

            val (first, retry, next) = runKeys()
            assertEquals(first, retry)
            assertNotEquals(retry, next)
        }

    @Test
    fun `waiting for the scheduled time, it re-reads every 30 seconds and only while visible`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads(schedulePath))

            viewModel.setVisible(true)
            advanceTimeBy(29_999)
            runCurrent()
            assertEquals(before, reads(schedulePath))
            advanceTimeBy(1)
            runCurrent()
            awaitReads(schedulePath, before + 1)
        }

    @Test
    fun `a one-time task that ended is not re-read`() =
        runTest {
            serve("scheduled-task-ended")
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()
            val before = reads(schedulePath)

            advanceTimeBy(120_000)
            runCurrent()

            assertEquals(before, reads(schedulePath))
        }

    @Test
    fun `it re-reads every 3 seconds while a run is open and the screen is visible, and slows down when it ends`() =
        runTest {
            serve("scheduled-task-running")
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads(schedulePath))

            viewModel.setVisible(true)
            backend.route("GET", schedulePath, fixture("scheduled-task"))
            advanceTimeBy(3_000)
            runCurrent()
            val ended = viewModel.until { !it.busy }
            val after = reads(schedulePath)
            advanceTimeBy(3_000)
            runCurrent()

            assertEquals(TaskStatus.Queued, ended.status)
            assertEquals(after, reads(schedulePath))
        }

    @Test
    fun `coming back to the screen reads the task and the schedule again`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.setVisible(false)
            backend.route("GET", schedulePath, fixture("scheduled-task-new"))
            viewModel.setVisible(true)
            val content = viewModel.until { it.status == TaskStatus.Preparing }

            assertTrue(content.runs.isEmpty())
            assertTrue(content.showsRuns)
            assertEquals(before + 1, reads(schedulePath))
            awaitReads(taskPath, 2)
        }

    private fun deletes() = backend.requestsTo("DELETE", schedulePath).size

    private fun puts() = backend.requestsTo("PUT", schedulePath)

    private fun noContent() = MockResponse().setResponseCode(204)

    @Test
    fun `deleting asks first, and giving up deletes nothing`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            assertTrue(viewModel.until { true }.delete.open)
            viewModel.dismissDelete()

            assertFalse(viewModel.until { true }.delete.open)
            assertEquals(0, deletes())
        }

    @Test
    fun `confirming deletes the scheduled task and leaves the detail`() =
        runTest {
            serve()
            backend.route("DELETE", schedulePath, noContent())
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            viewModel.confirmDelete()
            viewModel.until { it.deleted }

            assertEquals(1, deletes())
        }

    @Test
    fun `a task already deleted elsewhere only offers going back`() =
        runTest {
            serve()
            backend.route("DELETE", schedulePath, status(404))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            viewModel.confirmDelete()
            val content = viewModel.until { it.delete.gone }

            assertEquals("Esta tarefa já não existe. Ela foi apagada em outro lugar.", content.delete.error)
            assertFalse(content.deleted)
        }

    @Test
    fun `a delete that fails keeps the task and says so`() =
        runTest {
            serve()
            backend.route("DELETE", schedulePath, status(500))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            viewModel.confirmDelete()
            val content = viewModel.until { it.delete.error != null }

            assertEquals("Não foi possível excluir a tarefa. Tente novamente.", content.delete.error)
            assertFalse(content.delete.running)
            assertFalse(content.deleted)
        }

    @Test
    fun `the schedule changes in place and saving sends only the schedule`() =
        runTest {
            serve()
            backend.route("PUT", schedulePath, noContent())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            val editing = viewModel.until { it.edit?.draft?.time == "08:30" }
            assertEquals("Todo dia · 08:30", scheduleLabel(checkNotNull(editing.shownSchedule)))
            viewModel.saveSchedule()
            viewModel.until { it.edit == null }

            val sent =
                Json
                    .parseToJsonElement(
                        puts()
                            .single()
                            .body
                            .clone()
                            .readUtf8(),
                    ).jsonObject
            assertEquals("name, instruction and project stay as the API has them", setOf("schedule"), sent.keys)
            val schedule = sent.getValue("schedule").jsonObject
            assertEquals("08:30", schedule.getValue("time").jsonPrimitive.content)
            assertEquals(TimeZone.getDefault().id, schedule.getValue("timeZone").jsonPrimitive.content)
            assertEquals("the new next time is read", before + 1, reads(schedulePath))
        }

    @Test
    fun `a field changed while the schedule is being saved is not accepted`() =
        runTest {
            serve()
            val gate = RequestGate()
            backend.route("PUT", schedulePath) {
                gate.pass()
                noContent()
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            gate.close()

            viewModel.saveSchedule()
            viewModel.until { it.edit?.saving == true }
            viewModel.changeSchedule { it.copy(time = "09:00") }

            assertEquals(
                "08:30",
                viewModel
                    .until { true }
                    .edit
                    ?.draft
                    ?.time,
            )
            gate.open()
            viewModel.until { it.edit == null }
        }

    /** A de uma vez que já rodou: nada nela se relê sozinho. */
    private fun serveEnded(vararg reads: MockResponse) {
        backend.route("GET", taskPath, fixture("task-detail-scheduled-ended"))
        backend.route("GET", schedulePath, *reads)
    }

    @Test
    fun `a re-read that fails after running now is tried again, without running again`() =
        runTest {
            serveEnded(fixture("scheduled-task-ended"), status(500), fixture("scheduled-task-running"))
            backend.route("POST", runsPath, accepted())
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()

            viewModel.runNow()
            val behind = viewModel.until { !it.starting }
            assertEquals(SCHEDULE_OUTDATED_TEXT, behind.outdatedNotice)
            advanceTimeBy(3_000)
            runCurrent()

            awaitReads(schedulePath, 3)
            val content = viewModel.until { it.status == TaskStatus.Running }
            assertNull(content.outdatedNotice)
            assertEquals(1, runKeys().size)
        }

    @Test
    fun `a re-read that fails after saving the schedule is tried again, without saving again`() =
        runTest {
            serveEnded(fixture("scheduled-task-ended"), status(500), fixture("scheduled-task"))
            backend.route("PUT", schedulePath, noContent())
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(date = "2026-09-20") }
            viewModel.saveSchedule()
            assertEquals(SCHEDULE_OUTDATED_TEXT, viewModel.until { it.edit == null }.outdatedNotice)
            advanceTimeBy(3_000)
            runCurrent()

            awaitReads(schedulePath, 3)
            assertNull(viewModel.until { it.status == TaskStatus.Queued }.outdatedNotice)
            assertEquals(1, puts().size)
        }

    /** A primeira leitura do agendamento só responde [late] depois de outra, mais nova, já estar na tela. */
    private suspend fun assertLateReadIsDropped(late: MockResponse) {
        val gate = RequestGate().apply { close() }
        val calls = AtomicInteger()
        backend.route("GET", taskPath, fixture("task-detail-scheduled-ended"))
        backend.route("GET", schedulePath) {
            if (calls.incrementAndGet() == 1) {
                gate.pass()
                late
            } else {
                fixture("scheduled-task-running")
            }
        }
        backend.route("POST", runsPath, accepted())
        val viewModel = newViewModel()
        viewModel.until { true }
        awaitReads(schedulePath, 1)
        viewModel.runNow()
        val newer = viewModel.until { !it.starting && it.status == TaskStatus.Running }

        gate.open()
        val changed =
            withContext(Dispatchers.Default) {
                withTimeoutOrNull(1_000) { viewModel.state.first { it != newer } }
            }

        assertNull(changed)
    }

    @Test
    fun `an older read that answers after a newer one does not replace it`() =
        runTest { assertLateReadIsDropped(fixture("scheduled-task-ended")) }

    @Test
    fun `an older failure that arrives after a newer read does not clear it`() = runTest { assertLateReadIsDropped(status(404)) }

    @Test
    fun `saving a schedule that did not change closes the editor without a request`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            viewModel.changeSchedule { it.copy(time = "07:00") }
            viewModel.saveSchedule()

            assertNull(viewModel.until { true }.edit)
            assertTrue(puts().isEmpty())
        }

    @Test
    fun `a schedule that cannot be saved says why, promises no run and is not sent`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(mode = ScheduleMode.Cron, expression = "*/5 * * * *") }
            viewModel.saveSchedule()
            val content = viewModel.until { true }

            assertEquals("Deixe pelo menos 15 minutos entre uma execução e outra.", content.editProblem)
            assertTrue(content.nextRuns.isEmpty())
            assertTrue(puts().isEmpty())

            viewModel.cancelScheduleEdit()
            assertEquals(3, viewModel.until { it.edit == null }.nextRuns.size)
        }

    @Test
    fun `a refused save keeps the editor open with the web's sentence`() =
        runTest {
            serve()
            backend.route("PUT", schedulePath, fixture("scheduled-limit-conflict", code = 409))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            viewModel.saveSchedule()
            val content = viewModel.until { it.edit?.failure != null }

            assertEquals("Você já tem 20 tarefas agendadas ativas, o máximo permitido.", content.edit?.failure)
            assertEquals("08:30", content.edit?.draft?.time)
            assertFalse(checkNotNull(content.edit).saving)
        }

    @Test
    fun `a pull that fails keeps the screen and says so, and the next good one clears the notice`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()
            backend.route("GET", schedulePath, status(500))

            viewModel.pull()
            val failed = viewModel.until { !it.refreshing && it.pullNotice != null }

            assertEquals(FAILED_TASK_PULL_NOTICE, failed.pullNotice)
            assertEquals(3, failed.runs.size)
            assertNull(failed.problem)

            backend.route("GET", schedulePath, fixture("scheduled-task-new"))
            viewModel.pull()
            val content = viewModel.until { !it.refreshing && it.runs.isEmpty() }

            assertNull(content.pullNotice)
        }
}
