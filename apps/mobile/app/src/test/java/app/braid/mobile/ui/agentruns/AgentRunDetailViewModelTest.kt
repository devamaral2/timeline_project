package app.braid.mobile.ui.agentruns

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.agentruns.AgentRunsApi
import app.braid.mobile.data.agentruns.DefaultAgentRunRepository
import app.braid.mobile.data.externalwrite.DefaultExternalWriteRepository
import app.braid.mobile.data.externalwrite.ExternalWritesApi
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.agentrun.runSituationOf
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteStatus
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** A execução aberta pelo id: a leitura, o 404, a releitura enquanto anda e o puxar (S31b, spec 346). */
@OptIn(ExperimentalCoroutinesApi::class)
class AgentRunDetailViewModelTest {
    private val path = "/api/agent-runs/run-deploy"
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<AgentRunDetailViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(id: String = "run-deploy"): AgentRunDetailViewModel =
        AgentRunDetailViewModel(
            SavedStateHandle(mapOf("runId" to id)),
            DefaultAgentRunRepository(graph.apis.create(AgentRunsApi::class.java)),
            AppClock { now },
            externalWrites = DefaultExternalWriteRepository(graph.apis.create(ExternalWritesApi::class.java)),
        ).also(created::add)

    private suspend fun AgentRunDetailViewModel.content() =
        state.first { it is AgentRunDetailUiState.Content } as AgentRunDetailUiState.Content

    private fun reads(): Int = backend.requestsTo("GET", path).size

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
    fun `it reads the run by its id and keeps the instant of the read`() =
        runTest {
            backend.route("GET", path, fixture("agent-run-deploy"))

            val content = newViewModel().content()

            assertEquals("run-deploy", content.detail.run.id)
            assertEquals("Deploy 09a2a33", content.detail.run.meta.title)
            assertEquals(now, content.now)
            assertEquals(1, reads())
        }

    @Test
    fun `a run that is not there says so, and a server error offers to try again`() =
        runTest {
            backend.route("GET", "/api/agent-runs/gone", status(404))
            assertEquals(AgentRunDetailUiState.Missing, newViewModel("gone").state.first { it !is AgentRunDetailUiState.Loading })

            backend.route("GET", "/api/agent-runs/boom", status(500))
            val failed = newViewModel("boom")
            assertEquals(AgentRunDetailUiState.Failed, failed.state.first { it !is AgentRunDetailUiState.Loading })
            backend.route("GET", "/api/agent-runs/boom", fixture("agent-run-chat"))
            failed.retry()
            assertEquals(
                "run-chat",
                failed
                    .content()
                    .detail.run.id,
            )
        }

    @Test
    fun `a run in progress is re-read every 3 seconds, only while visible, and stops when it ends`() =
        runTest {
            var finished = false
            backend.route("GET", path) { if (finished) fixture("agent-run-deploy-done") else fixture("agent-run-deploy") }
            val viewModel = newViewModel()
            viewModel.content()
            val before = reads()

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads())

            viewModel.setVisible(true)
            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(before + 1)

            finished = true
            advanceTimeBy(3_000)
            runCurrent()
            val done = viewModel.state.first { (it as? AgentRunDetailUiState.Content)?.detail?.run?.status == AgentRunStatus.Succeeded }
            assertTrue(done is AgentRunDetailUiState.Content)
            val readsNow = reads()
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(readsNow, reads())
        }

    @Test
    fun `a run waiting for the answer is shown as it is and is not re-read since nothing changes until the person answers`() =
        runTest {
            val awaiting = "/api/agent-runs/run-chat-3"
            backend.route("GET", awaiting, fixture("agent-run-awaiting"))
            val viewModel = newViewModel("run-chat-3")
            val content = viewModel.content()
            assertEquals(AgentRunStatus.AwaitingUser, content.detail.run.status)

            viewModel.setVisible(true)
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(1, backend.requestsTo("GET", awaiting).size)
        }

    private val review = "/api/agent-runs/run-review"

    private fun sentSituations() = backend.requestsTo("PUT", "$review/situation").map { Json.parseToJsonElement(it.body.readUtf8()) }

    private suspend fun AgentRunDetailViewModel.settled() =
        state.first { it is AgentRunDetailUiState.Content && !it.savingSituation } as AgentRunDetailUiState.Content

    @Test
    fun `choosing a situation on the run detail changes the situation of its thread and the screen shows it`() =
        runTest {
            backend.route("GET", review, fixture("agent-run-situation-to-review"))
            backend.route("PUT", "$review/situation", fixture("agent-run-situation-bookmarked"))
            val viewModel = newViewModel("run-review")
            assertEquals(TaskSituation.ToReview, runSituationOf(viewModel.content().detail.run))

            viewModel.chooseSituation(TaskSituation.Bookmarked)
            val saved =
                viewModel.state.first {
                    it is AgentRunDetailUiState.Content && !it.savingSituation && it.detail.run.meta.situation == TaskSituation.Bookmarked
                } as AgentRunDetailUiState.Content

            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("bookmarked")))), sentSituations())
            assertEquals(AgentRunStatus.Succeeded, saved.detail.run.status)
            assertNull(saved.situationNotice)
        }

    @Test
    fun `choosing the situation the run already has writes nothing`() =
        runTest {
            backend.route("GET", review, fixture("agent-run-situation-reviewed"))
            val viewModel = newViewModel("run-review")
            viewModel.content()

            viewModel.chooseSituation(TaskSituation.Reviewed)
            viewModel.settled()

            assertEquals(emptyList<Any>(), sentSituations())
        }

    @Test
    fun `a run the server sent with no situation reads as Revisadas, so choosing Revisadas writes nothing`() =
        runTest {
            backend.route("GET", "/api/agent-runs/run-chat", fixture("agent-run-chat"))
            val viewModel = newViewModel("run-chat")
            viewModel.content()

            viewModel.chooseSituation(TaskSituation.Reviewed)
            viewModel.settled()

            assertEquals(0, backend.requestsTo("PUT", "/api/agent-runs/run-chat/situation").size)
        }

    @Test
    fun `a run waiting for the answer accepts the situation and keeps its status`() =
        runTest {
            backend.route("GET", review, fixture("agent-run-situation-awaiting"))
            backend.route("PUT", "$review/situation", fixture("agent-run-situation-bookmarked"))
            val viewModel = newViewModel("run-review")
            val before = viewModel.content()
            assertEquals(AgentRunStatus.AwaitingUser, before.detail.run.status)

            viewModel.chooseSituation(TaskSituation.Bookmarked)
            val saved = viewModel.settled()

            assertEquals(1, sentSituations().size)
            assertEquals(TaskSituation.Bookmarked, saved.detail.run.meta.situation)
            assertEquals("the answer to the PUT does not flip the status", AgentRunStatus.AwaitingUser, saved.detail.run.status)
        }

    @Test
    fun `a run in the queue or running, and an automatic record, take no situation`() =
        runTest {
            backend.route("GET", path, fixture("agent-run-deploy"))
            val running = newViewModel()
            running.content()
            running.chooseSituation(TaskSituation.Bookmarked)
            running.settled()

            backend.route("GET", review, fixture("agent-run-situation-automatic"))
            val automatic = newViewModel("run-review")
            automatic.content()
            automatic.chooseSituation(TaskSituation.Bookmarked)
            automatic.settled()

            assertEquals(0, backend.requestsTo("PUT", "$path/situation").size)
            assertEquals(0, backend.requestsTo("PUT", "$review/situation").size)
        }

    @Test
    fun `a situation the server refuses goes back to what it was, with a warning`() =
        runTest {
            backend.route("GET", review, fixture("agent-run-situation-to-review"))
            backend.route("PUT", "$review/situation", status(500))
            val viewModel = newViewModel("run-review")
            viewModel.content()

            viewModel.chooseSituation(TaskSituation.Bookmarked)
            val failed = viewModel.state.first { it is AgentRunDetailUiState.Content && !it.savingSituation && it.situationNotice != null }

            failed as AgentRunDetailUiState.Content
            assertEquals(TaskSituation.ToReview, failed.detail.run.meta.situation)
            assertEquals(SITUATION_FAILED_TEXT, failed.situationNotice)
        }

    @Test
    fun `a pull that fails keeps the run and warns, and the next one that works clears the warning`() =
        runTest {
            var broken = false
            backend.route("GET", path) { if (broken) status(503) else fixture("agent-run-deploy") }
            val viewModel = newViewModel()
            viewModel.content()

            broken = true
            viewModel.pull()
            val failed = viewModel.state.first { it is AgentRunDetailUiState.Content && it.pullNotice != null && !it.refreshing }
            assertEquals(RUN_PULL_FAILED_TEXT, (failed as AgentRunDetailUiState.Content).pullNotice)
            assertEquals("run-deploy", failed.detail.run.id)

            broken = false
            viewModel.pull()
            viewModel.state.first { it is AgentRunDetailUiState.Content && it.pullNotice == null && !it.refreshing && reads() >= 3 }
        }

    @Test
    fun `it shows the requests of the run, also of one already finished, and records the refusal`() =
        runTest {
            backend.route("GET", path, fixture("agent-run-deploy"))
            backend.route("GET", "/api/external-writes", fixture("external-writes-pending"))
            backend.route("POST", "/api/external-writes/w1/rejection", fixture("external-write-rejected"))
            val viewModel = newViewModel()

            val read = viewModel.writes.first { it.requests.isNotEmpty() }
            assertEquals("Fazer o merge de um pull request em ana/app (#7)", read.requests.single().action)
            val query = backend.requestsTo("GET", "/api/external-writes").single().requestUrl!!
            assertEquals(setOf("runId"), query.queryParameterNames)
            assertEquals("run-deploy", query.queryParameter("runId"))

            viewModel.decideExternalWrite("w1", ExternalWriteDecision.Reject)

            val after = viewModel.writes.first { it.requests.single().status == ExternalWriteStatus.Rejected }
            assertFalse(after.card("w1").deciding)
        }
}
