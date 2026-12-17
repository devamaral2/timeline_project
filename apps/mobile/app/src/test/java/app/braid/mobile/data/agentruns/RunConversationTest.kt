package app.braid.mobile.data.agentruns

import app.braid.mobile.domain.agentrun.RunConversation
import app.braid.mobile.domain.agentrun.RunRole
import app.braid.mobile.domain.agentrun.readConversation
import app.braid.mobile.domain.agentrun.turns
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * A conversa da execução lida pelo log (`GET /api/agent-runs/{id}/updates`): só as falas e o texto ainda pendente, conferidas
 * contra `applyUpdates` do web (`lib/agent-runs/timeline.ts`, fixture `run-conversation-model`).
 */
class RunConversationTest {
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
    fun `the messages, the pending text and the cursor are the web's`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs/run-full/updates", fixture("agent-run-updates-full"))
            val expected =
                Fixtures
                    .json("run-conversation-model")
                    .jsonObject
                    .getValue("expected")
                    .jsonObject

            val conversation = repository.readConversation("run-full")

            assertEquals(
                expected
                    .getValue("cursor")
                    .jsonPrimitive.content
                    .toLong(),
                conversation.cursor,
            )
            assertEquals(
                expected.getValue("messages").jsonArray.map {
                    it.jsonObject
                        .getValue("role")
                        .jsonPrimitive.content to
                        it.jsonObject
                            .getValue("text")
                            .jsonPrimitive.content
                },
                conversation.messages.map { it.role.code to it.text },
            )
            assertEquals(expected.getValue("pending").jsonPrimitive.content, conversation.pending)
        }

    @Test
    fun `it reads the log from the start and keeps reading from the cursor it already has`() =
        runBlocking {
            backend.route("GET", "/api/agent-runs/run-full/updates", fixture("agent-run-updates-full"))

            val first = repository.readConversation("run-full")
            repository.readConversation("run-full", from = first)

            val queries = backend.requestsTo("GET", "/api/agent-runs/run-full/updates").map { it.requestUrl?.query }
            assertEquals(listOf("after=0&limit=200", "after=15&limit=200"), queries)
        }

    @Test
    fun `a message the log does not know the role of only moves the cursor`() {
        val conversation =
            RunConversation.Empty.apply(
                listOf(
                    app.braid.mobile.domain.agentrun
                        .RunUpdate(seq = 4, type = "message", role = "system", text = "x"),
                ),
            )

        assertEquals(4L, conversation.cursor)
        assertEquals(emptyList<Any>(), conversation.messages)
    }

    @Test
    fun `the request the log does not carry comes first from the stored prompt, and the pending text is the agent's draft`() {
        val read = RunConversation(cursor = 3, messages = emptyList(), pending = "Olhando")

        assertEquals(
            listOf(RunRole.User to "organize a semana", RunRole.Assistant to "Olhando"),
            read.turns("organize a semana").map {
                it.role to
                    it.text
            },
        )
        assertEquals(listOf(true), read.turns("organize a semana").filter { it.draft }.map { it.draft })
        assertEquals(listOf(RunRole.Assistant to "Olhando"), read.turns("").map { it.role to it.text })
    }
}
