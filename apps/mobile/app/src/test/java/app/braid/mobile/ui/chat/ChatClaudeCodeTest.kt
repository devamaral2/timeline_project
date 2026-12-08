package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.ModelSelectorState
import app.braid.mobile.domain.chat.StoredModelSelection
import app.braid.mobile.domain.chat.modelFooter
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.InMemoryModelSelectionStore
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
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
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
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * O Claude Code da assinatura no chat (ADR 0037), pela fronteira de rede: a mensagem fora de um modo vai à rota do modelo, a
 * barra "/" ganha os comandos dele e o chat espera o turno longo.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatClaudeCodeTest {
    private val first = "R00000000000000000000000A1"
    private val requestsPath = "/api/requests"
    private val firstPath = "$requestsPath/$first"
    private val optionsPath = "$requestsPath/model/options"
    private val modelPath = "$requestsPath/model"
    private val commandsPath = "$requestsPath/model/claude-code/commands"

    private var now = Instant.parse("2026-09-14T14:00:00.000Z")
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

    private val claudeDefault = ModelSelection(ModelProvider.ClaudeCode, "default", ModelEffort.Medium)

    /** O aparelho com a assinatura do Claude já escolhida no seletor. */
    private fun storeWith(selection: ModelSelection?) =
        InMemoryModelSelectionStore(selection?.let { StoredModelSelection(it, mapOf(it.provider to it.model)) })

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private suspend fun newViewModel(
        store: InMemoryModelSelectionStore = storeWith(claudeDefault),
        polling: ChatPolling = ChatPolling(),
    ): ChatViewModel {
        graph.sessionRepository.restore()
        val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
        return ChatViewModel(
            repository,
            graph.sessionRepository,
            AppClock { now },
            polling,
            ModelSelector(repository, store),
            DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
        ).also { created += it }
            .also { it.state.first { state -> state.ready } }
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState =
        withContext(Dispatchers.Default) { withTimeout(10_000) { state.first(predicate) } }

    private suspend fun awaitRequests(
        method: String,
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (backend.requestsTo(method, path).size < count) delay(5) }
    }

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content

    private fun JsonObject.selection() = getValue("model").jsonObject

    private fun ChatUiState.answered() =
        pending == null && messages.lastOrNull().let { it is ChatMessage.Assistant && it.id.endsWith("-answer") }

    private fun serveClaude() {
        backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
        backend.route("POST", modelPath, fixture("chat-claude-accepted", 202))
        backend.route("GET", firstPath, fixture("chat-claude-accepted"), fixture("chat-claude-done"))
    }

    @Test
    fun `with the subscription chosen, a message outside a mode goes to Claude Code by the model route, and the next turn too`() =
        runTest {
            serveClaude()
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }

            chat.send("/context")
            val running = chat.until { it.pending?.requestId == first }
            assertEquals("Falando com Padrão do Claude Code", running.pending?.label)
            val done = chat.until { it.answered() && it.messages.size >= 2 }

            val body = bodyOf(backend.requestsTo("POST", modelPath).single())
            assertEquals("/context", body.string("text"))
            assertEquals("claude_code", body.selection().string("provider"))
            assertEquals("default", body.selection().string("model"))
            assertEquals("medium", body.selection().string("effort"))
            assertEquals(0, backend.requestsTo("POST", requestsPath).size)
            // Não é um modo: só a escolha do seletor manda a mensagem ao Claude Code.
            assertNull(done.agentMode)
            val answer = done.messages.last() as ChatMessage.Assistant
            assertEquals("Contexto: 12% usado.", answer.text)
            assertEquals("padrão do claude code · médio · claude code", modelFooter(done.model.options, requireNotNull(answer.model)))

            chat.send("e agora?")
            chat.until { it.answered() && it.messages.size >= 4 }
            val second = bodyOf(backend.requestsTo("POST", modelPath)[1])
            assertEquals("e agora?", second.string("text"))
            assertEquals(first, second.string("sessionId"))
            assertEquals("claude_code", second.selection().string("provider"))
            assertEquals(0, backend.requestsTo("POST", requestsPath).size)
        }

    @Test
    fun `the first message goes to Claude Code even before the chat has read the options`() =
        runTest {
            serveClaude()
            val haiku = ModelSelection(ModelProvider.ClaudeCode, "haiku", ModelEffort.Low)
            val chat = newViewModel(storeWith(haiku))

            chat.send("/context")
            chat.until { it.answered() }

            val body = bodyOf(backend.requestsTo("POST", modelPath).single())
            assertEquals("/context", body.string("text"))
            assertEquals("haiku", body.selection().string("model"))
            assertEquals("low", body.selection().string("effort"))
            assertEquals(0, backend.requestsTo("POST", requestsPath).size)
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)
        }

    @Test
    fun `a conversation of the agenda assistant stays with it after switching to the subscription`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-request-queued"), fixture("chat-request-done"))
            val chat = newViewModel(storeWith(null))
            chat.open()
            chat.until { it.picker != null }

            chat.send("o que tenho hoje?")
            chat.until { it.pending == null && it.messages.size == 2 }
            chat.chooseModel("default", ModelProvider.ClaudeCode)
            val switched = chat.until { it.model.selection?.provider == ModelProvider.ClaudeCode }
            // O modelo é o da conversa: a barra "/" não oferece os comandos do Claude Code nela.
            assertFalse(switched.claudeCodeActive)

            chat.send("e amanhã?")
            chat.until { it.pending == null && it.messages.size == 4 }

            assertEquals(2, backend.requestsTo("POST", requestsPath).size)
            assertEquals(0, backend.requestsTo("POST", modelPath).size)
            assertEquals(0, backend.requestsTo("GET", commandsPath).size)
        }

    @Test
    fun `the phone assistant panel keeps a message outside a mode on the agenda assistant with the subscription chosen`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"))
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-request-queued"), fixture("chat-request-done"))
            val panel = newViewModel()
            panel.keepOnAgendaAssistant()
            panel.startNewConversation()
            panel.open()
            val ready = panel.until { it.picker != null }
            assertEquals(ModelProvider.ClaudeCode, ready.model.selection?.provider)
            assertFalse(ready.claudeCodeActive)

            panel.send("me lembra de ligar para a Ana amanhã")
            panel.until { it.pending == null && it.messages.size == 2 }
            panel.send("às 9h")
            panel.until { it.pending == null && it.messages.size == 4 }

            assertEquals(2, backend.requestsTo("POST", requestsPath).size)
            assertEquals(0, backend.requestsTo("POST", modelPath).size)
            assertEquals(0, backend.requestsTo("GET", commandsPath).size)
        }

    @Test
    fun `the slash bar gets the Claude Code commands with the subscription chosen, and none in the Hermes mode`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"))
            val chat = newViewModel()

            chat.open()
            val shown = chat.until { it.claudeCommandsShown.isNotEmpty() }
            assertTrue(shown.claudeCodeActive)
            assertEquals(
                listOf("compact", "context", "cost", "engineering:code-review", "Review", "tarefa", "hermes"),
                shown.claudeCommandsShown.map { it.name },
            )

            chat.send("/hermes")
            val hermes = chat.until { it.agentMode == ChatAgent.Hermes }
            assertFalse(hermes.claudeCodeActive)
            assertEquals(emptyList<Any>(), hermes.claudeCommandsShown)

            chat.send("/app")
            val back = chat.until { it.agentMode == null && it.claudeCommandsShown.isNotEmpty() }
            assertEquals(7, back.claudeCommandsShown.size)
            // A lista lida há pouco vale: voltar a ela não lê de novo.
            assertEquals(1, backend.requestsTo("GET", commandsPath).size)
        }

    @Test
    fun `another provider offers no Claude Code command and never asks for them`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"))
            val chat = newViewModel(storeWith(null))

            chat.open()
            val ready = chat.until { it.picker != null }

            assertFalse(ready.claudeCodeActive)
            assertEquals(emptyList<Any>(), ready.claudeCommandsShown)
            assertEquals(0, backend.requestsTo("GET", commandsPath).size)
        }

    @Test
    fun `with the provider off here the commands answer 404 and the list stays empty`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, status(404))
            val chat = newViewModel()

            chat.open()
            awaitRequests("GET", commandsPath, 1)
            val state = chat.until { it.claudeCodeActive }

            assertEquals(emptyList<Any>(), state.claudeCommands)
        }

    @Test
    fun `the commands are kept for five minutes and read again after that`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"))
            val chat = newViewModel()

            chat.open()
            chat.until { it.claudeCommandsShown.isNotEmpty() }
            chat.close()
            now = now.plus(Duration.ofMinutes(4))
            chat.open()
            assertEquals(1, backend.requestsTo("GET", commandsPath).size)

            chat.close()
            now = now.plus(Duration.ofMinutes(1))
            chat.open()
            awaitRequests("GET", commandsPath, 2)
        }

    @Test
    fun `a plus while the options load hands the Claude Code turn to the strip and keeps the new conversation empty`() =
        runTest {
            val release = CountDownLatch(1)
            backend.route("GET", optionsPath) {
                release.await(5, TimeUnit.SECONDS)
                fixture("chat-model-options-claude")
            }
            backend.route("POST", modelPath, fixture("chat-claude-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-claude-accepted"))
            val chat = newViewModel()

            chat.send("/context")
            awaitRequests("GET", optionsPath, 1)
            chat.startNewConversation()
            release.countDown()

            val strip = chat.until { it.others.any { other -> other.id == first } }
            assertEquals(emptyList<Any>(), strip.messages)
            assertNull(strip.taskId)
            assertEquals("/context", bodyOf(backend.requestsTo("POST", modelPath).single()).string("text"))
        }

    @Test
    fun `a message is never sent as another account that signs in while the options load`() =
        runTest {
            val release = CountDownLatch(1)
            backend.route("GET", optionsPath) {
                release.await(5, TimeUnit.SECONDS)
                fixture("chat-model-options-claude")
            }
            backend.route("POST", modelPath, fixture("chat-claude-accepted", 202))
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            val chat = newViewModel()

            chat.send("/context")
            awaitRequests("GET", optionsPath, 1)
            graph.storage.session = StoredSession("access-b", "refresh-b", "user-2", "bia@example.com", "Bia")
            graph.sessionRepository.restore()
            chat.until { it.messages.isEmpty() }
            release.countDown()
            withContext(Dispatchers.Default) { delay(300) }

            // O texto de uma conta não sai com o token da outra.
            assertEquals(0, backend.requestsTo("POST", modelPath).size)
            assertEquals(0, backend.requestsTo("POST", requestsPath).size)
        }

    @Test
    fun `the commands read by one account are not shown to another, which reads its own`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"), status(404))
            val chat = newViewModel()
            chat.open()
            chat.until { it.claudeCommandsShown.isNotEmpty() }

            graph.storage.session = StoredSession("access-b", "refresh-b", "user-2", "bia@example.com", "Bia")
            graph.sessionRepository.restore()
            val other = chat.until { it.ready && it.claudeCommands.isEmpty() }
            assertEquals(emptyList<Any>(), other.claudeCommandsShown)
            chat.close()
            chat.open()
            awaitRequests("GET", commandsPath, 2)
            withContext(Dispatchers.Default) { delay(100) }
            assertEquals(emptyList<Any>(), chat.state.value.claudeCommandsShown)
        }

    @Test
    fun `a read queued for one account never runs or stays cached after the session changes back to another`() =
        runTest {
            val release = CountDownLatch(1)
            var calls = 0
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath) {
                calls += 1
                if (calls == 1) release.await(5, TimeUnit.SECONDS)
                fixture("chat-claude-commands")
            }
            val ana = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            val bia = StoredSession("access-b", "refresh-b", "user-2", "bia@example.com", "Bia")
            val chat = newViewModel()
            chat.open()
            awaitRequests("GET", commandsPath, 1)

            // A lê; B entra e pede a lista (espera a vez); A volta antes de a leitura de B sair.
            graph.storage.session = bia
            graph.sessionRepository.restore()
            chat.until { it.claudeCommands.isEmpty() }
            chat.syncDraft("/")
            graph.storage.session = ana
            graph.sessionRepository.restore()
            release.countDown()
            withContext(Dispatchers.Default) { delay(300) }
            assertEquals(1, backend.requestsTo("GET", commandsPath).size)

            // B volta: nada guardado em nome dela; a leitura sai com o token dela.
            graph.storage.session = bia
            graph.sessionRepository.restore()
            chat.syncDraft("")
            chat.syncDraft("/")
            awaitRequests("GET", commandsPath, 2)
            assertEquals("Bearer access-b", backend.requestsTo("GET", commandsPath)[1].getHeader("Authorization"))
            chat.until { it.claudeCommandsShown.isNotEmpty() }
        }

    @Test
    fun `opening the slash bar reads the commands again once the cache is old, and retries after a failure`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, status(500), fixture("chat-claude-commands"))
            val chat = newViewModel()
            chat.open()
            awaitRequests("GET", commandsPath, 1)
            chat.until { it.picker != null }
            assertEquals(emptyList<Any>(), chat.state.value.claudeCommandsShown)

            chat.syncDraft("/")
            chat.until { it.claudeCommandsShown.isNotEmpty() }
            assertEquals(2, backend.requestsTo("GET", commandsPath).size)

            // Ainda dentro do cache: abrir a barra de novo não lê.
            chat.syncDraft("")
            chat.syncDraft("/co")
            withContext(Dispatchers.Default) { delay(100) }
            assertEquals(2, backend.requestsTo("GET", commandsPath).size)

            now = now.plus(Duration.ofMinutes(5))
            chat.syncDraft("")
            chat.syncDraft("/")
            awaitRequests("GET", commandsPath, 3)
        }

    @Test
    fun `an agenda conversation without a model keeps the Claude Code commands off after switching to the subscription`() =
        runTest {
            backend.route("GET", optionsPath, status(404), fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"))
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-request-queued"), fixture("chat-request-done"))
            val chat = newViewModel(storeWith(null))
            chat.open()
            awaitRequests("GET", optionsPath, 1)

            chat.send("o que tenho hoje?")
            chat.until { it.pending == null && it.messages.size == 2 }
            assertNull(bodyOf(backend.requestsTo("POST", requestsPath).single())["model"])
            chat.close()
            chat.open()
            chat.until { it.picker != null }
            chat.chooseModel("default", ModelProvider.ClaudeCode)
            val switched = chat.until { it.model.selection?.provider == ModelProvider.ClaudeCode }

            // A conversa já existe: o seletor não vale para ela, e a mensagem com "/" segue no assistente.
            assertFalse(switched.claudeCodeActive)
            assertEquals(0, backend.requestsTo("GET", commandsPath).size)
        }

    @Test
    fun `after leaving the model mode, the conversation's model picks the route and goes in the request`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("POST", modelPath, fixture("chat-model-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-model-done"))
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            val chat = newViewModel(storeWith(null))
            chat.open()
            chat.until { it.picker != null }

            chat.send("/claude o que tenho hoje?")
            chat.until { it.pending == null && it.messages.lastOrNull() is ChatMessage.Assistant }
            chat.send("/app")
            chat.until { it.agentMode == null && it.pending == null }
            chat.chooseModel("default", ModelProvider.ClaudeCode)
            chat.until { it.model.selection?.provider == ModelProvider.ClaudeCode }

            chat.send("e amanhã?")
            awaitRequests("POST", requestsPath, 1)

            // Uma só escolha: a do modelo da conversa (Anthropic), para a rota e para o pedido, não o Claude Code do seletor.
            assertEquals(1, backend.requestsTo("POST", modelPath).size)
            val body = bodyOf(backend.requestsTo("POST", requestsPath).single())
            assertEquals("e amanhã?", body.string("text"))
            assertEquals("anthropic", body.selection().string("provider"))
        }

    @Test
    fun `after a Hermes conversation, the model mode offers the Claude Code commands of the picker it will use`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("GET", commandsPath, fixture("chat-claude-commands"))
            backend.route("POST", "$requestsPath/hermes", fixture("chat-hermes-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-hermes-done"))
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }

            chat.send("/hermes Oi Hermes")
            val hermes = chat.until { it.agentMode == ChatAgent.Hermes && it.pending == null && it.taskId == first }
            assertFalse(hermes.claudeCodeActive)

            chat.send("/modelo")
            val model = chat.until { it.agentMode == ChatAgent.Model && it.pending == null }

            // A conversa é do Hermes: a próxima mensagem do modo modelo abre outra com o seletor, que é a assinatura.
            assertTrue(model.claudeCodeActive)
            chat.until { it.claudeCommandsShown.isNotEmpty() }
        }

    @Test
    fun `a message written before another conversation opens is sent in its own conversation, not in the opened one`() =
        runTest {
            val release = CountDownLatch(1)
            backend.route("GET", optionsPath) {
                release.await(5, TimeUnit.SECONDS)
                fixture("chat-model-options-claude")
            }
            backend.route("POST", modelPath, fixture("chat-claude-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-claude-accepted"))
            backend.route("GET", "$requestsPath/chat-hermes", fixture("request-chat-hermes"))
            val chat = newViewModel()

            chat.send("/context")
            awaitRequests("GET", optionsPath, 1)
            chat.openConversation("chat-hermes", hermes = true)
            chat.until { it.taskId == "chat-hermes" }
            release.countDown()
            awaitRequests("POST", modelPath, 1)

            // A mensagem foi escrita numa conversa nova: sai sem a sessão da conversa aberta durante a espera.
            val body = bodyOf(backend.requestsTo("POST", modelPath).single())
            assertEquals("/context", body.string("text"))
            assertNull((body["sessionId"] as? JsonPrimitive)?.contentOrNull)
            val shown = chat.until { it.others.any { other -> other.id == first } }
            assertEquals("chat-hermes", shown.taskId)
        }

    @Test
    fun `the read-only local chat never offers the Claude Code commands, even with the subscription chosen`() {
        val picked = ModelSelectorState(stored = StoredModelSelection(claudeDefault, mapOf(claudeDefault.provider to claudeDefault.model)))
        val local =
            ChatUiState(
                agentMode = ChatAgent.Local,
                taskId = "local-1",
                conversation = OpenedConversation("local-1", "Conversa local", null, local = true),
                conversationRoute = ConversationRoute(ChatAgent.Local),
                model = picked,
            )

        assertTrue(local.copy(conversation = null, conversationRoute = null, taskId = null, agentMode = null).claudeCodeActive)
        assertFalse(local.claudeCodeActive)
    }

    @Test
    fun `a Claude Code turn is followed past the usual limit, up to its own`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("POST", modelPath, fixture("chat-claude-accepted", 202))
            val running = Array(6) { fixture("chat-claude-accepted") }
            backend.route("GET", firstPath, *running, fixture("chat-claude-done"))
            val chat = newViewModel(polling = ChatPolling(intervalMs = 10, timeoutMs = 30, claudeCodeTimeoutMs = 100))

            chat.send("/compact")
            val done = chat.until { it.answered() || it.messages.lastOrNull() is ChatMessage.Error }

            assertTrue(done.messages.none { it is ChatMessage.Error })
            assertEquals("Contexto: 12% usado.", (done.messages.last() as ChatMessage.Assistant).text)
            assertEquals(7, backend.requestsTo("GET", firstPath).size)
        }

    @Test
    fun `a Claude Code turn that never ends is given up on at its own limit`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options-claude"))
            backend.route("POST", modelPath, fixture("chat-claude-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-claude-accepted"))
            val chat = newViewModel(polling = ChatPolling(intervalMs = 10, timeoutMs = 30, claudeCodeTimeoutMs = 60))

            chat.send("/compact")
            val error = chat.until { it.messages.lastOrNull() is ChatMessage.Error }.messages.last() as ChatMessage.Error

            assertEquals("A conexão caiu antes da resposta. Se o pedido gravava algo, confira a agenda antes de reenviar.", error.text)
            assertEquals(8, backend.requestsTo("GET", firstPath).size)
        }
}
