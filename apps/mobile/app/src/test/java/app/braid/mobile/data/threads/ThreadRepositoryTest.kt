package app.braid.mobile.data.threads

import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.thread.ThreadNotFoundException
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test

/** As threads lidas e decididas por `GET /api/threads*` e `PUT /api/threads/{id}/situation` (ADR 0045). */
class ThreadRepositoryTest {
    private lateinit var backend: TestBackend
    private lateinit var repository: DefaultThreadRepository

    @Before
    fun setUp() {
        backend = TestBackend()
        repository = DefaultThreadRepository(TestGraph(backend).apis.create(ThreadsApi::class.java))
    }

    @After
    fun tearDown() = backend.close()

    @Test
    fun `a thread whose last run waits for the answer keeps both, the status of the agent and the decision of the person (ADR 0046)`() =
        runBlocking {
            backend.route("GET", "/api/threads/thread-conversa", fixture("thread-detail-awaiting"))

            val detail = repository.get("thread-conversa")

            assertEquals(AgentRunStatus.AwaitingUser, detail.thread.status)
            assertEquals(ThreadSituation.AwaitingReview, detail.thread.situation)
            assertEquals(listOf(AgentRunStatus.Succeeded, AgentRunStatus.AwaitingUser), detail.runs.map { it.status })
        }

    @Test
    fun `a page is read as sent, with the limit and the cursor asked for`() =
        runBlocking {
            backend.route("GET", "/api/threads", fixture("threads-page-1"))

            val page = repository.page(limit = 50, cursor = "cursor-0")

            assertEquals(listOf("thread-conversa", "run-deploy", "routine-1"), page.items.map { it.id })
            assertEquals("cursor-2", page.nextCursor)
            val url = backend.requestsTo("GET", "/api/threads").single().requestUrl!!
            assertEquals("50", url.queryParameter("limit"))
            assertEquals("cursor-0", url.queryParameter("cursor"))
        }

    @Test
    fun `a thread shows the status of its last run and the decision on it`() =
        runBlocking {
            backend.route("GET", "/api/threads", fixture("threads-list"))

            val threads = repository.page(limit = 50).items.associateBy { it.id }

            val chat = threads.getValue("thread-conversa")
            assertEquals(ThreadSituation.AwaitingReview, chat.situation)
            assertEquals(AgentRunStatus.Failed, chat.status)
            assertEquals("chat-turn", chat.lastRunKind)
            assertEquals(2, chat.runCount)
            assertEquals(ThreadSituation.Routines, threads.getValue("routine-1").situation)
            assertNull("an ordinary thread has no decision", threads.getValue("run-deploy").situation)
            assertNull("a routine that never fired has no status", threads.getValue("routine-vazia").status)
        }

    @Test
    fun `an empty page is empty`() =
        runBlocking {
            backend.route("GET", "/api/threads", fixture("threads-empty"))

            val page = repository.page(limit = 50)

            assertEquals(emptyList<String>(), page.items.map { it.id })
            assertNull(page.nextCursor)
        }

    @Test
    fun `the detail carries the runs, oldest first, each with its own status`() =
        runBlocking {
            backend.route("GET", "/api/threads/thread-conversa", fixture("thread-detail"))

            val detail = repository.get("thread-conversa")

            assertEquals(listOf("run-chat-1", "run-chat-2"), detail.runs.map { it.id })
            assertEquals(listOf(AgentRunStatus.Succeeded, AgentRunStatus.Failed), detail.runs.map { it.status })
            assertEquals(AgentRunStatus.Failed, detail.thread.status)
        }

    @Test
    fun `a thread that is not there, or is someone else's, is not found`() {
        backend.route("GET", "/api/threads/gone", status(404))
        backend.route("GET", "/api/threads/other", status(403))

        assertThrows(ThreadNotFoundException::class.java) { runBlocking { repository.get("gone") } }
        assertThrows(ThreadNotFoundException::class.java) { runBlocking { repository.get("other") } }
    }

    @Test
    fun `deciding a thread sends the situation and returns the thread as it ended`() =
        runBlocking {
            backend.route("PUT", "/api/threads/thread-conversa/situation", fixture("thread-detail-reserved"))

            val detail = repository.setSituation("thread-conversa", ThreadSituation.Reserved)

            assertEquals(ThreadSituation.Reserved, detail.thread.situation)
            assertEquals(body("reserved"), sentBody())
        }

    @Test
    fun `clearing a thread sends an explicit null, which is how the server clears it`() =
        runBlocking {
            backend.route("PUT", "/api/threads/thread-conversa/situation", fixture("thread-detail-cleared"))

            val detail = repository.setSituation("thread-conversa", null)

            assertNull(detail.thread.situation)
            assertEquals(JsonObject(mapOf("situation" to JsonNull)), sentBody())
        }

    private fun body(situation: String) = JsonObject(mapOf("situation" to JsonPrimitive(situation)))

    private fun sentBody() =
        Json.parseToJsonElement(
            backend
                .requestsTo("PUT", "/api/threads/thread-conversa/situation")
                .single()
                .body
                .readUtf8(),
        )
}
