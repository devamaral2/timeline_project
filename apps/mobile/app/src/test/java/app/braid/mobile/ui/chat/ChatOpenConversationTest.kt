package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.chat.ChatAgent
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.replyFooter
import app.braid.mobile.domain.chat.routeTitle
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.request.RequestScheduledTask
import app.braid.mobile.domain.request.TurnResponder
import app.braid.mobile.domain.task.TaskSituation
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
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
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

/**
 * Abrir pelo detalhe uma conversa que já existe (a tarefa `chat`, spec 135 ticket 133): o ViewModel real, com a rede real,
 * contra o servidor de teste. Par do `use-agent-chat-open.test.ts` do web.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatOpenConversationTest {
    private val chatId = "chat-1"
    private val chatPath = "/api/requests/$chatId"
    private val requestsPath = "/api/requests"
    private val now = Instant.parse("2026-09-14T14:00:00.000Z")
    private val sonnet = ModelSelection(ModelProvider.Anthropic, "claude-sonnet-5-5", ModelEffort.Medium)

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        // O chat lê as opções de modelo ao abrir; sem o modo modelo neste ambiente, o campo é o simples.
        backend.route("GET", "$requestsPath/model/options", status(404))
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
                externalWrites = graph.externalWrites(),
            ).also { created += it }
        chat.state.first { it.ready }
        return chat
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState = state.first(predicate)

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun serve(vararg names: String) = backend.route("GET", chatPath, *names.map { fixture(it) }.toTypedArray())

    private fun ChatUiState.shape(): List<String> =
        messages.map {
            when (it) {
                is ChatMessage.User -> "user:${it.text}"
                is ChatMessage.Assistant -> "assistant:${it.text}"
                is ChatMessage.Process -> "process:${it.request?.message}"
                is ChatMessage.AgentSteps -> "steps"
                is ChatMessage.Error -> "error"
            }
        }

    @Test
    fun `the turns become, in order, the message of the person with its hour and the answer of each one`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertEquals(
                listOf(
                    "user:monte meus treinos da semana",
                    "process:Criei os três treinos.",
                    "user:passe o de quinta para sexta",
                    "process:Pronto: foi para sexta.",
                ),
                open.shape(),
            )
            assertNull(open.pending)
            assertNull(open.agentMode)
            assertEquals("Assistente", open.responderName)
            assertEquals(OpenedConversation(chatId, "Treinos da semana"), open.conversation)
            assertEquals(chatId, open.taskId)
            // Cada turno ganha o seu rastro, para a aba "Processo".
            assertEquals(listOf("t1", "t2"), open.turns.map { it.id })
            assertTrue(open.turns.all { it.trace != null && !it.running && it.route == RequestRoute.Steps })
        }

    @Test
    fun `the next message is a turn of the same task, sent with the conversation as the session`() =
        runTest {
            serve("chat-open-steps")
            backend.route("POST", requestsPath, fixture("chat-open-accepted", 202))
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.until { it.conversation != null }

            assertTrue(chat.send("e a segunda?"))
            chat.until { it.pending?.requestId == chatId }

            val body = bodyOf(backend.requestsTo("POST", requestsPath).single())
            assertEquals("e a segunda?", body.getValue("text").jsonPrimitive.content)
            assertEquals(chatId, body.getValue("sessionId").jsonPrimitive.content)
        }

    @Test
    fun `a conversation that has no task opens from the request alone, and the next message continues it by its id`() =
        runTest {
            val conversationId = "conv-9f3a"
            backend.route("GET", "$requestsPath/$conversationId", fixture("request-conversation"))
            backend.route("POST", requestsPath, fixture("chat-open-accepted", 202))
            val chat = newViewModel()

            chat.openConversation(conversationId)
            val open = chat.until { it.conversation != null }

            assertEquals(4, open.messages.size)
            assertEquals(conversationId, open.taskId)
            assertEquals(conversationId, open.conversation?.id)
            assertTrue(chat.send("e a segunda?"))
            chat.until { it.pending?.requestId != null }
            val body = bodyOf(backend.requestsTo("POST", requestsPath).single())
            assertEquals(conversationId, body.getValue("sessionId").jsonPrimitive.content)
            // Depois do corte nenhuma tarefa responde por esse id: o chat não precisa de uma para abrir nem para continuar.
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/tasks") == true })
        }

    @Test
    fun `a strip row of a conversation that has no task opens it by the route of its first turn`() =
        runTest {
            val conversationId = "conv-9f3a"
            backend.route("GET", "$requestsPath/$conversationId", fixture("request-conversation"))
            val chat = newViewModel()

            chat.openOther(conversationId)
            val open = chat.until { it.conversation != null }

            assertNull(open.agentMode)
            assertEquals(conversationId, open.conversation?.id)
            assertEquals(4, open.messages.size)
            // A rota vem do pedido: a linha da faixa não consulta a tarefa (que depois do corte nem existe).
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/tasks") == true })
        }

    @Test
    fun `a local conversation that has no task opens to be read, never written`() =
        runTest {
            val conversationId = "conv-9f3a"
            backend.route("GET", "$requestsPath/$conversationId", fixture("request-conversation-local"))
            val chat = newViewModel()

            chat.openConversation(conversationId)
            val open = chat.until { it.conversation != null }

            assertEquals(true, open.conversation?.local)
            assertNull(open.agentMode)
            assertEquals(conversationId, open.taskId)
        }

    @Test
    fun `a conversation of the old hermes route opens as the default assistant and the next message continues it`() =
        runTest {
            serve("chat-open-legacy-hermes")
            backend.route("POST", requestsPath, fixture("chat-open-accepted", 202))
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertNull(open.agentMode)
            assertEquals("Assistente", open.responderName)
            assertEquals(listOf(RequestRoute.Steps, RequestRoute.Steps), open.turns.map { it.route })
            assertEquals(
                listOf(
                    "user:monte meus treinos da semana",
                    "process:Criei os três treinos.",
                    "user:passe o de quinta para sexta",
                    "process:Pronto: foi para sexta.",
                ),
                open.shape(),
            )
            assertTrue(chat.send("obrigado"))
            chat.until { it.pending?.requestId != null }
            val body = bodyOf(backend.requestsTo("POST", requestsPath).single())
            assertEquals(chatId, body.getValue("sessionId").jsonPrimitive.content)
            assertEquals(0, backend.requestsTo("POST", "$requestsPath/hermes").size)
        }

    @Test
    fun `a conversation in model mode opens in it, titled with the model it fixed`() =
        runTest {
            serve("chat-open-model")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertEquals(ChatAgent.Model, open.agentMode)
            assertEquals(sonnet, open.conversation?.model)
            // Sem as opções do servidor, o nome é o id do modelo.
            assertEquals("claude-sonnet-5-5", open.responderName)
            assertEquals(TurnResponder(sonnet.provider, sonnet.model, sonnet.effort), (open.messages.last() as ChatMessage.Assistant).model)
        }

    @Test
    fun `a local chat opens read only, with the answers of the local Claude and its route as the title`() =
        runTest {
            serve("chat-open-local")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertEquals(
                listOf(
                    "user:monte meus treinos da semana",
                    "assistant:Criei os três treinos.",
                    "user:passe o de quinta para sexta",
                    "assistant:Pronto: foi para sexta.",
                ),
                open.shape(),
            )
            assertTrue(open.readOnly)
            // A rota é a de leitura: nunca um modo em que se escreve.
            assertNull(open.agentMode)
            assertEquals("Claude (local)", open.responderName)
            assertTrue(open.turns.all { it.route == RequestRoute.Local })
        }

    @Test
    fun `a local chat of another program is titled, followed and traced by its name`() =
        runTest {
            serve("chat-open-local-codex")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertEquals("Codex (local)", open.responderName)
            assertEquals("Lendo Codex (local)", open.pending?.label)
            val turn = open.turns.single()
            assertEquals("Codex (local)", routeTitle(turn.route, turn.trace))
        }

    @Test
    fun `a local turn that ends on screen says the project, the model and the program, as when it is reopened`() =
        runTest {
            serve("chat-open-local-codex", "chat-open-local-codex-done")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val done = chat.until { state -> state.messages.lastOrNull() is ChatMessage.Assistant }

            val answer = done.messages.last() as ChatMessage.Assistant
            val responder = requireNotNull(answer.model)
            assertEquals("diario", answer.project?.name)
            assertEquals("${responder.model} · codex (local)", replyFooter(emptyList(), responder, answer.local))
        }

    @Test
    fun `nothing is sent from a local chat, even when the field is forced`() =
        runTest {
            serve("chat-open-local")
            backend.route("POST", requestsPath, fixture("chat-open-accepted", 202))
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.until { it.conversation != null }

            assertFalse(chat.send("e a segunda?"))

            assertTrue(backend.requestsTo("POST", requestsPath).isEmpty())
            assertNull(chat.state.value.pending)
        }

    @Test
    fun `a running local chat offers no stop button`() =
        runTest {
            serve("chat-open-local-running")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val running = chat.until { it.pending != null }

            assertTrue(running.readOnly)
            assertFalse(running.canCancel)
        }

    @Test
    fun `the situation of a local chat still changes from the chat`() =
        runTest {
            serve("chat-open-local")
            backend.route("PUT", "$chatPath/skip-review", fixture("chat-review-bookmarked"))
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.until { it.reviewMarksShown }

            chat.toggleReview(TaskSituation.Bookmarked)

            // A escolha aparece antes da gravação: espera o PUT terminar antes de conferi-lo.
            assertEquals(TaskSituation.Bookmarked, chat.until { it.review == TaskSituation.Bookmarked && !it.savingReview }.review)
            val body = bodyOf(backend.requestsTo("PUT", "$chatPath/skip-review").single())
            assertEquals("bookmarked", body.getValue("choice").jsonPrimitive.content)
        }

    @Test
    fun `a conversation that is not local is not read only`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()

            chat.openConversation(chatId)

            assertFalse(chat.until { it.conversation != null }.readOnly)
        }

    @Test
    fun `an open turn is followed like a freshly sent one, until the end`() =
        runTest {
            serve("chat-open-running")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val running = chat.until { it.pending != null }

            assertEquals("t2", running.pending?.id)
            assertEquals(chatId, running.pending?.requestId)
            assertTrue(running.turns.last().running)
            assertFalse(running.turns.first().running)

            serve("chat-open-steps")
            val done = chat.until { it.pending == null && !it.turns.last().running }
            assertEquals("process:Pronto: foi para sexta.", done.shape().last())
        }

    @Test
    fun `a turn that failed leaves the error notice, with its message marked as not sent`() =
        runTest {
            serve("chat-open-failed")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertEquals(listOf("user:monte meus treinos da semana", "process:null", "error"), open.shape())
            assertTrue((open.messages[0] as ChatMessage.User).failed)
            assertNull(open.pending)
        }

    @Test
    fun `opening the conversation that is already on the screen does not load it again`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()
            chat.openConversation(chatId)
            val before = chat.until { it.conversation != null }

            chat.openConversation(chatId)

            assertEquals(before.messages, chat.state.value.messages)
            assertEquals(1, backend.requestsTo("GET", chatPath).size)
        }

    // Aberta pela thread (spec 364, ticket 367): o pedido de abrir leva a execução, que o chat traduz no turno dela, e o foco no campo.
    @Test
    fun `without a run or the focus the chat opens at the end, with nothing to scroll to or highlight`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()

            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }

            assertNull(open.openTarget)
        }

    @Test
    fun `with the run asked for the target is the turn of that run, and consuming it clears it`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()

            chat.openConversation(chatId, runId = "run-1")
            val open = chat.until { it.openTarget != null }

            assertEquals("t1", open.openTarget?.turnId)
            assertFalse(open.openTarget?.focus ?: true)
            chat.consumeOpenTarget()
            assertNull(chat.state.value.openTarget)
        }

    @Test
    fun `replying carries the focus to the message field along with the turn`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()

            chat.openConversation(chatId, runId = "run-2", focus = true)
            val open = chat.until { it.openTarget != null }

            assertEquals("t2", open.openTarget?.turnId)
            assertTrue(open.openTarget?.focus ?: false)
        }

    @Test
    fun `a run that is not among the loaded turns opens at the end without an error, and the focus still counts`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()

            chat.openConversation(chatId, runId = "run-fora", focus = true)
            val open = chat.until { it.openTarget != null }

            assertNull(open.openTarget?.turnId)
            assertTrue(open.openTarget?.focus ?: false)
            assertFalse(open.messages.any { it is ChatMessage.Error })
            assertEquals(chatId, open.conversation?.id)
        }

    @Test
    fun `the conversation already on the screen is not loaded again, but the turn and the focus asked for count`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.until { it.conversation != null }

            chat.openConversation(chatId, runId = "run-1", focus = true)

            val target = chat.state.value.openTarget
            assertEquals("t1", target?.turnId)
            assertTrue(target?.focus ?: false)
            assertEquals(1, backend.requestsTo("GET", chatPath).size)
        }

    @Test
    fun `the plus clears the open conversation and the link to its task`() =
        runTest {
            serve("chat-open-steps")
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.until { it.conversation != null }

            chat.startNewConversation()

            val fresh = chat.state.value
            assertTrue(fresh.messages.isEmpty())
            assertNull(fresh.conversation)
            assertNull(fresh.taskId)
            // A conversa nova não herda a sessão da aberta.
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            chat.send("outra")
            chat.until { it.pending?.requestId != null }
            assertFalse(bodyOf(backend.requestsTo("POST", requestsPath).single()).containsKey("sessionId"))
        }

    @Test
    fun `opening the chat afterwards does not bring requests from elsewhere into the open conversation, they go to the strip`() =
        runTest {
            serve("chat-open-steps")
            backend.route("GET", requestsPath, fixture("chat-request-list"))
            for (other in listOf("B9", "C2", "C3")) {
                backend.route("GET", "$requestsPath/R00000000000000000000000$other", fixture("chat-request-running"))
            }
            val chat = newViewModel()
            chat.openConversation(chatId)
            chat.open()
            chat.until { it.conversation != null }
            val state = chat.until { it.others.size == 3 }

            assertEquals(4, state.messages.size)
            assertNull(state.pending)
            assertEquals(chatId, state.conversation?.id)
            assertEquals(
                setOf("R00000000000000000000000B9", "R00000000000000000000000C2", "R00000000000000000000000C3"),
                state.others.map { it.id }.toSet(),
            )
        }

    @Test
    fun `a strip row opens a conversation of the old hermes route by its first turn, without reading any task`() =
        runTest {
            serve("chat-open-legacy-hermes")
            val chat = newViewModel()

            chat.openOther(chatId)
            val open = chat.until { it.conversation != null }

            assertNull(open.agentMode)
            assertEquals(chatId, open.conversation?.id)
            assertEquals(4, open.messages.size)
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/tasks") == true })
        }

    @Test
    fun `a conversation opened in the model mode sends the next message with the model of the conversation`() =
        runTest {
            serve("chat-open-model")
            // O padrão do servidor é outro (groq): a conversa abre com o modelo dela, não com o padrão.
            backend.route("GET", "$requestsPath/model/options", fixture("chat-model-options-extra-provider"))
            backend.route("POST", "$requestsPath/model", fixture("chat-model-accepted", 202))
            val chat = newViewModel()
            chat.open()
            chat.until { it.picker != null }
            chat.openConversation(chatId)
            val open = chat.until { it.conversation != null }
            assertEquals(sonnet, open.conversationModel)
            assertEquals(sonnet, open.picker?.selection)

            chat.send("obrigado")
            chat.until { it.pending?.requestId != null }

            val body = bodyOf(backend.requestsTo("POST", "$requestsPath/model").single())
            assertEquals(chatId, body.getValue("sessionId").jsonPrimitive.content)
            assertEquals(
                "claude-sonnet-5-5",
                body
                    .getValue("model")
                    .jsonObject
                    .getValue("model")
                    .jsonPrimitive.content,
            )
            assertEquals(
                "medium",
                body
                    .getValue("model")
                    .jsonObject
                    .getValue("effort")
                    .jsonPrimitive.content,
            )
        }

    @Test
    fun `a conversation the API does not have leaves the chat as it was, with a notice`() =
        runTest {
            backend.route("GET", "$requestsPath/missing", status(404))
            val chat = newViewModel()

            chat.openConversation("missing")
            val state = chat.until { it.messages.isNotEmpty() }

            assertNull(state.conversation)
            assertEquals(1, state.messages.size)
            assertTrue(state.messages.single() is ChatMessage.Error)
        }

    private val activationPath = "/api/requests/scheduled/routine-diaria/activation"

    private suspend fun open(name: String): ChatViewModel {
        serve(name)
        val chat = newViewModel()
        chat.openConversation(chatId)
        chat.until { it.conversation != null }
        return chat
    }

    @Test
    fun `an answer that created a scheduled task brings its card, and only that turn does`() =
        runTest {
            val opened = open("chat-open-scheduled-model").state.value

            val cards = opened.messages.filterIsInstance<ChatMessage.Assistant>().map { it.scheduledTasks }

            assertEquals(listOf(listOf(RequestScheduledTask("routine-diaria", "Resumo dos e-mails", true)), emptyList()), cards)
        }

    @Test
    fun `by steps each turn keeps its own card, and a turn with only a card still shows`() =
        runTest {
            val opened = open("chat-open-scheduled-steps").state.value

            val processes = opened.messages.filterIsInstance<ChatMessage.Process>()

            assertEquals(
                listOf(listOf("routine-diaria"), emptyList(), listOf("agendada-voos")),
                processes.map { message -> message.request?.scheduledTasks?.map { it.id } },
            )
            assertTrue(processes.all { processAnswerShows(it.request) })
        }

    @Test
    fun `activating from the card sends the activation once and marks the task activated`() =
        runTest {
            backend.route("POST", activationPath, status(204))
            val chat = open("chat-open-scheduled-model")

            chat.activateScheduledTask("routine-diaria")
            chat.activateScheduledTask("routine-diaria")
            val active = chat.until { it.activations["routine-diaria"]?.activated == true }

            assertFalse(active.activations.getValue("routine-diaria").activating)
            assertNull(active.activations.getValue("routine-diaria").failure)
            assertEquals(1, backend.requestsTo("POST", activationPath).size)
        }

    @Test
    fun `a refused activation from the card says why`() =
        runTest {
            backend.route("POST", activationPath, fixture("scheduled-limit-conflict", 409))
            val chat = open("chat-open-scheduled-model")

            chat.activateScheduledTask("routine-diaria")
            val refused = chat.until { it.activations["routine-diaria"]?.failure != null }

            val activation = refused.activations.getValue("routine-diaria")
            assertEquals("Você já tem 20 tarefas agendadas ativas, o máximo permitido.", activation.failure)
            assertFalse(activation.activated)
        }
}
