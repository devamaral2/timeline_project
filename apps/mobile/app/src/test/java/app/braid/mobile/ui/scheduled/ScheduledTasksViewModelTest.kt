package app.braid.mobile.ui.scheduled

import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.time.AppClock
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** A lista das tarefas agendadas (`GET /api/requests/scheduled`): a leitura, a falha, o puxar e a releitura a cada 30 s (S31b). */
@OptIn(ExperimentalCoroutinesApi::class)
class ScheduledTasksViewModelTest {
    private val path = "/api/requests/scheduled"
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ScheduledTasksViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel() =
        ScheduledTasksViewModel(
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            AppClock { now },
        ).also(created::add)

    private suspend fun ScheduledTasksViewModel.content() =
        state.first { it is ScheduledTasksUiState.Content } as ScheduledTasksUiState.Content

    private fun reads() = backend.requestsTo("GET", path).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) {
                while (reads() <
                    count
                ) {
                    delay(5)
                }
            }
        }

    @Test
    fun `it lists the scheduled tasks in the order the API sends, each with its rule and next run`() =
        runTest {
            backend.route("GET", path, fixture("scheduled-tasks-list"))

            val content = newViewModel().content()

            assertEquals(listOf("task-cron", "task-cron-2", "task-once"), content.tasks.map { it.id })
            assertEquals("3 tarefas agendadas", content.title)
            assertEquals(TaskStatus.Running, content.tasks[1].status)
            assertNotNull(content.tasks[0].nextRunAt)
            assertNull(content.tasks[2].nextRunAt)
            assertEquals(now, content.now)
        }

    @Test
    fun `an empty list says zero scheduled tasks`() =
        runTest {
            backend.route("GET", path, fixture("scheduled-tasks-empty"))
            assertEquals("0 tarefas agendadas", newViewModel().content().title)
        }

    @Test
    fun `a first read that fails is a failure of the screen, and trying again reads`() =
        runTest {
            backend.route("GET", path, status(500), fixture("scheduled-tasks-list"))
            val viewModel = newViewModel()
            viewModel.state.first { it == ScheduledTasksUiState.Failed }

            viewModel.retry()

            assertEquals(3, viewModel.content().tasks.size)
        }

    @Test
    fun `while visible it re-reads every 30 seconds, and not while it is out of sight`() =
        runTest {
            backend.route("GET", path, fixture("scheduled-tasks-list"))
            val viewModel = newViewModel()
            viewModel.content()
            val before = reads()

            advanceTimeBy(120_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads())

            viewModel.setVisible(true)
            advanceTimeBy(29_999)
            runCurrent()
            assertEquals(before, reads())
            advanceTimeBy(1)
            runCurrent()
            awaitReads(before + 1)
        }

    @Test
    fun `a pull that fails keeps the list and warns, and the next good one clears the warning`() =
        runTest {
            var broken = false
            backend.route("GET", path) { if (broken) status(503) else fixture("scheduled-tasks-list") }
            val viewModel = newViewModel()
            viewModel.content()

            broken = true
            viewModel.pull()
            val failed = viewModel.state.first { it is ScheduledTasksUiState.Content && !it.refreshing && it.pullNotice != null }
            assertEquals(3, (failed as ScheduledTasksUiState.Content).tasks.size)

            broken = false
            viewModel.pull()
            viewModel.state.first { it is ScheduledTasksUiState.Content && !it.refreshing && it.pullNotice == null && reads() >= 3 }
        }
}
