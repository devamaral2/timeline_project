package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.MODEL_OFF_TEXT
import app.braid.mobile.domain.chat.ModelSelectionStore
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.ModelSelectorStatus
import app.braid.mobile.domain.chat.chatFailureText
import app.braid.mobile.domain.chat.replyFooter
import app.braid.mobile.domain.chat.start
import app.braid.mobile.domain.request.FREE_PROVIDER
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.TurnResponder
import app.braid.mobile.domain.request.sensitiveDataSavedText
import app.braid.mobile.domain.request.sensitiveDataText
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.chooseEffort
import app.braid.mobile.support.chooseModel
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import app.cash.turbine.test
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean

/** O chat com o agente pela fronteira de rede: o ViewModel real, com Retrofit e OkHttp reais, contra o servidor de teste. */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatViewModelTest {
    private val first = "R00000000000000000000000A1"
    private val requestsPath = "/api/requests"
    private val firstPath = "$requestsPath/$first"
    private val now = Instant.parse("2026-09-14T14:00:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()
    private val modelStore = InMemoryModelSelectionStore()
    private val optionsPath = "$requestsPath/model/options"
    private val modelPath = "$requestsPath/model"

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private suspend fun newViewModel(polling: ChatPolling = ChatPolling()): ChatViewModel {
        graph.sessionRepository.restore()
        return chatOf(polling = polling).also { it.state.first { state -> state.ready } }
    }

    /** A escolha de modelo do último chat montado, por onde o seletor escolhe. */
    private lateinit var models: ModelSelector

    /** O chat com a ligação de produção; [selector] é a escolha de modelo do app, que outras telas também usam. */
    private fun chatOf(
        store: ModelSelectionStore = modelStore,
        polling: ChatPolling = ChatPolling(),
        repository: DefaultChatRepository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java)),
        selector: ModelSelector = ModelSelector(repository, store),
    ): ChatViewModel =
        ChatViewModel(
            repository,
            graph.sessionRepository,
            AppClock {
                now
            },
            polling,
            selector,
            DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            personAgents = graph.personAgents(),
            machines = graph.machines(),
            projects = graph.projects(),
            externalWrites = graph.externalWrites(),
        ).also {
            models = selector
            created +=
                it
        }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState = state.first(predicate)

    private fun ChatUiState.last(): ChatMessage = messages.last()

    private fun serveAccepted() = backend.route("POST", requestsPath, fixture("chat-accepted", 202))

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content

    private fun serveSteps() {
        serveAccepted()
        backend.route("GET", firstPath, fixture("chat-request-queued"), fixture("chat-request-running"), fixture("chat-request-done"))
    }

    @Test
    fun `the task button is off in a new conversation and on once the first message creates the task`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            assertNull(chat.state.value.taskId)

            chat.send("criar um treino")
            val accepted = chat.until { it.taskId != null }
            assertEquals(Fixtures.json("chat-accepted").jsonObject.string("requestId"), accepted.taskId)

            chat.startNewConversation()
            assertNull(chat.state.value.taskId)
        }

    @Test
    fun `sending posts the request with the screen and a stable id, then follows it to the end`() =
        runTest {
            serveSteps()
            val chat = newViewModel()

            assertTrue(chat.send("  Criar a reunião de sexta  "))
            val done =
                chat.until {
                    it.pending == null &&
                        it.messages.any { m -> m is ChatMessage.Process && m.request?.status == TaskStatus.Completed }
                }

            val body = bodyOf(backend.requestsTo("POST", requestsPath).single())
            assertEquals("user-1", body.string("userId"))
            assertEquals("Criar a reunião de sexta", body.string("text"))
            assertEquals("agenda", body.getValue("context").jsonObject.string("screen"))
            assertFalse(body.containsKey("sessionId"))
            assertTrue(body.string("clientMessageId").isNotEmpty())
            assertEquals(ChatMessage.User(body.string("clientMessageId"), "Criar a reunião de sexta"), done.messages.first())
            val box = done.messages[1] as ChatMessage.Process
            assertEquals("Criei a tarefa para sexta às 10h.", box.request?.message)
            assertEquals(
                listOf("Tarefa criada", "Nota alterada", "Tarefa apagada"),
                box.request!!.entities.map {
                    app.braid.mobile.domain.chat
                        .chatEntityText(it)
                },
            )
            assertEquals(2, done.messages.size)
            assertEquals(RequestRoute.Steps, done.turns.single().route)
            assertFalse(done.turns.single().running)
        }

    @Test
    fun `the process box shows the steps while the request runs and the polling is every second`() =
        runTest {
            assertEquals(1_000L, ChatPolling().intervalMs)
            assertEquals(180_000L, ChatPolling().timeoutMs)
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel()

            chat.send("Criar a reunião de sexta")
            val running = chat.until { (it.messages.getOrNull(1) as? ChatMessage.Process)?.request != null }

            val box = running.messages[1] as ChatMessage.Process
            assertEquals(listOf("Entendendo o pedido", "Criando a tarefa", "Escrevendo a resposta"), box.request!!.steps.map { it.label })
            assertEquals("Realizando processos", running.pending?.label)
            assertEquals(first, running.pending?.requestId)
            assertEquals(BotState.Thinking, running.bot)
            // Uma segunda mensagem espera o pedido terminar.
            assertFalse(chat.send("outra"))
        }

    @Test
    fun `the second message continues the session of the first request`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            chat.send("primeira")
            chat.until { it.pending == null && it.messages.size == 2 }

            chat.send("segunda")
            chat.until { it.pending == null && it.messages.size == 4 }

            val bodies = backend.requestsTo("POST", requestsPath).map(::bodyOf)
            assertEquals(first, bodies[1].string("sessionId"))
            assertNotEquals(bodies[0].string("clientMessageId"), bodies[1].string("clientMessageId"))
        }

    @Test
    fun `an agent that stops on a question shows it, frees the field and the next message answers in the same conversation`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-asks-user"))
            val chat = newViewModel(ChatPolling(intervalMs = 1_000, timeoutMs = 3_000))

            chat.send("baixe meu repositório")
            val box = chat.until { it.pending == null && it.messages.size == 2 }.messages[1] as ChatMessage.Process

            assertEquals("Qual dos seus repositórios você quer baixar?", processText(box.request!!))
            assertTrue(processAnswerShows(box.request))
            assertFalse(
                chat.state.value.messages
                    .any { it is ChatMessage.Error },
            )
            assertEquals(1, backend.requestsTo("GET", firstPath).size)

            chat.send("timeline_project")
            chat.until { it.pending == null && it.messages.size == 4 }
            assertEquals(first, bodyOf(backend.requestsTo("POST", requestsPath)[1]).string("sessionId"))
        }

    @Test
    fun `a query step shows its table and the final answer`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-query"))
            val chat = newViewModel()

            chat.send("O que tenho amanhã?")
            val box = chat.until { it.pending == null && it.messages.size == 2 }.messages[1] as ChatMessage.Process

            val table =
                box.request!!
                    .steps
                    .single()
                    .result!!
            assertEquals(listOf("Tarefa", "Início"), table.columns)
            assertEquals(listOf(listOf("Dentista", "09:00"), listOf("Almoço", "")), table.rows)
            assertTrue(table.truncated)
            assertEquals("Você tem duas tarefas amanhã.", box.request.message)
        }

    @Test
    fun `cancelling posts the cancel and ends the request as cancelled without failing the message`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            backend.route("POST", "$firstPath/cancel", fixture("chat-request-cancelled"))
            val chat = newViewModel()
            chat.send("Criar a reunião de sexta")
            chat.until { it.pending?.requestId == first }

            chat.cancel()
            val ended = chat.until { it.pending == null }

            assertEquals(1, backend.requestsTo("POST", "$firstPath/cancel").size)
            val error = ended.last() as ChatMessage.Error
            assertEquals("Pedido cancelado.", error.text)
            assertFalse((ended.messages.first() as ChatMessage.User).failed)
            assertFalse(ended.turns.single().running)
        }

    @Test
    fun `a failed request says why, keeps the text for retry and a retry opens a new request`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-failed"))
            val chat = newViewModel()
            chat.send("Criar a reunião de sexta")

            val failed = chat.until { it.last() is ChatMessage.Error }
            val error = failed.last() as ChatMessage.Error
            assertEquals("Os dados mudaram enquanto eu preparava a resposta. Nada foi gravado; tente de novo.", error.text)
            assertEquals("Criar a reunião de sexta", error.retryText)
            assertTrue((failed.messages.first() as ChatMessage.User).failed)
            assertFalse(error.reuseMessageId)
            assertEquals(BotState.Error, failed.bot)

            backend.route("GET", firstPath, fixture("chat-request-done"))
            chat.retry(error.id)
            chat.until { it.pending == null && it.last() is ChatMessage.Process }

            val bodies = backend.requestsTo("POST", requestsPath).map(::bodyOf)
            assertEquals(2, bodies.size)
            assertNotEquals(bodies[0].string("clientMessageId"), bodies[1].string("clientMessageId"))
            assertEquals("Criar a reunião de sexta", bodies[1].string("text"))
            // O pedido que falhou e o erro dele saíram da conversa.
            assertEquals(2, chat.state.value.messages.size)
        }

    @Test
    fun `a request the server rejects maps its status to the text the web shows`() =
        runTest {
            val cases =
                mapOf(
                    400 to "Não consegui ler essa mensagem. Tente escrever de outro jeito.",
                    403 to "Você não tem permissão para acessar esses dados.",
                    409 to "Os dados mudaram enquanto eu preparava a resposta. Nada foi gravado; tente de novo.",
                    503 to "A IA está indisponível agora. Tente de novo em instantes.",
                    500 to "Não consegui conectar ao assistente. Tente de novo.",
                )
            for ((code, text) in cases) {
                backend.route("POST", requestsPath, status(code))
                val chat = newViewModel()
                chat.send("oi $code")
                val error = chat.until { it.last() is ChatMessage.Error }.last() as ChatMessage.Error
                assertEquals("$code", text, error.text)
                assertEquals("$code", code == 500, error.reuseMessageId)
            }
        }

    @Test
    fun `a network failure retries with the same message id so the server returns the same request`() =
        runTest {
            backend.route("POST", requestsPath, status(500))
            val chat = newViewModel()
            chat.send("Criar a reunião de sexta")
            val error = chat.until { it.last() is ChatMessage.Error }.last() as ChatMessage.Error
            assertTrue(error.reuseMessageId)

            serveSteps()
            chat.retry(error.id)
            chat.until { it.pending == null && it.last() is ChatMessage.Process }

            val ids = backend.requestsTo("POST", requestsPath).map { bodyOf(it).string("clientMessageId") }
            assertEquals(2, ids.size)
            assertEquals(ids[0], ids[1])
        }

    @Test
    fun `an expired session while following ends the request as session expired`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, status(401))
            // O Auth fora do ar mantém a sessão: o 401 chega ao chat em vez de levar ao login.
            backend.route("POST", "/auth/token/refresh", status(503))
            val chat = newViewModel()
            chat.send("oi")

            val error = chat.until { it.last() is ChatMessage.Error }.last() as ChatMessage.Error

            assertEquals("Sua sessão acabou. Entre de novo para continuar.", error.text)
            assertTrue(error.reuseMessageId)
        }

    @Test
    fun `five failed polls in a row lose the connection, and the agenda is told to read again`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, status(500))
            val chat = newViewModel()
            chat.entitiesChanged.test {
                chat.send("oi")
                val error = chat.until { it.last() is ChatMessage.Error }.last() as ChatMessage.Error

                assertEquals("A conexão caiu antes da resposta. Se o pedido gravava algo, confira a agenda antes de reenviar.", error.text)
                assertEquals(5, backend.requestsTo("GET", firstPath).size)
                assertTrue(error.reuseMessageId)
                awaitItem()
                cancelAndIgnoreRemainingEvents()
            }
        }

    @Test
    fun `a request that never finishes is given up on after the limit`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel(ChatPolling(intervalMs = 1_000, timeoutMs = 3_000))
            chat.send("oi")

            val error = chat.until { it.last() is ChatMessage.Error }.last() as ChatMessage.Error

            assertEquals("A conexão caiu antes da resposta. Se o pedido gravava algo, confira a agenda antes de reenviar.", error.text)
            val polls = backend.requestsTo("GET", firstPath).size
            assertTrue("$polls polls", polls in 4..6)
        }

    @Test
    fun `the request is not read while the app is in the background, and reading resumes on return`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel()
            chat.send("oi")
            awaitReads(1)

            chat.setVisible(false)
            withContext(Dispatchers.Default) { delay(200) } // uma leitura em voo ainda chega
            val paused = backend.requestsTo("GET", firstPath).size
            testScheduler.advanceTimeBy(60_000)
            testScheduler.runCurrent()
            withContext(Dispatchers.Default) { delay(200) }
            assertEquals(paused, backend.requestsTo("GET", firstPath).size)

            chat.setVisible(true)
            awaitReads(paused + 1)
        }

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (backend.requestsTo("GET", firstPath).size < count) delay(5) }
        }

    @Test
    fun `a request that changed records tells the agenda, and a plain query does not`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            chat.entitiesChanged.test {
                chat.send("criar")
                chat.until { it.pending == null && it.messages.size == 2 }
                awaitItem()

                backend.route("POST", requestsPath, fixture("chat-accepted", 202))
                backend.route("GET", firstPath, fixture("chat-request-query"))
                chat.send("consultar")
                chat.until { it.pending == null && it.messages.size == 4 }
                expectNoEvents()
            }
        }

    @Test
    fun `the app command turns the model mode off without calling the server`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            val chat = newViewModel()

            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null }
            val before = backend.requests.size

            chat.send("/app")
            val off = chat.until { it.agentMode == null }
            assertEquals("De volta ao assistente da agenda.", (off.last() as ChatMessage.Assistant).text)
            assertEquals(before, backend.requests.size)
        }

    @Test
    fun `the old hermes command is an ordinary request now, with no mode and no route of its own`() =
        runTest {
            serveSteps()
            val chat = newViewModel()

            chat.send("/hermes oi tudo bem")
            val done = chat.until { it.pending == null && it.messages.size == 2 }

            assertNull(done.agentMode)
            assertEquals("/hermes oi tudo bem", bodyOf(backend.requestsTo("POST", requestsPath).single()).string("text"))
        }

    private fun serveModel() {
        backend.route("GET", optionsPath, fixture("chat-model-options"))
        backend.route("POST", modelPath, fixture("chat-model-accepted", 202))
        backend.route("GET", firstPath, fixture("chat-model-accepted"), fixture("chat-model-done"))
    }

    private val sonnet = ModelSelection(ModelProvider.Anthropic, "claude-sonnet-5-5", ModelEffort.Medium)

    private fun JsonObject.selection() = getValue("model").jsonObject

    @Test
    fun `in model mode the messages go to the model route, with the selection, the steps of the trace and the footer data`() =
        runTest {
            serveModel()
            val chat = newViewModel()

            chat.send("/modelo")
            val on = chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }
            assertEquals(
                "Agora você está falando com Sonnet 5.5 (Anthropic). Escreva /app para voltar ao assistente da agenda.",
                (on.last() as ChatMessage.Assistant).text,
            )
            assertEquals(sonnet, on.picker?.selection)
            assertEquals(0, backend.requestsTo("POST", modelPath).size)

            chat.send("O que tenho amanhã?")
            val running = chat.until { it.pending?.requestId == first }
            assertEquals("Falando com Sonnet 5.5", running.pending?.label)
            val done = chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant && m.id.endsWith("-answer") } }

            val body = bodyOf(backend.requestsTo("POST", modelPath).single())
            assertEquals("O que tenho amanhã?", body.string("text"))
            assertEquals("user-1", body.string("userId"))
            assertEquals(0, backend.requestsTo("POST", requestsPath).size)
            assertTrue(done.messages.none { it is ChatMessage.Process })
            val steps = done.messages.filterIsInstance<ChatMessage.AgentSteps>().single()
            assertEquals(listOf("Pensou", "Listou a agenda"), steps.steps.map { it.label })
            val answer = done.last() as ChatMessage.Assistant
            assertEquals("Amanhã você tem dentista às 9h.", answer.text)
            // O rodapé vem do pedido: o nome do modelo é o da lista do servidor.
            assertEquals(TurnResponder(sonnet.provider, sonnet.model, sonnet.effort), answer.model)
            assertEquals(
                "sonnet 5.5 · médio · anthropic",
                replyFooter(requireNotNull(done.model.options).companies, requireNotNull(answer.model)),
            )
            assertEquals(RequestRoute.Model, done.turns.single().route)
            assertEquals(ChatAgent.Model, done.agentMode)
        }

    @Test
    fun `a provider command preselects the provider with its remembered or default model`() =
        runTest {
            serveModel()
            val chat = newViewModel()

            chat.send("/openrouter")
            val on = chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }

            assertEquals(ModelSelection(ModelProvider.OpenRouter, "meta/llama-5", ModelEffort.Medium), on.picker?.selection)
            assertEquals(
                "Agora você está falando com Llama 5 (OpenRouter). Escreva /app para voltar ao assistente da agenda.",
                (on.last() as ChatMessage.Assistant).text,
            )
            assertEquals(
                ModelProvider.OpenRouter,
                chat.state.value.model.selection
                    ?.provider,
            )

            // `/claude` volta ao provedor da Anthropic, com o modelo que ele tinha.
            chat.send("/claude")
            val back = chat.until { it.messages.size == 4 && it.pending == null }
            assertEquals(sonnet, back.picker?.selection)
            // Só uma leitura das opções por conversa.
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)
        }

    @Test
    fun `a provider command with text enters the mode and sends the text with that provider`() =
        runTest {
            serveModel()
            val chat = newViewModel()

            chat.send("/openrouter o que tenho amanhã?")
            chat.until { it.pending?.requestId == first }

            val body = bodyOf(backend.requestsTo("POST", modelPath).single())
            assertEquals("o que tenho amanhã?", body.string("text"))
            assertEquals("openrouter", body.selection().string("provider"))
            assertEquals("meta/llama-5", body.selection().string("model"))
        }

    @Test
    fun `a provider the environment does not have gets a notice and the mode stays as it was`() =
        runTest {
            serveModel()
            val chat = newViewModel()

            chat.send("/openai oi")
            val off = chat.until { it.pending == null && it.messages.size == 2 }
            assertEquals("A OpenAI não está ligada neste ambiente.", (off.last() as ChatMessage.Assistant).text)
            assertEquals(ChatMessage.User(off.messages.first().id, "/openai oi"), off.messages.first())
            assertNull(off.agentMode)
            assertEquals(0, backend.requestsTo("POST", modelPath).size)

            // Já no modo modelo, o aviso não tira dele.
            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 4 }
            chat.send("/openai")
            val still = chat.until { it.pending == null && it.messages.size == 6 }
            assertEquals("A OpenAI não está ligada neste ambiente.", (still.last() as ChatMessage.Assistant).text)
            assertEquals(ChatAgent.Model, still.agentMode)
            assertEquals(sonnet, still.picker?.selection)
        }

    @Test
    fun `without a provider key the options answer 404 and the notice shows with the mode off`() =
        runTest {
            backend.route("GET", optionsPath, status(404))
            val chat = newViewModel()

            chat.send("/modelo")
            val off = chat.until { it.pending == null && it.messages.size == 2 }

            assertNull(off.agentMode)
            assertNull(off.picker)
            assertEquals(MODEL_OFF_TEXT, (off.last() as ChatMessage.Assistant).text)
        }

    @Test
    fun `a 404 on the send shows the same notice and leaves the mode`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            backend.route("POST", modelPath, status(404))
            val chat = newViewModel()

            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }
            chat.send("oi")
            val off = chat.until { it.pending == null && it.messages.size == 4 }

            assertNull(off.agentMode)
            assertEquals(MODEL_OFF_TEXT, (off.last() as ChatMessage.Assistant).text)
        }

    @Test
    fun `every model message carries the current selection, changed in the picker`() =
        runTest {
            serveModel()
            val chat = newViewModel()
            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }

            models.chooseModel("google/gemini-4-neon", ModelProvider.OpenRouter)
            models.chooseEffort(ModelEffort.Max)
            val picked = ModelSelection(ModelProvider.OpenRouter, "google/gemini-4-neon", ModelEffort.Max)
            // O estado da tela espelha o seletor por um coletor, que pode estar rodando em outra thread: espera-se por ele.
            chat.until { it.picker?.selection == picked }

            chat.send("oi")
            chat.until { it.pending?.requestId == first }

            val body = bodyOf(backend.requestsTo("POST", modelPath).single())
            assertEquals("openrouter", body.selection().string("provider"))
            assertEquals("google/gemini-4-neon", body.selection().string("model"))
            assertEquals("max", body.selection().string("effort"))
        }

    @Test
    fun `the choice starts on the default of the person and every change is for the conversation, never saved`() =
        runTest {
            serveModel()
            val chat = newViewModel()
            chat.open()
            // Espera a leitura da abertura antes de escolher: a escolha é lida e conferida uma vez, sem corrida com ela.
            val onDefault = chat.until { it.picker != null }
            assertEquals(sonnet, onDefault.picker?.selection)
            awaitOptionsReads(1)

            // O padrão do provedor entra no que cada provedor lembra; trocar de provedor e voltar retoma o modelo de cada um.
            models.chooseModel("claude-opus-5-5")
            models.chooseModel("meta/llama-5", ModelProvider.OpenRouter)
            models.chooseModel("claude-opus-5-5", ModelProvider.Anthropic)
            val after =
                chat
                    .until {
                        it.model.selection?.model == "claude-opus-5-5" &&
                            it.model.stored
                                ?.models
                                ?.size == 2
                    }.model
            assertEquals("claude-opus-5-5", after.picker?.selection?.model)
            assertEquals(
                mapOf(ModelProvider.Anthropic to "claude-opus-5-5", ModelProvider.OpenRouter to "meta/llama-5"),
                after.stored?.models,
            )

            // A escolha feita pela pessoa sobrevive à releitura das opções que o comando de modelo faz.
            chat.send("/modelo")
            val inMode = chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }
            assertEquals("claude-opus-5-5", inMode.picker?.selection?.model)

            // Outra abertura do app não herda nada: abre no padrão (a escolha não foi guardada no aparelho).
            val other = chatOf(store = InMemoryModelSelectionStore())
            other.state.first { it.ready }
            other.open()
            assertEquals(sonnet, other.until { it.picker != null }.picker?.selection)
        }

    @Test
    fun `a new conversation keeps the picker on the default of the person, and reads the options again behind the field`() =
        runTest {
            serveModel()
            val chat = newViewModel()
            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }
            models.chooseEffort(ModelEffort.Low)
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)

            chat.startNewConversation()
            val cleared = chat.state.value
            assertNull(cleared.agentMode)
            assertTrue(cleared.messages.isEmpty())
            // De volta ao assistente da agenda, o campo segue com o seletor, mas no padrão da pessoa: o que se trocou na
            // conversa anterior não vai para a próxima.
            chat.until { it.picker?.selection == sonnet }
            awaitOptionsReads(2)

            // O comando de modelo usa as opções que o campo já tem.
            chat.send("/modelo")
            val again = chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }
            assertEquals(ModelEffort.Medium, again.picker?.selection?.effort)
            assertEquals(2, backend.requestsTo("GET", optionsPath).size)
        }

    private suspend fun awaitOptionsReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (backend.requestsTo("GET", optionsPath).size < count) delay(5) }
        }

    @Test
    fun `opening the chat reads the model options and the field shows the picker in the default mode`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            val chat = newViewModel()
            assertNull(chat.state.value.picker)
            assertEquals(0, backend.requestsTo("GET", optionsPath).size)

            chat.open()
            val shown = chat.until { it.picker != null }
            val picker = requireNotNull(shown.picker)

            assertNull(shown.agentMode)
            assertEquals(sonnet, picker.selection)
            assertEquals(listOf("Anthropic", "OpenRouter"), picker.options.companies.map { it.name })
            assertEquals("Bearer access", backend.requestsTo("GET", optionsPath).single().getHeader("Authorization"))
            // A escolha inicial é o padrão da pessoa, que vem do servidor: nada dela fica no aparelho.
            assertEquals(ModelSelectorStatus.Ready, shown.model.status)
        }

    @Test
    fun `a session that arrives with the chat already open reads the model options then`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            graph.storage.session = null
            val chat = chatOf()
            chat.open()
            assertEquals(0, backend.requests.size)

            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            graph.sessionRepository.restore()
            val shown = chat.until { it.picker != null }

            assertEquals(sonnet, shown.picker?.selection)
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)
        }

    @Test
    fun `a message in the default mode goes to the steps route with the current selection`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            serveSteps()
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }

            chat.send("primeira")
            chat.until { it.pending == null && it.messages.size == 2 }
            // A escolha padrão do servidor, na forma do contrato (`modelSelectionSchema`).
            val default = Fixtures.json("chat-model-options").jsonObject.getValue("default")
            assertEquals(default, bodyOf(backend.requestsTo("POST", requestsPath).single()).getValue("model"))

            // A troca no seletor vale dali em diante, na conversa que começou, sem mudar o padrão da pessoa.
            models.chooseModel("google/gemini-4-neon", ModelProvider.OpenRouter)
            models.chooseEffort(ModelEffort.Max)
            val picked = ModelSelection(ModelProvider.OpenRouter, "google/gemini-4-neon", ModelEffort.Max)
            // O estado da tela espelha o seletor por um coletor, que pode estar rodando em outra thread: espera-se por ele.
            chat.until { it.picker?.selection == picked }
            chat.send("segunda")
            chat.until { it.pending == null && it.messages.size == 4 }

            val second = bodyOf(backend.requestsTo("POST", requestsPath)[1])
            assertEquals("segunda", second.string("text"))
            assertEquals("openrouter", second.selection().string("provider"))
            assertEquals("google/gemini-4-neon", second.selection().string("model"))
            assertEquals("max", second.selection().string("effort"))
            // O modo não mudou: nada foi ao modo modelo.
            assertNull(chat.state.value.agentMode)
            assertEquals(0, backend.requestsTo("POST", modelPath).size)
        }

    @Test
    fun `with the model mode off the field has no picker and the message goes without a model`() =
        runTest {
            backend.route("GET", optionsPath, status(404))
            serveSteps()
            val chat = newViewModel()

            chat.open()
            awaitOptionsReads(1)
            chat.send("oi")
            val done = chat.until { it.pending == null && it.messages.size == 2 }

            assertNull(done.picker)
            assertNull(done.model.options)
            assertFalse(bodyOf(backend.requestsTo("POST", requestsPath).single()).containsKey("model"))
            // O modo desligado fica lembrado: o pedido não pergunta de novo ao servidor.
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)
        }

    @Test
    fun `a message sent before the options were read asks for them first and carries the selection`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            serveSteps()
            val chat = newViewModel()

            chat.send("oi")
            val done = chat.until { it.pending == null && it.messages.size == 2 }

            val default = Fixtures.json("chat-model-options").jsonObject.getValue("default")
            assertEquals(default, bodyOf(backend.requestsTo("POST", requestsPath).single()).getValue("model"))
            assertEquals(sonnet, done.picker?.selection)
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)
        }

    @Test
    fun `options that fail to load leave the plain field, and the next opening tries again`() =
        runTest {
            val serverUp = AtomicBoolean(false)
            backend.route("GET", optionsPath) { if (serverUp.get()) fixture("chat-model-options") else status(500) }
            serveSteps()
            val chat = newViewModel()

            chat.open()
            awaitOptionsReads(1)
            chat.send("oi")
            chat.until { it.pending == null && it.messages.size == 2 }
            assertNull(chat.state.value.picker)
            assertFalse(bodyOf(backend.requestsTo("POST", requestsPath).single()).containsKey("model"))

            serverUp.set(true)
            chat.close()
            chat.open()
            val shown = chat.until { it.picker != null }

            assertEquals(sonnet, shown.picker?.selection)
        }

    @Test
    fun `a choice made in another screen shows in the chat and goes in its next message`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            serveSteps()
            graph.sessionRepository.restore()
            val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
            val selector = ModelSelector(repository, modelStore)
            val chat = chatOf(repository = repository, selector = selector)
            chat.state.first { it.ready }
            chat.open()
            chat.until { it.picker != null }

            // A barra de edição de um detalhe troca a escolha pelo mesmo seletor do app.
            selector.chooseEffort(ModelEffort.High)

            chat.until { it.picker?.selection?.effort == ModelEffort.High }
            chat.send("oi")
            chat.until { it.pending?.requestId == first }
            assertEquals("high", bodyOf(backend.requestsTo("POST", requestsPath).single()).selection().string("effort"))
        }

    @Test
    fun `opening the chat puts the conversations still open on the server in the strip, and none enters the screen`() =
        runTest {
            backend.route("GET", requestsPath, fixture("chat-request-list"))
            backend.route("GET", "$requestsPath/R00000000000000000000000B9", fixture("chat-request-running"))
            backend.route("GET", "$requestsPath/R00000000000000000000000C3", fixture("chat-request-running"))
            backend.route("GET", "$requestsPath/R00000000000000000000000C2", fixture("chat-request-running"))
            val chat = newViewModel()

            chat.open()
            val strip = chat.until { it.others.size == 3 }

            // O que terminou e o pedido de voz não entram; a ordem é a de quem responde primeiro.
            assertEquals(
                setOf("R00000000000000000000000B9", "R00000000000000000000000C2", "R00000000000000000000000C3"),
                strip.others.map { it.id }.toSet(),
            )
            assertTrue(strip.messages.isEmpty())
            assertNull(strip.pending)
            assertTrue(strip.turns.isEmpty())
        }

    @Test
    fun `the conversation on the screen does not go to the strip on opening, and the one from elsewhere does not enter it`() =
        runTest {
            serveAccepted()
            // Rodando até o fim do teste: com `serveSteps` ele podia terminar antes de a lista chegar.
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel()
            chat.send("primeira")
            chat.until { it.pending?.requestId == first }
            backend.route("GET", requestsPath, fixture("chat-request-list-with-first"))
            backend.route("GET", "$requestsPath/R00000000000000000000000C3", fixture("chat-request-running"))

            chat.close()
            chat.open()
            val strip = chat.until { it.others.isNotEmpty() }

            assertEquals(listOf("R00000000000000000000000C3"), strip.others.map { it.id })
            assertEquals(listOf("primeira", null), strip.messages.map { (it as? ChatMessage.User)?.text })
            assertEquals(first, strip.pending?.requestId)
        }

    @Test
    fun `closing and opening again does not repeat the requests the conversation already shows`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            chat.open()
            chat.send("primeira")
            chat.until { it.pending == null && it.messages.size == 2 }
            chat.close()
            assertFalse(chat.state.value.open)
            assertEquals(2, chat.state.value.messages.size)

            backend.route("GET", requestsPath, MockResponse().setResponseCode(200).setBody("[]"))
            chat.open()
            delay(50)

            assertTrue(chat.state.value.open)
            assertEquals(2, chat.state.value.messages.size)
        }

    @Test
    fun `a new conversation clears the screen and the session`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            chat.send("primeira")
            chat.until { it.pending == null && it.messages.size == 2 }
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null }
            chat.startNewConversation()
            val empty = chat.state.value
            assertTrue(empty.messages.isEmpty())
            assertTrue(empty.turns.isEmpty())
            assertNull(empty.agentMode)
            // Sem turno rodando não há o que acompanhar por trás: a faixa "Em andamento" fica vazia.
            assertTrue(empty.others.isEmpty())

            chat.send("segunda")
            chat.until { it.pending == null && it.messages.size == 2 }
            assertFalse(bodyOf(backend.requestsTo("POST", requestsPath).last()).containsKey("sessionId"))
        }

    private val second = "R00000000000000000000000B2"
    private val secondPath = "$requestsPath/$second"

    private fun serveSecond() {
        backend.route(
            "POST",
            requestsPath,
            MockResponse().setResponseCode(202).setHeader("Content-Type", "application/json").setBody("""{"requestId":"$second"}"""),
        )
        backend.route("GET", secondPath, fixture("chat-request-running"))
    }

    @Test
    fun `the plus opens an empty conversation at once with a request running, and the first keeps running on the server`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel(ChatPolling(intervalMs = 20))
            chat.send("primeira")
            chat.until { it.pending?.requestId == first }

            chat.startNewConversation()

            val fresh = chat.state.value
            assertTrue(fresh.messages.isEmpty())
            assertTrue(fresh.turns.isEmpty())
            assertNull(fresh.pending)
            assertNull(fresh.agentMode)
            val strip = chat.until { it.others.isNotEmpty() }.others
            assertEquals(listOf(ChatOther(first, "Criar a reunião de sexta", TaskStatus.Running)), strip)
            // O turno segue no servidor: o "+" não cancela nada.
            assertTrue(backend.requestsTo("POST", "$firstPath/cancel").isEmpty())
        }

    @Test
    fun `the conversation left behind leaves the strip when its turn ends, and the agenda is told`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel(ChatPolling(intervalMs = 20))
            chat.entitiesChanged.test {
                chat.send("primeira")
                chat.until { it.pending?.requestId == first }
                chat.startNewConversation()
                chat.until { it.others.isNotEmpty() }
                expectNoEvents()

                backend.route("GET", firstPath, fixture("chat-request-done"))
                chat.until { it.others.isEmpty() }
                awaitItem()
                cancelAndIgnoreRemainingEvents()
            }
            // Acabou: o chat para de ler o pedido.
            val reads = backend.requestsTo("GET", firstPath).size
            withContext(Dispatchers.Default) { delay(150) }
            assertEquals(reads, backend.requestsTo("GET", firstPath).size)
        }

    @Test
    fun `two conversations run in parallel, the new one sending at once`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel(ChatPolling(intervalMs = 20))
            chat.send("primeira")
            chat.until { it.pending?.requestId == first }
            chat.startNewConversation()
            serveSecond()

            assertTrue(chat.send("segunda"))

            val parallel = chat.until { it.pending?.requestId == second && it.others.isNotEmpty() }
            assertEquals(listOf(first), parallel.others.map { it.id })
            assertEquals(2, backend.requestsTo("POST", requestsPath).size)
            // A conversa nova não herda a sessão da deixada.
            assertFalse(bodyOf(backend.requestsTo("POST", requestsPath).last()).containsKey("sessionId"))
            assertEquals(2, parallel.messages.size)

            backend.route("GET", firstPath, fixture("chat-request-done"))
            val alone = chat.until { it.others.isEmpty() }
            assertEquals(second, alone.pending?.requestId)
        }

    @Test
    fun `a plus before the API accepts the request hands that request to the strip and keeps the new conversation empty`() =
        runTest {
            backend.route(
                "POST",
                requestsPath,
                fixture("chat-accepted", 202).setBodyDelay(300, java.util.concurrent.TimeUnit.MILLISECONDS),
            )
            backend.route("GET", firstPath, fixture("chat-request-running"))
            val chat = newViewModel(ChatPolling(intervalMs = 20))
            chat.send("primeira")
            chat.startNewConversation()
            val left = chat.state.value
            assertTrue(left.messages.isEmpty())
            assertNull(left.pending)

            val strip = chat.until { it.others.isNotEmpty() }
            assertEquals(listOf(first), strip.others.map { it.id })
            // A conversa nova segue vazia e sem sessão: a resposta atrasada não a ocupa.
            assertTrue(strip.messages.isEmpty())
            assertNull(strip.pending)
            serveSecond()
            assertTrue(chat.send("segunda"))
            chat.until { it.pending?.requestId == second }
            assertFalse(bodyOf(backend.requestsTo("POST", requestsPath).last()).containsKey("sessionId"))
        }

    @Test
    fun `tapping a free window starts a new conversation with the window attached to the next request`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            chat.send("antiga")
            chat.until { it.pending == null && it.messages.size == 2 }

            chat.openWithFreeWindow(
                FreeWindow(
                    "2026-09-14",
                    Instant.parse("2026-09-14T13:30:00Z").toEpochMilli(),
                    Instant.parse("2026-09-14T16:00:00Z").toEpochMilli(),
                    150,
                    false,
                ),
            )
            val attached = chat.state.value
            assertTrue(attached.open)
            assertTrue(attached.messages.isEmpty())
            assertEquals("10:30", attached.freeWindow?.start)

            assertTrue(chat.submit("marcar um treino"))
            val sent = chat.until { it.pending == null && it.messages.size == 2 }

            assertNull(sent.freeWindow)
            val body = bodyOf(backend.requestsTo("POST", requestsPath).last())
            assertEquals("Sobre a janela livre de seg, 14 de set, das 10:30 às 13:00 (2 h 30 min): marcar um treino", body.string("text"))
            assertFalse(body.containsKey("sessionId"))
        }

    @Test
    fun `closing the chat drops an attached window that was not sent`() =
        runTest {
            val chat = newViewModel()
            chat.openWithFreeWindow(FreeWindow("2026-09-14", 0, 1, 15, false))
            chat.close()
            assertNull(chat.state.value.freeWindow)
        }

    @Test
    fun `the bot thinks while a request runs, shows the outcome for 2400 ms and goes back to rest`() =
        runTest {
            serveSteps()
            val chat = newViewModel()
            val seen = mutableListOf<Pair<BotState, Long>>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) {
                chat.state
                    .map { it.bot }
                    .distinctUntilChanged()
                    .collect { seen += it to testScheduler.currentTime }
            }

            chat.send("oi")
            chat.until { it.bot == BotState.Idle && it.pending == null && it.messages.size == 2 }

            assertEquals(listOf(BotState.Idle, BotState.Thinking, BotState.Done, BotState.Idle), seen.map { it.first })
            assertEquals(2_400L, seen[3].second - seen[2].second)
        }

    @Test
    fun `a failed request leaves the bot on the error for 2600 ms`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("chat-request-failed"))
            val chat = newViewModel()
            val seen = mutableListOf<Pair<BotState, Long>>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) {
                chat.state
                    .map { it.bot }
                    .distinctUntilChanged()
                    .collect { seen += it to testScheduler.currentTime }
            }

            chat.send("oi")
            chat.until { it.bot == BotState.Idle && it.pending == null && it.messages.size == 3 }

            assertEquals(listOf(BotState.Idle, BotState.Thinking, BotState.Error, BotState.Idle), seen.map { it.first })
            assertEquals(2_600L, seen[3].second - seen[2].second)
        }

    @Test
    fun `nothing is sent without a signed in user, and an empty message is ignored`() =
        runTest {
            graph.storage.session = null
            val chat = chatOf(store = InMemoryModelSelectionStore())
            graph.sessionRepository.restore()
            val state = chat.until { it.signedOut }

            assertFalse(state.ready)
            assertFalse(chat.send("oi"))
            // Sem usuário, abrir o chat também não lê as opções de modelo.
            chat.open()
            assertEquals(0, backend.requests.size)
        }

    // O seletor mostra o modelo da conversa e a troca vale dali em diante, sem mudar o padrão da pessoa (spec #434).

    @Test
    fun `changing the model in a conversation holds from then on, and a new conversation opens on the default`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            serveSteps()
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }
            chat.send("primeira")
            val started = chat.until { it.pending == null && it.messages.size == 2 }
            assertEquals(sonnet, started.conversationModel)

            models.chooseModel("google/gemini-4-neon", ModelProvider.OpenRouter)
            models.chooseEffort(ModelEffort.Max)
            chat.send("segunda")
            val second = chat.until { it.pending == null && it.messages.size == 4 }

            val body = bodyOf(backend.requestsTo("POST", requestsPath)[1])
            assertEquals("openrouter", body.selection().string("provider"))
            assertEquals("google/gemini-4-neon", body.selection().string("model"))
            assertEquals("max", body.selection().string("effort"))
            val picked = ModelSelection(ModelProvider.OpenRouter, "google/gemini-4-neon", ModelEffort.Max)
            assertEquals(picked, second.conversationModel)
            assertEquals(picked, second.picker?.selection)

            // A conversa nova abre no padrão da pessoa, que a troca não mudou.
            chat.startNewConversation()
            assertNull(chat.state.value.conversationModel)
            chat.until { it.picker?.selection == sonnet }
            chat.send("terceira")
            chat.until { it.pending == null && it.messages.size == 2 }
            val third = bodyOf(backend.requestsTo("POST", requestsPath)[2])
            assertFalse(third.containsKey("sessionId"))
            assertEquals("anthropic", third.selection().string("provider"))
            assertEquals("claude-sonnet-5-5", third.selection().string("model"))
            assertEquals("medium", third.selection().string("effort"))
        }

    @Test
    fun `in the model mode a change of the effort goes in the next turn of the conversation`() =
        runTest {
            serveModel()
            val chat = newViewModel()
            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }
            chat.send("oi")
            chat.until { it.pending?.requestId == first }
            assertEquals(sonnet, chat.state.value.conversationModel)
            chat.until { it.pending == null }

            models.chooseEffort(ModelEffort.Max)
            // O campo mostra a troca na hora; depois do envio vale o que o servidor devolve (a fixture sempre devolve Medium).
            chat.until { it.picker?.selection?.effort == ModelEffort.Max }
            chat.send("e amanhã?")
            chat.until { it.pending?.requestId == first }

            val second = bodyOf(backend.requestsTo("POST", modelPath)[1])
            assertEquals(first, second.string("sessionId"))
            assertEquals("max", second.selection().string("effort"))
        }

    @Test
    fun `a request refused for sensitive data says the kind, hands the text back and can be sent anyway`() =
        runTest {
            backend.route("POST", requestsPath, fixture("sensitive-data-refusal", 400))
            val chat = newViewModel()

            chat.send("minha senha é abacaxi123")
            val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = refused.last() as ChatMessage.Error
            assertEquals(sensitiveDataText("password"), error.text)
            assertEquals("minha senha é abacaxi123", error.retryText)
            assertEquals("minha senha é abacaxi123", refused.refusedText)

            chat.consumeRefusedText()
            assertNull(chat.state.value.refusedText)
            // A primeira vez sai sem o aceite.
            assertNull(bodyOf(backend.requestsTo("POST", requestsPath)[0])["allowSensitive"])

            serveAccepted()
            chat.retry(error.id)
            chat.until { it.pending?.requestId == first }
            val anyway = bodyOf(backend.requestsTo("POST", requestsPath)[1])
            assertEquals("minha senha é abacaxi123", anyway.string("text"))
            assertEquals("true", anyway.string("allowSensitive"))
            // O aviso não volta: a mensagem dela segue sozinha na conversa.
            assertTrue(
                chat.state.value.messages
                    .none { it is ChatMessage.Error },
            )
        }

    @Test
    fun `a request stopped by injection shows where the content came from and can be tried again`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("prompt-injection-refused-request"))
            val chat = newViewModel()

            chat.send("resuma a página")
            val stopped = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = stopped.last() as ChatMessage.Error
            assertEquals(Fixtures.json("prompt-injection-refused-request").jsonObject.string("message"), error.text)
            assertEquals("resuma a página", error.retryText)
        }

    @Test
    fun `the refusal of the worker shows the text of the server and hands the message back`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("sensitive-data-refused-request"))
            val chat = newViewModel()

            chat.send("o cartão é este")
            val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = refused.last() as ChatMessage.Error
            assertEquals(sensitiveDataSavedText("card"), error.text)
            assertEquals("o cartão é este", error.retryText)
            assertEquals("o cartão é este", refused.refusedText)
        }

    @Test
    fun `sent anyway, the refused text leaves the field unless the person changed it`() {
        val refused = ChatMessage.Error("e", "aviso", "a senha", "m", reuseMessageId = false, failureCode = ChatFailureCode.SensitiveData)
        val failed = refused.copy(failureCode = null)

        assertEquals("", fieldAfterRetry("a senha", "a senha", listOf(refused), "e"))
        assertEquals("a senha e mais", fieldAfterRetry("a senha e mais", "a senha", listOf(refused), "e"))
        assertEquals("a senha", fieldAfterRetry("a senha", null, listOf(refused), "e"))
        assertEquals("a senha", fieldAfterRetry("a senha", "a senha", listOf(refused), "outro"))
        assertEquals("a senha", fieldAfterRetry("a senha", "a senha", listOf(failed), "e"))
    }

    @Test
    fun `a run that failed for the key of the model shows the text of the server and the shortcut to the providers`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("model-key-missing-request"))
            val chat = newViewModel()

            chat.send("e amanhã?")
            val failed = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = failed.last() as ChatMessage.Error
            assertEquals(Fixtures.json("model-key-missing-request").jsonObject.string("message"), error.text)
            assertEquals(ChatFailureCode.ModelKeyMissing, error.failureCode)
            assertTrue(error.failureCode?.modelSettings == true)
        }

    @Test
    fun `a start refused for the key of the model, whatever the status, has its own failure code and text`() =
        runTest {
            for (
            (fixtureName, code) in
            listOf(
                "providers-refusal-model-key-missing" to ChatFailureCode.ModelKeyMissing,
                "providers-refusal-model-key-refused" to ChatFailureCode.ModelKeyRefused,
                "providers-refusal-model-retired" to ChatFailureCode.ModelRetired,
            )
            ) {
                backend.route("POST", requestsPath, fixture(fixtureName, 409))
                val chat = newViewModel()

                chat.send("oi")
                val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

                val error = refused.last() as ChatMessage.Error
                assertEquals(fixtureName, code, error.failureCode)
                assertTrue(fixtureName, error.failureCode?.modelSettings == true)
            }
        }

    @Test
    fun `without a provider turned on the chat says so and keeps no picker, until the options are read again`() =
        runTest {
            backend.route("GET", optionsPath, status(404))
            val chat = newViewModel()
            chat.open()

            val off = chat.until { it.model.status == ModelSelectorStatus.Off }
            assertNull(off.picker)
        }

    private val freeUsagePath = "/api/ai/free-usage"

    /** Espera as opções do modelo terem sido lidas [count] vezes (a releitura por trás não bloqueia o chat). */
    private suspend fun awaitOptionReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(10_000) {
                while (backend.requestsTo("GET", optionsPath).size < count) delay(5)
            }
        }

    @Test
    fun `the end of the free usage on the start shows the text of the server with the total, and the shortcut`() =
        runTest {
            backend.route("GET", optionsPath, fixture("free-options-with-key"))
            backend.route("POST", requestsPath, fixture("free-limit-refusal", 403))
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }

            chat.send("oi")
            val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = refused.last() as ChatMessage.Error
            assertEquals(Fixtures.json("free-limit-refusal").jsonObject.string("error"), error.text)
            assertEquals(ChatFailureCode.FreeLimitReached, error.failureCode)
            assertTrue(error.failureCode?.modelSettings == true)
            // O total acabou: o seletor deixa de oferecer o modelo grátis, então relê as opções por trás.
            awaitOptionReads(2)
        }

    @Test
    fun `too many requests under way refuse the start with the text of the server, not as a connection failure`() =
        runTest {
            backend.route("POST", requestsPath, fixture("open-run-limit-refusal", 429))
            val chat = newViewModel()

            chat.send("oi")
            val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = refused.last() as ChatMessage.Error
            assertEquals(Fixtures.json("open-run-limit-refusal").jsonObject.string("error"), error.text)
            assertEquals(ChatFailureCode.OpenRunLimit, error.failureCode)
            assertFalse(error.failureCode?.modelSettings == true)
        }

    @Test
    fun `the model of the app that only the administrator uses is refused with the text of the server and the shortcut`() =
        runTest {
            backend.route("POST", requestsPath, fixture("admin-only-model-refusal", 403))
            val chat = newViewModel()

            chat.send("oi")
            val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = refused.last() as ChatMessage.Error
            assertEquals(Fixtures.json("admin-only-model-refusal").jsonObject.string("error"), error.text)
            assertEquals(ChatFailureCode.AdminOnlyModel, error.failureCode)
            assertTrue(error.failureCode?.modelSettings == true)
        }

    @Test
    fun `a 403 that is not about the free usage keeps the text of the permission`() =
        runTest {
            backend.route("POST", requestsPath, status(403))
            val chat = newViewModel()

            chat.send("oi")
            val refused = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = refused.last() as ChatMessage.Error
            assertEquals(ChatFailureCode.Forbidden, error.failureCode)
            assertEquals(chatFailureText(ChatFailureCode.Forbidden), error.text)
            assertFalse(error.failureCode?.modelSettings == true)
        }

    @Test
    fun `a run that reached the step limit of the free usage shows the text of the server and the shortcut`() =
        runTest {
            serveAccepted()
            backend.route("GET", firstPath, fixture("free-step-limit-request"))
            val chat = newViewModel()

            chat.send("faça tudo")
            val failed = chat.until { it.messages.lastOrNull() is ChatMessage.Error }

            val error = failed.last() as ChatMessage.Error
            assertEquals(Fixtures.json("free-step-limit-request").jsonObject.string("message"), error.text)
            assertEquals(ChatFailureCode.FreeStepLimit, error.failureCode)
            assertTrue(error.failureCode?.modelSettings == true)
        }

    @Test
    fun `when a request ends the picker reads the balance again, because it spent or gave back one free request`() =
        runTest {
            backend.route("GET", optionsPath, fixture("free-options-with-key"))
            serveSteps()
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }
            assertEquals(1, backend.requestsTo("GET", optionsPath).size)

            chat.send("primeira")
            chat.until { it.pending == null && it.messages.size >= 2 }

            awaitOptionReads(2)
        }

    @Test
    fun `without free usage in the environment the end of a request does not read the options again`() =
        runTest {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            serveSteps()
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }

            chat.send("primeira")
            chat.until { it.pending == null && it.messages.size >= 2 }
            withContext(Dispatchers.Default) { delay(300) }

            assertEquals(1, backend.requestsTo("GET", optionsPath).size)
        }

    @Test
    fun `the free model is the default of whoever has no key, and the options carry what remains`() =
        runTest {
            backend.route("GET", optionsPath, fixture("free-options-only"))
            val chat = newViewModel()
            chat.open()

            val shown = chat.until { it.picker != null }

            assertEquals(FREE_PROVIDER, shown.picker?.selection?.provider)
            assertEquals(FreeUsage.Limited("~deepseek/deepseek-flash-latest", 3, 10, 7), shown.picker?.options?.free)
        }

    @Test
    fun `without a provider and with the free usage spent the chat says so`() =
        runTest {
            backend.route("GET", optionsPath, status(404))
            backend.route("GET", freeUsagePath, fixture("free-usage-spent"))
            val chat = newViewModel()
            chat.open()
            chat.until { it.model.status == ModelSelectorStatus.Off && it.model.free != null }

            chat.send("/modelo")
            val off = chat.until { it.pending == null && it.messages.size == 2 }

            assertEquals(
                "Você já usou os seus 10 pedidos grátis e nenhum provedor está ligado. " +
                    "Salve a chave de um provedor em Configurações para usar o modelo no chat.",
                (off.last() as ChatMessage.Assistant).text,
            )
        }

    @Test
    fun `without a provider and with free usage left the notice is the usual one`() =
        runTest {
            backend.route("GET", optionsPath, status(404))
            backend.route("GET", freeUsagePath, fixture("free-usage-some"))
            val chat = newViewModel()
            chat.open()
            chat.until { it.model.status == ModelSelectorStatus.Off }

            chat.send("/modelo")
            val off = chat.until { it.pending == null && it.messages.size == 2 }

            assertEquals(MODEL_OFF_TEXT, (off.last() as ChatMessage.Assistant).text)
        }

    @Test
    fun `an answer followed live that created a scheduled task brings its card`() =
        runTest {
            serveModel()
            backend.route("GET", firstPath, fixture("chat-model-accepted"), fixture("chat-model-done-scheduled"))
            val chat = newViewModel()
            chat.send("/modelo")
            chat.until { it.agentMode == ChatAgent.Model && it.pending == null && it.messages.size == 2 }

            chat.send("O que tenho amanhã?")
            val done = chat.until { it.pending == null && it.messages.any { m -> m is ChatMessage.Assistant && m.id.endsWith("-answer") } }

            val answer = done.last() as ChatMessage.Assistant
            assertEquals(listOf("Resumo dos e-mails"), answer.scheduledTasks.map { it.name })
            assertTrue(answer.scheduledTasks.single().awaitingActivation)
        }
}
