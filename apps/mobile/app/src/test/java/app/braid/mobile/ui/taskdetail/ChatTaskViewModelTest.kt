package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.requests.DefaultAgentRequestRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.domain.request.PreviousRequest
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.FakeMicrophone
import app.braid.mobile.support.FakeSpeechRecognizer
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.concurrent.CountDownLatch

/** O detalhe da tarefa `chat` pela rede: a conversa que o pedido de mesmo id devolve, com os turnos, e nada além disso. */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatTaskViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<AgentTaskViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", userId = "user-7", email = "a@b.c", name = "Ana")
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private suspend fun newViewModel(): AgentTaskViewModel {
        graph.sessionRepository.restore()
        return AgentTaskViewModel(
            SavedStateHandle(mapOf("taskId" to "chat-1")),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
            DefaultTaskRepository(graph.apis.create(TasksApi::class.java)),
            DefaultAgentRequestRepository(graph.apis.create(RequestsApi::class.java)),
            graph.sessionRepository,
            AppClock { Instant.parse("2026-09-14T18:00:00.000Z") },
            FakeSpeechRecognizer(),
            FakeMicrophone(),
        ).also(created::add)
    }

    private suspend fun AgentTaskViewModel.content(): AgentTaskUiState.Content =
        state.first { it is AgentTaskUiState.Content } as AgentTaskUiState.Content

    @Test
    fun `a chat task opens as a conversation with its turns, without a previous request`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-done"))

            val content = newViewModel().content()

            assertTrue(content.isChat)
            assertEquals(TaskKind.Chat, content.task.card.kind)
            assertEquals(2, content.request.turns.size)
            assertEquals(PreviousRequest.None, content.previous)
            assertNull(content.parent)
            assertNull(content.subtasks)
        }

    @Test
    fun `the situation of a finished conversation is read from the request and changes like any agent task`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-done"))
            backend.route("PUT", "/api/tasks/chat-1/situation", fixture("task-situation-bookmarked"))

            val viewModel = newViewModel()
            assertEquals(TaskSituation.Reviewed, viewModel.content().request.situation)

            viewModel.chooseSituation(TaskSituation.Bookmarked)
            assertEquals(TaskSituation.Bookmarked, viewModel.content().request.situation)
            viewModel.state.first { it is AgentTaskUiState.Content && !it.savingSituation }
            assertEquals(1, backend.requestsTo("PUT", "/api/tasks/chat-1/situation").size)
        }

    @Test
    fun `a task of another kind is not a chat`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-agent"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-running"))

            assertFalse(newViewModel().content().isChat)
        }
}
