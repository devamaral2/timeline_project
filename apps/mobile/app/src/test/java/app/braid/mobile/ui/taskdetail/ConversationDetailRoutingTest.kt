package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.artifacts.ArtifactsApi
import app.braid.mobile.data.artifacts.DefaultArtifactRepository
import app.braid.mobile.data.requests.DefaultAgentRequestRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * Qual detalhe abre o id de `TaskDetailRoute` (S31a, spec 346): uma conversa que só existe no `agents.db` não é tarefa, e o
 * endereço dela (uma notificação, a "Sessão" de um pedido, a busca) abre o resumo da conversa pelo pedido, como o
 * `tarefas/[id]` do web; a conversa antiga, com tarefa de mesmo id, continua abrindo pelo resumo da conversa.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationDetailRoutingTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<TaskDetailViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private suspend fun newViewModel(id: String): TaskDetailViewModel =
        TaskDetailViewModel(
            SavedStateHandle(mapOf("taskId" to id)),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
            AppClock { Instant.parse("2026-09-14T14:00:00.000Z") },
            DefaultArtifactRepository(graph.apis.create(ArtifactsApi::class.java)),
            DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
            DefaultAgentRequestRepository(graph.apis.create(RequestsApi::class.java)),
        ).also(created::add)

    private suspend fun TaskDetailViewModel.settled(): TaskDetailUiState = state.first { it !is TaskDetailUiState.Loading }

    @Test
    fun `an id no task answers for, but a conversation does, opens the conversation summary`() =
        runTest {
            backend.route("GET", "/api/tasks/conv-9f3a", status(404))
            backend.route("GET", "/api/requests/conv-9f3a", fixture("request-conversation"))

            val shown = newViewModel("conv-9f3a").settled()

            assertEquals(TaskDetailUiState.Conversation, shown)
            assertEquals(DetailPage.Conversation, detailPageOf(shown))
        }

    @Test
    fun `a legacy chat task opens the conversation summary too`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))

            val shown = newViewModel("chat-1").settled()

            assertEquals(DetailPage.Conversation, detailPageOf(shown))
            // A tarefa achou o id: o pedido só é lido pelo resumo.
            assertTrue(backend.requestsTo("GET", "/api/requests/chat-1").isEmpty())
        }

    @Test
    fun `an agent task of another kind is not found, its screens are the run and the scheduled ones`() =
        runTest {
            backend.route("GET", "/api/tasks/task-agent", fixture("task-detail-agent"))

            assertEquals(TaskDetailUiState.Missing, newViewModel("task-agent").settled())
        }

    @Test
    fun `an id that is neither a task nor a conversation is not found`() =
        runTest {
            backend.route("GET", "/api/tasks/gone", status(404))
            backend.route("GET", "/api/requests/gone", status(404))

            assertEquals(TaskDetailUiState.Missing, newViewModel("gone").settled())
        }

    @Test
    fun `a request that is not a conversation does not open as one`() =
        runTest {
            backend.route("GET", "/api/tasks/task-agent", status(404))
            backend.route("GET", "/api/requests/task-agent", fixture("request-running"))

            assertEquals(TaskDetailUiState.Missing, newViewModel("task-agent").settled())
        }

    @Test
    fun `a failure reading the request is a failure, not a missing task`() =
        runTest {
            backend.route("GET", "/api/tasks/conv-9f3a", status(404))
            backend.route("GET", "/api/requests/conv-9f3a", status(500))

            assertEquals(TaskDetailUiState.Failed, newViewModel("conv-9f3a").settled())
        }

    @Test
    fun `a failure reading the task does not look for a conversation`() =
        runTest {
            backend.route("GET", "/api/tasks/conv-9f3a", status(500))

            assertEquals(TaskDetailUiState.Failed, newViewModel("conv-9f3a").settled())
            assertTrue(backend.requestsTo("GET", "/api/requests/conv-9f3a").isEmpty())
        }
}
