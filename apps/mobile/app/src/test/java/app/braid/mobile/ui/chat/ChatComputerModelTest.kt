package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.Picked
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.machines.MachineTurnTexts
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val REQUEST_ID = "00000000-0000-4000-8000-000000000101"
private const val DESK = "00000000-0000-4000-8000-000000000001"
private const val OLD = "00000000-0000-4000-8000-000000000003"

/**
 * A conversa com o modelo de um computador da pessoa (ADR 0093): o ViewModel real, com a rede real, contra o servidor de
 * teste. As respostas são as fixtures `machine-turn-*` e `chat-open-local-model*`, geradas do contrato do web.
 */
class ChatComputerModelTest {
    private val requestsPath = "/api/requests"
    private val turnsPath = "/api/ai/machines/$DESK/turns"
    private val machinesPath = "/api/ai/machines"
    private val requestPath = "$requestsPath/$REQUEST_ID"
    private val desk = LocalModelChoice(DESK, "bonsai-2-9b", "Bonsai 2 9B")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()
    private val accepted = Fixtures.json("machine-turn-accepted").jsonObject
    private val errors = Fixtures.json("machine-turn-errors").jsonObject

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        backend.route("GET", "$requestsPath/model/options", status(404))
        backend.route("GET", machinesPath, fixture("machine-turn-machines"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private suspend fun newViewModel(): ChatViewModel {
        graph.sessionRepository.restore()
        val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
        val chat =
            ChatViewModel(
                repository,
                graph.sessionRepository,
                AppClock { Instant.parse("2026-12-25T12:00:00.000Z") },
                ChatPolling(intervalMs = 20),
                ModelSelector(repository, InMemoryModelSelectionStore()),
                DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
                DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
                personAgents = graph.personAgents(),
                machines = graph.machines(),
                projects = graph.projects(),
                externalWrites = graph.externalWrites(),
            ).also { created += it }
        chat.state.first { it.ready }
        return chat
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState = state.first(predicate)

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun accepted(name: String): MockResponse =
        MockResponse()
            .setResponseCode(201)
            .setHeader("Content-Type", "application/json")
            .setBody(accepted.getValue(name).toString())

    private fun body(
        status: Int,
        body: String,
    ): MockResponse = MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json").setBody(body)

    private fun turns() = backend.requestsTo("POST", turnsPath)

    private fun ChatUiState.drafts() = messages.filterIsInstance<ChatMessage.Assistant>().filter { it.id.endsWith("-draft") }

    private fun ChatUiState.errors() = messages.filterIsInstance<ChatMessage.Error>()

    @Test
    fun `the first message goes to the computer with the exact body, the draft shows while it answers and the answer replaces it`() =
        runTest {
            backend.route("POST", turnsPath, accepted("created"))
            backend.route("GET", requestPath, fixture("chat-open-local-model-running"), fixture("chat-open-local-model"))
            val chat = newViewModel()
            chat.chooseLocal(desk)

            assertTrue(chat.send("Quanto é 2 + 2?"))
            val answering = chat.until { it.drafts().isNotEmpty() }

            val sent = bodyOf(turns().single())
            assertEquals(setOf("id", "modelId", "message"), sent.keys)
            assertEquals("bonsai-2-9b", sent.getValue("modelId").jsonPrimitive.content)
            assertEquals("Quanto é 2 + 2?", sent.getValue("message").jsonPrimitive.content)
            assertEquals("Dois mais dois", answering.drafts().single().text)
            assertEquals(MachineTurnTexts.pending("Bonsai 2 9B"), answering.pending?.label)
            assertEquals(RequestRoute.Local, answering.turns.single().route)
            assertTrue(answering.localContinues)

            val done = chat.until { it.pending == null && it.drafts().isEmpty() && it.messages.any { m -> m is ChatMessage.Assistant } }
            assertEquals(listOf("4."), done.messages.filterIsInstance<ChatMessage.Assistant>().map { it.text })
            assertEquals(REQUEST_ID, done.conversation?.id)
            assertEquals(DESK, done.conversation?.machine?.id)
            assertFalse(done.readOnly)
        }

    @Test
    fun `the second message continues the conversation of the computer with its id as the session and a new send id`() =
        runTest {
            backend.route("POST", turnsPath, accepted("created"), accepted("next"))
            backend.route("GET", requestPath, fixture("chat-open-local-model"), fixture("chat-open-local-model-two"))
            val chat = newViewModel()
            chat.chooseLocal(desk)
            chat.send("Quanto é 2 + 2?")
            chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant } }

            assertTrue(chat.send("E 3 + 3?"))
            chat.until { turns().size == 2 }

            val first = bodyOf(turns()[0])
            val next = bodyOf(turns()[1])
            assertNull(first["sessionId"])
            assertEquals(REQUEST_ID, next.getValue("sessionId").jsonPrimitive.content)
            assertNotEquals(first.getValue("id"), next.getValue("id"))
            // Nada de projeto, anexo ou ferramenta: só o que o contrato leva.
            assertEquals(setOf("id", "modelId", "message", "sessionId"), next.keys)
        }

    @Test
    fun `a network failure keeps the message and the retry sends the same id, so the API answers with the turn it already has`() =
        runTest {
            backend.route("POST", turnsPath, MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START), accepted("resent"))
            backend.route("GET", requestPath, fixture("chat-open-local-model"))
            val chat = newViewModel()
            chat.chooseLocal(desk)

            chat.send("Quanto é 2 + 2?")
            val failed = chat.until { it.errors().isNotEmpty() }
            val error = failed.errors().single()
            assertTrue(error.reuseMessageId)

            chat.retry(error.id)
            chat.until { it.errors().isEmpty() && it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant } }

            val ids = turns().map { bodyOf(it).getValue("id").jsonPrimitive.content }
            assertEquals(2, ids.size)
            assertEquals(ids[0], ids[1])
        }

    @Test
    fun `each refusal of the turn says what the web says, and only a refusal the person can fix by sending again reuses the id`() =
        runTest {
            val bodies =
                errors
                    .getValue("bodies")
                    .jsonArray
                    .map { it.jsonObject }
                    .associateBy { it.getValue("code").jsonPrimitive.content }
            for (case in errors.getValue("texts").jsonArray.map { it.jsonObject }) {
                val name = case.getValue("name").jsonPrimitive.content
                // Sem texto próprio o web mostra o do código de falha, que o resto dos testes do chat já confere.
                val expected = case["text"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
                val code = case["code"]?.jsonPrimitive?.content
                backend.route(
                    "POST",
                    turnsPath,
                    body(
                        case
                            .getValue("status")
                            .jsonPrimitive.content
                            .toInt(),
                        bodies[code]?.toString() ?: "{}",
                    ),
                )
                val chat = newViewModel()
                chat.chooseLocal(desk)

                chat.send("Quanto é 2 + 2?")
                val state = chat.until { it.errors().isNotEmpty() }

                if (expected != null) assertEquals(name, expected, state.errors().single().text)
                // Só a falha de rede reenvia com o mesmo id: a recusa da API (400, 409) abre outro envio, e a 503 também.
                assertEquals(name, name == "not_found", state.errors().single().reuseMessageId)
                assertNull(name, state.pending)
            }
        }

    @Test
    fun `sensitive data is refused with the text of the server and the message comes back to the field`() =
        runTest {
            backend.route(
                "POST",
                turnsPath,
                body(400, """{"code":"sensitive_data","error":"Parece haver uma senha na mensagem. Tire-a e envie de novo."}"""),
            )
            val chat = newViewModel()
            chat.chooseLocal(desk)

            chat.send("minha senha é 123")
            val state = chat.until { it.errors().isNotEmpty() }

            assertEquals("Parece haver uma senha na mensagem. Tire-a e envie de novo.", state.errors().single().text)
            assertNotNull(state.refusedText)
        }

    @Test
    fun `stopping the answer posts the cancel of the request`() =
        runTest {
            backend.route("POST", turnsPath, accepted("created"))
            backend.route("GET", requestPath, fixture("chat-open-local-model-running"))
            backend.route("POST", "$requestPath/cancel", fixture("chat-request-cancelled"))
            val chat = newViewModel()
            chat.chooseLocal(desk)
            chat.send("Quanto é 2 + 2?")
            chat.until { it.drafts().isNotEmpty() }

            chat.cancel()
            chat.until { it.pending == null }

            assertEquals(1, backend.requestsTo("POST", "$requestPath/cancel").size)
            assertTrue(
                chat.state.value
                    .drafts()
                    .isEmpty(),
            )
        }

    @Test
    fun `a conversation of a computer that is on opens and continues there, text only`() =
        runTest {
            backend.route("GET", requestPath, fixture("chat-open-local-model"))
            backend.route("POST", turnsPath, accepted("next"))
            val chat = newViewModel()

            chat.openConversation(REQUEST_ID)
            val open = chat.until { it.conversation != null }

            assertFalse(open.readOnly)
            assertTrue(open.localContinues)
            assertEquals(DESK, open.conversation?.machine?.id)
            assertEquals(desk, open.model.local)
            assertTrue(chat.send("E 3 + 3?"))
            chat.until { turns().isNotEmpty() }
            val sent = bodyOf(turns().single())
            assertEquals(REQUEST_ID, sent.getValue("sessionId").jsonPrimitive.content)
            assertEquals("bonsai-2-9b", sent.getValue("modelId").jsonPrimitive.content)
        }

    @Test
    fun `the open turn of the computer shows its draft, and a failed one shows the reason it carries`() =
        runTest {
            backend.route("GET", requestPath, fixture("chat-open-local-model-running"))
            val chat = newViewModel()
            chat.openConversation(REQUEST_ID)
            val running = chat.until { it.drafts().isNotEmpty() }
            assertEquals("Dois mais dois", running.drafts().single().text)

            backend.route("GET", requestPath, fixture("chat-open-local-model-failed"))
            val other = newViewModel()
            other.openConversation(REQUEST_ID)
            val failed = other.until { it.conversation != null && it.errors().isNotEmpty() }
            assertEquals(
                "O computador não respondeu a tempo. A mensagem não foi processada: abra o app dele e envie de novo.",
                failed.errors().last().text,
            )
        }

    @Test
    fun `a conversation of a computer that is off, lost its model or is unknown stays read-only`() =
        runTest {
            for (name in listOf("chat-open-local-model-offline", "chat-open-local-model-gone", "chat-open-local-model-unknown")) {
                backend.route("GET", requestPath, fixture(name))
                val chat = newViewModel()

                chat.openConversation(REQUEST_ID)
                val open = chat.until { it.conversation != null }

                assertTrue(name, open.readOnly)
                assertFalse(name, open.localContinues)
                assertNull(name, open.model.local)
            }
        }

    @Test
    fun `choosing a model of the list after the computer opens a new conversation instead of continuing it`() =
        runTest {
            backend.route("POST", turnsPath, accepted("created"))
            backend.route("GET", requestPath, fixture("chat-open-local-model"))
            backend.route(
                "POST",
                requestsPath,
                MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START),
                fixture("chat-open-accepted", 202),
            )
            backend.route("GET", "$requestsPath/model/options", fixture("chat-model-options"))
            val chat = newViewModel()
            chat.chooseLocal(desk)
            chat.send("Quanto é 2 + 2?")
            chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant } }
            chat.loadModels()
            chat.until { it.model.options != null }

            chat.choose(Picked(ModelSelection(ModelProvider.Anthropic, "claude-sonnet-5-5", ModelEffort.Medium), PickerMemory()))
            assertNull(chat.state.value.model.local)
            chat.send("Agora por aqui")
            val failed = chat.until { it.errors().isNotEmpty() }
            // Falhou de rede: o "Tentar de novo" também parte de uma conversa nova, não da sessão do computador.
            chat.retry(failed.errors().single().id)
            chat.until { backend.requestsTo("POST", requestsPath).size == 2 }

            for (request in backend.requestsTo("POST", requestsPath)) assertNull(bodyOf(request)["sessionId"])
            assertEquals(1, turns().size)
        }

    @Test
    fun `a model command in the conversation of the computer opens another one, without its session`() =
        runTest {
            for (command in listOf("/claude no servidor", "/modelo no servidor")) {
                backend.route("POST", turnsPath, accepted("created"))
                backend.route("GET", requestPath, fixture("chat-open-local-model"))
                backend.route("POST", "$requestsPath/model", MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START))
                backend.route("GET", "$requestsPath/model/options", fixture("chat-model-options"))
                val before = backend.requestsTo("POST", "$requestsPath/model").size
                val chat = newViewModel()
                chat.chooseLocal(desk)
                chat.send("Quanto é 2 + 2?")
                chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant } }

                chat.send(command)
                val failed = chat.until { it.errors().isNotEmpty() }

                val sent = backend.requestsTo("POST", "$requestsPath/model").drop(before)
                assertEquals(command, 1, sent.size)
                assertNull(command, bodyOf(sent.single())["sessionId"])
                assertNull(command, failed.model.local)
                assertNull(command, failed.conversation)
            }
        }
}
