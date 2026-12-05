package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.deploy.DefaultDeployRunRepository
import app.braid.mobile.data.deploy.DeployRunApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.domain.deploy.DeployRunStatus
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** O detalhe da tarefa de deploy pela rede: a leitura da tarefa e do instantâneo, a sessão e a etapa abertas e a releitura a cada 3 s. */
@OptIn(ExperimentalCoroutinesApi::class)
class DeployTaskViewModelTest {
    private val taskPath = "/api/tasks/deploy-1"
    private val runPath = "/api/tasks/deploy-1/deploy"
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<DeployTaskViewModel>()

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

    private fun serve(run: String = "deploy-run-running") {
        backend.route("GET", taskPath, fixture("task-detail-deploy"))
        backend.route("GET", runPath, fixture(run))
    }

    private suspend fun newViewModel(): DeployTaskViewModel {
        graph.sessionRepository.restore()
        return DeployTaskViewModel(
            SavedStateHandle(mapOf("taskId" to "deploy-1")),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
            DefaultDeployRunRepository(graph.apis.create(DeployRunApi::class.java)),
            AppClock { now },
        ).also(created::add)
    }

    private suspend fun DeployTaskViewModel.content(): DeployTaskUiState.Content =
        state.first { it is DeployTaskUiState.Content } as DeployTaskUiState.Content

    private fun reads(path: String): Int = backend.requestsTo("GET", path).size

    /** Espera o servidor de teste receber [count] leituras de [path], em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitReads(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (reads(path) < count) delay(5) }
    }

    @Test
    fun `it reads the task and the run, opens the running session and picks its first running step`() =
        runTest {
            serve()
            val content = newViewModel().content()

            assertEquals("Deploy braid 04/12/2026 10:00:05", content.task.card.name)
            assertEquals(DeployRunStatus.Running, content.run.status)
            assertEquals("unit-build", content.openSessionId)
            assertEquals("unit", content.selectedStepId("unit-build"))
            assertEquals(
                "build",
                content.run.sessions[1]
                    .steps[1]
                    .id,
            )
            assertEquals(now, content.now)
            assertEquals(1, reads(taskPath))
            assertEquals(1, reads(runPath))
        }

    @Test
    fun `the failed session comes open with the failed step picked`() =
        runTest {
            serve("deploy-run-failed")
            val content = newViewModel().content()

            assertEquals("unit-build", content.openSessionId)
            assertEquals("unit", content.selectedStepId("unit-build"))
            assertEquals("the last step when none failed or runs", "apk-drive", content.selectedStepId("publish"))
        }

    @Test
    fun `a run that is not found, a task that is not found and a failure each say so`() =
        runTest {
            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath, status(404))
            assertEquals(
                DeployTaskUiState.Missing("Execução de deploy não encontrada."),
                newViewModel().state.first {
                    it !is DeployTaskUiState.Loading
                },
            )

            backend.route("GET", runPath, status(403))
            assertEquals(
                DeployTaskUiState.Missing("Execução de deploy não encontrada."),
                newViewModel().state.first {
                    it !is DeployTaskUiState.Loading
                },
            )

            backend.route("GET", taskPath, status(404))
            backend.route("GET", runPath, fixture("deploy-run-running"))
            assertEquals(
                DeployTaskUiState.Missing("Tarefa não encontrada."),
                newViewModel().state.first { it !is DeployTaskUiState.Loading },
            )

            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath, status(503))
            assertEquals(
                DeployTaskUiState.Failed("Não foi possível carregar a execução de deploy. Tente novamente."),
                newViewModel().state.first { it !is DeployTaskUiState.Loading },
            )
        }

    @Test
    fun `retry reads again after a failure`() =
        runTest {
            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath, status(503))
            val viewModel = newViewModel()
            viewModel.state.first { it is DeployTaskUiState.Failed }

            backend.route("GET", runPath, fixture("deploy-run-running"))
            viewModel.retry()

            assertEquals("unit-build", viewModel.content().openSessionId)
        }

    @Test
    fun `the open session follows the pipeline until the person chooses one`() =
        runTest {
            var advanced = false
            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath) { if (advanced) fixture("deploy-run-publishing") else fixture("deploy-run-running") }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            assertEquals("unit-build", viewModel.content().openSessionId)
            advanced = true

            advanceTimeBy(3_000)
            runCurrent()
            val followed =
                viewModel.state.first {
                    it is DeployTaskUiState.Content && it.openSessionId == "publish"
                } as DeployTaskUiState.Content

            assertEquals("deploy", followed.selectedStepId("publish"))
        }

    @Test
    fun `a session the person opened or closed stays that way when the pipeline moves on`() =
        runTest {
            var advanced = false
            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath) { if (advanced) fixture("deploy-run-publishing") else fixture("deploy-run-running") }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.content()

            viewModel.toggleSession("checks")
            assertEquals("checks", viewModel.content().openSessionId)
            viewModel.toggleSession("checks")
            assertNull("closing the open one closes them all", viewModel.content().openSessionId)

            advanced = true
            advanceTimeBy(3_000)
            runCurrent()
            viewModel.state.first {
                it is DeployTaskUiState.Content &&
                    it.run.sessions[2]
                        .steps[0]
                        .state.code == "running"
            }

            assertNull(viewModel.content().openSessionId)
        }

    @Test
    fun `a step the person picked stays picked in its session`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.selectStep("unit-build", "build")

            val content = viewModel.content()
            assertEquals("build", content.selectedStepId("unit-build"))
            assertEquals("typecheck", content.selectedStepId("checks"))
        }

    @Test
    fun `it reads again every 3 seconds only while it is on screen and the run is running`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.content()
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", 1, reads(runPath))

            viewModel.setVisible(true)
            advanceTimeBy(2_999)
            runCurrent()
            assertEquals(1, reads(runPath))
            advanceTimeBy(1)
            runCurrent()
            awaitReads(runPath, 2)
            awaitReads(taskPath, 2)

            viewModel.setVisible(false)
            val whenLeft = reads(runPath)
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(whenLeft, reads(runPath))
        }

    @Test
    fun `it stops reading when the run finishes, after one last read of the task`() =
        runTest {
            var finished = false
            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath) { if (finished) fixture("deploy-run-completed") else fixture("deploy-run-running") }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.content()
            finished = true

            advanceTimeBy(3_000)
            runCurrent()
            viewModel.state.first { it is DeployTaskUiState.Content && it.run.status == DeployRunStatus.Completed }
            awaitReads(taskPath, 2)
            val runReads = reads(runPath)
            val taskReads = reads(taskPath)
            advanceTimeBy(60_000)
            runCurrent()

            assertEquals(runReads, reads(runPath))
            assertEquals(taskReads, reads(taskPath))
        }

    @Test
    fun `a read that fails keeps the last view and the next one tries again`() =
        runTest {
            var broken = false
            backend.route("GET", taskPath, fixture("task-detail-deploy"))
            backend.route("GET", runPath) { if (broken) status(503) else fixture("deploy-run-running") }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.content()
            broken = true

            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(runPath, 2)
            withContext(Dispatchers.Default) { delay(100) }
            assertEquals(DeployRunStatus.Running, (viewModel.state.value as DeployTaskUiState.Content).run.status)

            broken = false
            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(runPath, 3)
            assertTrue(viewModel.state.value is DeployTaskUiState.Content)
        }

    @Test
    fun `pulling reads the task and the run again and a failure keeps the screen with a notice`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.pull()
            viewModel.state.first { it is DeployTaskUiState.Content && !it.refreshing && reads(runPath) == 2 }
            assertNull(viewModel.content().pullNotice)

            backend.route("GET", runPath, status(503))
            viewModel.pull()
            val failed =
                viewModel.state.first {
                    it is DeployTaskUiState.Content && !it.refreshing && it.pullNotice != null
                } as DeployTaskUiState.Content

            assertEquals("Não foi possível atualizar a tarefa. Tente novamente.", failed.pullNotice)
            assertEquals(DeployRunStatus.Running, failed.run.status)
        }
}
