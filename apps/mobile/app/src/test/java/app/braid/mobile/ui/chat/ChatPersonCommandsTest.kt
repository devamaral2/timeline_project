package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.agenda.FreeWindow
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.CommandProjects
import app.braid.mobile.domain.chat.CommandReader
import app.braid.mobile.domain.chat.ModelSelector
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** Os comandos da pessoa na barra "/" (ADR 0106), pela fronteira de rede: quando são lidos, e o que a mensagem leva. */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatPersonCommandsTest {
    private val requestsPath = "/api/requests"
    private val firstPath = "$requestsPath/R00000000000000000000000A1"
    private val commandsPath = "$requestsPath/commands"
    private val projectsPath = "/api/projects"
    private val now = Instant.parse("2026-09-14T14:00:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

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

    private suspend fun newViewModel(): ChatViewModel {
        graph.sessionRepository.restore()
        val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
        return ChatViewModel(
            repository,
            graph.sessionRepository,
            AppClock { now },
            ChatPolling(),
            ModelSelector(repository, InMemoryModelSelectionStore()),
            DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            personAgents = graph.personAgents(),
            machines = graph.machines(),
            projects = graph.projects(),
            externalWrites = graph.externalWrites(),
        ).also { created += it }
            .also { it.state.first { state -> state.ready } }
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState = state.first(predicate)

    private suspend fun awaitRequests(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (backend.requestsTo("GET", path).size < count) delay(5) }
    }

    @Test
    fun `the slash bar reads the person's commands, and reads them again the next time it opens`() =
        runTest {
            backend.route("GET", commandsPath, fixture("chat-person-commands"), status(500))
            val chat = newViewModel()
            chat.open()
            assertEquals(0, backend.requestsTo("GET", commandsPath).size)

            chat.syncDraft("/")
            chat.syncDraft("/td")
            val read = chat.until { it.personCommandsShown.isNotEmpty() }
            assertEquals(CommandReader.Agents, read.commandReader)
            assertEquals(1, backend.requestsTo("GET", commandsPath).size)
            assertEquals(
                listOf("code"),
                read.personCommandsShown
                    .single { it.name == "tdd" }
                    .agents
                    .map { it.icon },
            )

            // Uma releitura que falha deixa a lista como estava.
            chat.syncDraft("")
            chat.syncDraft("/")
            awaitRequests(commandsPath, 2)
            assertEquals(6, chat.state.value.personCommandsShown.size)
        }

    @Test
    fun `with Claude Code on the conversation the person's commands are not read`() =
        runTest {
            backend.route("GET", "$requestsPath/model/options", fixture("chat-model-options-claude-default"))
            backend.route("GET", "$requestsPath/model/claude-code/commands", fixture("chat-claude-commands"))
            val chat = newViewModel()
            chat.open()
            chat.until { it.claudeCodeActive }
            chat.syncDraft("/")
            chat.until { it.claudeCommandsShown.isNotEmpty() }
            withContext(Dispatchers.Default) { delay(100) }
            assertEquals(CommandReader.Claude, chat.state.value.commandReader)
            assertEquals(0, backend.requestsTo("GET", commandsPath).size)
        }

    @Test
    fun `the projects are read when the project command asks for them, and a failure is told apart from none`() =
        runTest {
            backend.route("GET", projectsPath, status(500), fixture("projects-list"))
            val chat = newViewModel()
            chat.open()
            chat.syncDraft("/projects")
            withContext(Dispatchers.Default) { delay(50) }
            assertEquals(0, backend.requestsTo("GET", projectsPath).size)

            chat.syncDraft("/projects ")
            chat.until { it.commandProjects.status == CommandProjects.Status.Failed }

            chat.syncDraft("/projects")
            chat.syncDraft("/projects a")
            val read = chat.until { it.commandProjects.status == CommandProjects.Status.Ready }
            assertEquals(4, read.commandProjects.items.size)
        }

    @Test
    fun `a command sent with a free window attached stays at the start of the message`() =
        runTest {
            backend.route("GET", commandsPath, fixture("chat-person-commands"))
            backend.route("POST", requestsPath, fixture("chat-accepted", 202))
            backend.route("GET", firstPath, fixture("chat-request-done"))
            val chat = newViewModel()
            chat.openWithFreeWindow(
                FreeWindow(
                    "2026-09-14",
                    Instant.parse("2026-09-14T13:30:00Z").toEpochMilli(),
                    Instant.parse("2026-09-14T16:00:00Z").toEpochMilli(),
                    150,
                    false,
                ),
            )
            chat.syncDraft("/tdd")
            chat.until { it.personCommandsShown.isNotEmpty() }

            assertTrue(chat.submit("/tdd escreva um teste"))
            chat.until { it.pending == null && it.messages.size == 2 }
            val body =
                Json
                    .parseToJsonElement(
                        backend
                            .requestsTo("POST", requestsPath)
                            .single()
                            .body
                            .clone()
                            .readUtf8(),
                    ).jsonObject
            assertEquals(
                "/tdd Sobre a janela livre de seg, 14 de set, das 10:30 às 13:00 (2 h 30 min): escreva um teste",
                body.getValue("text").jsonPrimitive.content,
            )
        }
}
