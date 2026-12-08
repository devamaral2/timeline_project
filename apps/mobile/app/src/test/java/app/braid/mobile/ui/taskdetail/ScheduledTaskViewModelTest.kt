package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.domain.task.TaskStatus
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
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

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
    fun `it shows the rule, the next three runs and the history, newest first`() =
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
            assertEquals(listOf("run-new", "run-failed", "run-nostart"), content.runs.map { it.id })
            assertFalse(content.busy)
            assertNull(content.problem)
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
    fun `without a next time and without an open run, nothing is re-read`() =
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
