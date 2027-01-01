package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.externalwrite.DefaultExternalWriteRepository
import app.braid.mobile.data.externalwrite.ExternalWritesApi
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import app.braid.mobile.ui.assistant.runAwaitingApproval
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * Os pedidos de aprovação na conversa (ADR 0095) e o turno que continua sozinho depois da decisão: o ViewModel real, com a
 * rede real, contra o servidor de teste.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatExternalWritesTest {
    private val chatId = "chat-1"
    private val chatPath = "/api/requests/$chatId"
    private val writesPath = "/api/external-writes"
    private val now = Instant.parse("2026-12-20T10:10:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        backend.route("GET", "/api/requests/model/options", status(404))
        backend.route("GET", writesPath, fixture("external-writes-empty"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private suspend fun newViewModel(polling: ChatPolling = ChatPolling(intervalMs = 20)): ChatViewModel {
        graph.sessionRepository.restore()
        val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
        val chat =
            ChatViewModel(
                repository,
                graph.sessionRepository,
                AppClock { now },
                polling,
                ModelSelector(repository, InMemoryModelSelectionStore()),
                DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
                DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
                personAgents = graph.personAgents(),
                machines = graph.machines(),
                projects = graph.projects(),
                externalWrites = DefaultExternalWriteRepository(graph.apis.create(ExternalWritesApi::class.java)),
            ).also { created += it }
        chat.state.first { it.ready }
        return chat
    }

    private fun serve(vararg names: String) = backend.route("GET", chatPath, *names.map { fixture(it) }.toTypedArray())

    private fun ChatUiState.shape(): List<String> =
        messages.map {
            when (it) {
                is ChatMessage.User -> "user:${it.text}"
                is ChatMessage.Assistant -> "assistant:${it.text.lineSequence().first()}"
                is ChatMessage.Process -> "process"
                is ChatMessage.AgentSteps -> "steps"
                is ChatMessage.Error -> "error:${it.retryText}"
            }
        }

    private val asked = listOf("user:faça o merge do PR 7", "assistant:Preciso do seu sim para continuar:")

    @Test
    fun `the turn that continues the conversation is never shown as a message of the person`() =
        runTest {
            serve("external-writes-chat-continuation-done")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.state.first { it.conversation != null }

            assertEquals(asked + "assistant:Fiz o merge do pull request #7.", open.shape())
            assertEquals(listOf("faça o merge do PR 7", "Depois da sua decisão"), open.turns.map { it.request })
        }

    private fun answerOf(state: ChatUiState) = state.messages.filterIsInstance<ChatMessage.Assistant>().first()

    private fun ChatUiState.statuses() = writes.requests.map { it.status }

    private suspend fun openedWithCard(): ChatViewModel {
        serve("external-writes-chat-asked")
        val chat = newViewModel()
        chat.openConversation(chatId)
        chat.state.first { it.writes.requests.isNotEmpty() }
        return chat
    }

    private fun sentTo(action: String) = backend.requestsTo("POST", "$writesPath/w1/$action").map { it.body.clone().readUtf8() }

    /** O 409 como a API o manda: `stale` é o pedido já decidido, sem `code`. */
    private fun refusal(kind: String = "stale") = fixture("external-write-refusal-$kind", 409)

    @Test
    fun `the card waits right below the answer of the turn that asked, with everything the worker built`() =
        runTest {
            backend.route("GET", writesPath, fixture("external-writes-pending"))

            val state = openedWithCard().state.value

            val card = state.writesOf(answerOf(state)).single()
            assertEquals("Fazer o merge de um pull request em ana/app (#7)", card.action)
            assertEquals(listOf("Número do pull request", "Mensagem"), card.fields.map { it.label })
            assertEquals(
                12,
                card.fields
                    .last()
                    .value
                    .lines()
                    .size,
            )
            assertTrue(card.readOutside)
            assertEquals("ana/app", card.alwaysAllow?.target)
            assertEquals(ExternalWriteStatus.Pending, card.status)
            assertTrue(state.unplacedWrites.isEmpty())
            // O painel do assistente não desenha o cartão: leva à execução que pediu.
            assertEquals("run-1", runAwaitingApproval(state.writes))
            val read = backend.requestsTo("GET", writesPath).first().requestUrl!!
            assertEquals(setOf("threadId"), read.queryParameterNames)
            assertEquals(chatId, read.queryParameter("threadId"))
        }

    @Test
    fun `after the decision the chat waits for the continuation and shows it, with no message of the person`() =
        runTest {
            serve(
                "external-writes-chat-asked",
                "external-writes-chat-asked",
                "external-writes-chat-continuation-running",
                "external-writes-chat-continuation-done",
            )
            backend.route("GET", writesPath, fixture("external-writes-pending"), fixture("external-writes-done"))
            backend.route("POST", "$writesPath/w1/approval", fixture("external-write-approved"))
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.state.first { it.writes.requests.isNotEmpty() }

            chat.decideExternalWrite("w1", ExternalWriteDecision.Approve)
            val after = chat.state.first { it.messages.size == 3 && it.pending == null }

            assertEquals(asked + "assistant:Fiz o merge do pull request #7.", after.shape())
            assertEquals(listOf("faça o merge do PR 7", "Depois da sua decisão"), after.turns.map { it.request })
            // O "Processo" do turno que pediu diz o que aconteceu com a escrita, sem reabrir a conversa.
            assertEquals(
                "Feita · Saiu com a sua aprovação",
                after.turns
                    .first()
                    .trace
                    ?.entries
                    ?.single()
                    ?.summary,
            )
            assertEquals(listOf(ExternalWriteStatus.Done), after.statuses())
            assertEquals(
                "Merge feito.",
                after.writes.requests
                    .single()
                    .detail,
            )
            assertEquals(1, sentTo("approval").size)
        }

    @Test
    fun `a continuation that failed has nothing to send again`() =
        runTest {
            serve("external-writes-chat-continuation-failed")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.state.first { it.conversation != null }

            assertEquals(asked + "error:", open.shape())
        }

    @Test
    fun `approving after the request expired shows what it became, not a generic failure`() =
        runTest {
            backend.route("GET", writesPath, fixture("external-writes-pending"), fixture("external-writes-expired"))
            backend.route("POST", "$writesPath/w1/approval", refusal())
            val chat = openedWithCard()

            chat.decideExternalWrite("w1", ExternalWriteDecision.Approve)
            val after = chat.state.first { it.statuses() == listOf(ExternalWriteStatus.Expired) && !it.writes.card("w1").deciding }

            assertFalse(after.writes.card("w1").failed)
            assertFalse(after.writes.card("w1").nothingAllowed)
        }

    @Test
    fun `always allowing a public repository asks first, and only then says it was confirmed`() =
        runTest {
            backend.route("GET", writesPath, fixture("external-writes-pending"))
            backend.route(
                "POST",
                "$writesPath/w1/permission",
                refusal("public"),
                refusal("unknown"),
                fixture("external-write-approved"),
            )
            val chat = openedWithCard()

            chat.decideExternalWrite("w1", ExternalWriteDecision.Allow)
            val warned = chat.state.first { it.writes.card("w1").warning != null }
            assertEquals(RepositoryWarning.Public, warned.writes.card("w1").warning)
            assertEquals(listOf(ExternalWriteStatus.Pending), warned.statuses())

            chat.dismissExternalWriteWarning("w1")
            chat.state.first { it.writes.card("w1").warning == null }
            chat.decideExternalWrite("w1", ExternalWriteDecision.Allow)
            chat.state.first { it.writes.card("w1").warning == RepositoryWarning.Unknown }
            chat.decideExternalWrite("w1", ExternalWriteDecision.AllowConfirmed)
            chat.state.first { it.statuses() == listOf(ExternalWriteStatus.Approved) }

            assertEquals(listOf("{}", "{}", """{"confirmed":true}"""), sentTo("permission"))
        }

    @Test
    fun `always allowing what was decided somewhere else says nothing new was allowed`() =
        runTest {
            backend.route("GET", writesPath, fixture("external-writes-pending"), fixture("external-writes-rejected"))
            backend.route("POST", "$writesPath/w1/permission", refusal())
            val chat = openedWithCard()

            chat.decideExternalWrite("w1", ExternalWriteDecision.Allow)
            val after = chat.state.first { it.writes.card("w1").nothingAllowed }

            assertEquals(listOf(ExternalWriteStatus.Rejected), after.statuses())
        }

    @Test
    fun `an answer that was not recorded keeps the buttons and says so`() =
        runTest {
            backend.route("GET", writesPath, fixture("external-writes-pending"))
            backend.route("POST", "$writesPath/w1/rejection", status(500))
            val chat = openedWithCard()

            chat.decideExternalWrite("w1", ExternalWriteDecision.Reject)
            val after = chat.state.first { it.writes.card("w1").failed }

            assertEquals(listOf(ExternalWriteStatus.Pending), after.statuses())
            assertFalse(after.writes.card("w1").deciding)
        }

    @Test
    fun `a new conversation leaves the cards behind`() =
        runTest {
            backend.route("GET", writesPath, fixture("external-writes-pending"))
            val chat = openedWithCard()

            chat.startNewConversation()

            val fresh = chat.state.first { it.messages.isEmpty() && it.writes.requests.isEmpty() }
            assertNull(fresh.taskId)
        }
}
