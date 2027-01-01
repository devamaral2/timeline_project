package app.braid.mobile.ui.chat

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.ModelOptionsDto
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.Picked
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.findChoice
import app.braid.mobile.domain.chat.modelBlocks
import app.braid.mobile.domain.chat.replyFooter
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val REQUEST_ID = "00000000-0000-4000-8000-000000000101"
private const val DESK_PROVIDER = "machine-00000000-0000-4000-8000-000000000001"

/**
 * O modelo num computador da pessoa (ADR 0107) é um provedor como os outros: o ViewModel real, com a rede real, contra o
 * servidor de teste. As respostas são as fixtures `machine-model-*` e, para as conversas antigas do programa `local-model`,
 * `chat-open-local-model*`.
 */
class ChatComputerModelTest {
    private val requestsPath = "/api/requests"
    private val optionsPath = "$requestsPath/model/options"
    private val requestPath = "$requestsPath/$REQUEST_ID"
    private val onDesk = ModelSelection(ModelProvider(DESK_PROVIDER), "bonsai-2-9b", ModelEffort.Medium)

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        backend.route("GET", optionsPath, status(404))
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
                AppClock { Instant.parse("2026-12-25T12:00:00.000Z") },
                polling,
                ModelSelector(repository, InMemoryModelSelectionStore()),
                DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
                DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
                personAgents = graph.personAgents(),
                projects = graph.projects(),
                externalWrites = graph.externalWrites(),
            ).also { created += it }
        chat.state.first { it.ready }
        return chat
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState = state.first(predicate)

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun sent() = backend.requestsTo("POST", requestsPath)

    private fun assertOnDesk(effort: String) {
        val model = bodyOf(sent().single()).getValue("model").jsonObject
        assertEquals(DESK_PROVIDER, model.getValue("provider").jsonPrimitive.content)
        assertEquals("bonsai-2-9b", model.getValue("model").jsonPrimitive.content)
        assertEquals(effort, model.getValue("effort").jsonPrimitive.content)
    }

    private fun serve(
        options: String,
        answer: String,
    ) {
        backend.route("GET", optionsPath, fixture(options))
        backend.route("POST", requestsPath, fixture("machine-model-accepted", 202))
        backend.route("GET", requestPath, fixture(answer))
    }

    @Test
    fun `picking a model of a computer sends an ordinary request with its provider, model and effort`() =
        runTest {
            serve("machine-model-options", "machine-model-request-done")
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }

            chat.choose(Picked(onDesk, PickerMemory()))
            chat.until { it.picker?.selection == onDesk }
            chat.send("Quanto é 2 + 2?")
            val done = chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant } }

            assertOnDesk("medium")
            val answer = done.messages.filterIsInstance<ChatMessage.Assistant>().single()
            assertEquals("4.", answer.text)
            assertEquals(
                "bonsai 2 9b · médio · mesa-linux",
                replyFooter(requireNotNull(done.model.options).companies, requireNotNull(answer.model)),
            )
            assertFalse(done.readOnly)
        }

    @Test
    fun `the computer model saved as the default of the person is the one of the first message`() =
        runTest {
            serve("machine-model-options-default", "machine-model-request-done")
            val chat = newViewModel()

            chat.send("Quanto é 2 + 2?")
            chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant } }

            assertOnDesk("medium")
        }

    @Test
    fun `with the computer off the default stays and the failure says the sentence of the server`() =
        runTest {
            serve("machine-model-options-off", "machine-model-request-offline")
            val chat = newViewModel()

            chat.send("Quanto é 2 + 2?")
            val failed = chat.until { it.messages.any { m -> m is ChatMessage.Error } }

            assertOnDesk("medium")
            val error = failed.messages.filterIsInstance<ChatMessage.Error>().single()
            assertEquals(
                "O computador mesa-linux não respondeu. Abra o Candeia nele e tente de novo, ou escolha outro modelo.",
                error.text,
            )
            assertEquals(ChatFailureCode.MachineOffline, error.failureCode)
        }

    @Test
    fun `a model on a computer may take longer than the others without the chat giving up`() =
        runTest {
            serve("machine-model-options", "machine-model-request-running")
            val chat = newViewModel(ChatPolling(intervalMs = 10, timeoutMs = 30, claudeCodeTimeoutMs = 60_000))
            chat.open()
            chat.until { it.picker != null }
            chat.choose(Picked(onDesk, PickerMemory()))
            chat.until { it.picker?.selection == onDesk }

            chat.send("um texto comprido")
            // Bem depois do prazo dos outros modelos (30 ms, a cada 10 ms).
            withContext(Dispatchers.Default) {
                withTimeout(5_000) { while (backend.requestsTo("GET", requestPath).size < 10) delay(5) }
            }

            assertEquals(
                REQUEST_ID,
                chat.state.value.pending
                    ?.requestId,
            )
            assertTrue(
                chat.state.value.messages
                    .none { it is ChatMessage.Error },
            )
        }

    @Test
    fun `the picker lists the model of the computer under its company, in the tab with the name of the computer`() {
        val options = modelOptions("machine-model-options")

        val block = modelBlocks(options.companies, emptyList()).single { it.id == DESK_PROVIDER }

        assertEquals("mesa-linux", block.name)
        assertEquals(listOf("Bonsai 2 9B"), block.rows.map { it.model.name })
        assertEquals("PrismML", findChoice(options.companies, onDesk)?.company?.name)
    }

    @Test
    fun `an old conversation of the local-model program opens read-only, and a failed one keeps its reason`() =
        runTest {
            backend.route("GET", requestPath, fixture("chat-open-local-model"))
            val chat = newViewModel()
            chat.openConversation(REQUEST_ID)
            val open = chat.until { it.conversation != null }

            assertTrue(open.readOnly)
            assertNull(open.pending)
            assertFalse(chat.send("E 3 + 3?"))
            assertTrue(sent().isEmpty())

            backend.route("GET", requestPath, fixture("chat-open-local-model-failed"))
            val other = newViewModel()
            other.openConversation(REQUEST_ID)
            val failed = other.until { it.conversation != null && it.messages.any { m -> m is ChatMessage.Error } }
            assertTrue(failed.readOnly)
            assertEquals(
                "O computador não respondeu a tempo. A mensagem não foi processada: abra o app dele e envie de novo.",
                failed.messages
                    .filterIsInstance<ChatMessage.Error>()
                    .last()
                    .text,
            )
        }

    private fun modelOptions(fixture: String) =
        requireNotNull(BraidJson.decodeFromString(ModelOptionsDto.serializer(), Fixtures.text(fixture)).toDomain())
}
