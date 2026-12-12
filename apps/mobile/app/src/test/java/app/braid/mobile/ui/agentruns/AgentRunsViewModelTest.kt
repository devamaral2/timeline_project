package app.braid.mobile.ui.agentruns

import app.braid.mobile.data.agentruns.AgentRunsApi
import app.braid.mobile.data.agentruns.DefaultAgentRunRepository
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
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** A lista de execuções de agente (`GET /api/agent-runs`): a leitura, a falha, o puxar e a releitura enquanto alguma anda (S31b). */
@OptIn(ExperimentalCoroutinesApi::class)
class AgentRunsViewModelTest {
    private val path = "/api/agent-runs"
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<AgentRunsViewModel>()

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
        AgentRunsViewModel(DefaultAgentRunRepository(graph.apis.create(AgentRunsApi::class.java)), AppClock { now }).also(created::add)

    private suspend fun AgentRunsViewModel.content() = state.first { it is AgentRunsUiState.Content } as AgentRunsUiState.Content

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
    fun `it lists the runs newest first, asking for the 50 most recent`() =
        runTest {
            backend.route("GET", path, fixture("agent-runs-list"))

            val content = newViewModel().content()

            assertEquals(listOf("run-deploy", "run-scheduled", "run-chat", "run-queued", "run-future"), content.runs.map { it.id })
            assertEquals(
                "50",
                backend
                    .requestsTo("GET", path)
                    .single()
                    .requestUrl!!
                    .queryParameter("limit"),
            )
        }

    @Test
    fun `a first read that fails is a failure of the screen, and trying again reads`() =
        runTest {
            backend.route("GET", path, status(500), fixture("agent-runs-list"))
            val viewModel = newViewModel()
            viewModel.state.first { it == AgentRunsUiState.Failed }

            viewModel.retry()

            assertEquals(5, viewModel.content().runs.size)
        }

    @Test
    fun `with a run in progress it re-reads every 3 seconds, only while visible, and stops when none is left`() =
        runTest {
            var finished = false
            backend.route("GET", path) { if (finished) fixture("agent-runs-empty") else fixture("agent-runs-list") }
            val viewModel = newViewModel()
            viewModel.content()
            val before = reads()

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads())

            viewModel.setVisible(true)
            finished = true
            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(before + 1)
            viewModel.state.first { it is AgentRunsUiState.Content && it.runs.isEmpty() }
            val after = reads()
            advanceTimeBy(60_000)
            runCurrent()

            assertEquals(after, reads())
        }

    @Test
    fun `a pull that fails keeps the list and warns`() =
        runTest {
            var broken = false
            backend.route("GET", path) { if (broken) status(503) else fixture("agent-runs-list") }
            val viewModel = newViewModel()
            viewModel.content()

            broken = true
            viewModel.pull()
            val failed = viewModel.state.first { it is AgentRunsUiState.Content && !it.refreshing && it.pullNotice != null }

            assertEquals(RUNS_PULL_FAILED_TEXT, (failed as AgentRunsUiState.Content).pullNotice)
            assertEquals(5, failed.runs.size)
        }
}
