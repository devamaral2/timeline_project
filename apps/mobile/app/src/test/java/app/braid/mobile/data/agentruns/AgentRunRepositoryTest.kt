package app.braid.mobile.data.agentruns

import app.braid.mobile.domain.agentrun.AgentRunNotFoundException
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException

/** As execuções de agente lidas por `GET /api/agent-runs` e `GET /api/agent-runs/{id}` (S31b, spec 346). */
class AgentRunRepositoryTest {
    private lateinit var backend: TestBackend
    private lateinit var repository: DefaultAgentRunRepository

    @Before
    fun setUp() {
        backend = TestBackend()
        repository = DefaultAgentRunRepository(TestGraph(backend).apis.create(AgentRunsApi::class.java))
    }

    @After
    fun tearDown() = backend.close()

    @Test
    fun `the list is read as sent, newest first, with the limit asked for`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs", fixture("agent-runs-list"))

            val runs = repository.list(limit = 50)

            assertEquals(listOf("run-deploy", "run-scheduled", "run-chat", "run-queued", "run-future"), runs.map { it.id })
            assertEquals(
                "50",
                backend
                    .requestsTo("GET", "/api/agent-runs")
                    .single()
                    .requestUrl!!
                    .queryParameter("limit"),
            )
            val scheduled = runs.first { it.id == "run-scheduled" }
            assertEquals(AgentRunStatus.Failed, scheduled.status)
            assertEquals("sched-1", scheduled.meta.scheduledTaskId)
            assertEquals(2, scheduled.meta.attempt)
            assertEquals("interrupted", scheduled.phase)
            assertNotNull(scheduled.finishedAt)
            assertNull(runs.first { it.id == "run-queued" }.startedAt)
        }

    @Test
    fun `the app says it knows awaiting_user, on the list and on the detail, and reads a run waiting for the answer as it is (ADR 0046)`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs", fixture("agent-runs-status-list"))
            backend.route("GET", "/api/agent-runs/run-chat-3", fixture("agent-run-awaiting"))

            val waiting = repository.list(limit = 50).single { it.id == "run-awaiting_user" }
            val detail = repository.get("run-chat-3")

            assertEquals(AgentRunStatus.AwaitingUser, waiting.status)
            assertEquals(AgentRunStatus.AwaitingUser, detail.run.status)
            assertEquals(
                "awaiting_user",
                backend
                    .requestsTo("GET", "/api/agent-runs")
                    .single()
                    .requestUrl!!
                    .queryParameter("acceptStatus"),
            )
            assertEquals(
                "awaiting_user",
                backend
                    .requestsTo("GET", "/api/agent-runs/run-chat-3")
                    .single()
                    .requestUrl!!
                    .queryParameter("acceptStatus"),
            )
        }

    @Test
    fun `an empty list is empty`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs", fixture("agent-runs-empty"))

            assertEquals(emptyList<String>(), repository.list(limit = 50).map { it.id })
        }

    @Test
    fun `the detail reads the run and its project`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs/run-deploy", fixture("agent-run-deploy"))

            val detail = repository.get("run-deploy")

            assertEquals("run-deploy", detail.run.id)
            assertEquals("deploy", detail.run.kind)
            assertEquals("Deploy 09a2a33", detail.run.meta.title)
            assertEquals("diario", detail.project?.name)
        }

    @Test
    fun `a scheduled run carries the task it belongs to and which attempt it is`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs/run-scheduled", fixture("agent-run-scheduled"))

            val run = repository.get("run-scheduled").run

            assertEquals("scheduled-run", run.kind)
            assertEquals("sched-1", run.meta.scheduledTaskId)
            assertEquals(2, run.meta.attempt)
            assertEquals(AgentRunStatus.Failed, run.status)
        }

    @Test
    fun `a run without project reads with no project`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs/run-chat", fixture("agent-run-chat"))

            assertNull(repository.get("run-chat").project)
        }

    @Test
    fun `the detail reads the situation the server derived from the thread`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs/run-review", fixture("agent-run-situation-to-review"))

            val run = repository.get("run-review").run

            assertEquals(TaskSituation.ToReview, run.meta.situation)
        }

    @Test
    fun `choosing a situation puts it on the run route, saying the app knows awaiting_user, and returns the run the server answers`() =
        runBlocking {
            backend.route("PUT", "/api/agent-runs/run-review/situation", fixture("agent-run-situation-bookmarked"))

            val saved = repository.setSituation("run-review", TaskSituation.Bookmarked)

            val sent = backend.requestsTo("PUT", "/api/agent-runs/run-review/situation").single()
            val url = sent.requestUrl!!
            assertEquals(JsonObject(mapOf("situation" to JsonPrimitive("bookmarked"))), Json.parseToJsonElement(sent.body.readUtf8()))
            assertEquals("awaiting_user", url.queryParameter("acceptStatus"))
            assertEquals(TaskSituation.Bookmarked, saved.meta.situation)
        }

    @Test
    fun `a run that is not there, or is someone else's, is not found`() {
        backend.route("GET", "/api/agent-runs/gone", status(404))
        backend.route("GET", "/api/agent-runs/other", status(403))

        assertThrows(AgentRunNotFoundException::class.java) { runBlocking { repository.get("gone") } }
        assertThrows(AgentRunNotFoundException::class.java) { runBlocking { repository.get("other") } }
    }

    @Test
    fun `choosing a situation on a run that is not there, or still open, fails`() {
        backend.route("PUT", "/api/agent-runs/gone/situation", status(404))
        backend.route("PUT", "/api/agent-runs/open/situation", status(409))

        assertThrows(AgentRunNotFoundException::class.java) { runBlocking { repository.setSituation("gone", TaskSituation.Reviewed) } }
        assertThrows(HttpException::class.java) { runBlocking { repository.setSituation("open", TaskSituation.Reviewed) } }
    }
}
