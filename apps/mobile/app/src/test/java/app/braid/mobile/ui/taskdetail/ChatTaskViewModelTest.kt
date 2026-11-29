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

    private val skipReviewPath = "/api/requests/chat-1/skip-review"

    private fun skipReviewBodies() =
        backend.requestsTo("PUT", skipReviewPath).map { Json.parseToJsonElement(it.body.clone().readUtf8()).jsonObject }

    private suspend fun AgentTaskViewModel.settled(): AgentTaskUiState.Content =
        state.first { it is AgentTaskUiState.Content && !it.savingSkipReview } as AgentTaskUiState.Content

    @Test
    fun `skip review starts on and a conversation without the field counts as on`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-done"))
            assertTrue(newViewModel().content().request.skipReview)
        }

    @Test
    fun `turning skip review off sends the PUT and puts a finished conversation in review at once`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-done"))
            val release = CountDownLatch(1)
            backend.route("PUT", skipReviewPath) {
                release.await()
                fixture("chat-skip-review-off")
            }
            val viewModel = newViewModel()
            assertEquals(TaskSituation.Reviewed, viewModel.content().request.situation)

            viewModel.toggleSkipReview()

            val optimistic = viewModel.content()
            assertFalse(optimistic.request.skipReview)
            assertEquals(TaskSituation.ToReview, optimistic.request.situation)
            assertTrue(optimistic.savingSkipReview)
            release.countDown()
            val settled = viewModel.settled()
            assertFalse(settled.request.skipReview)
            assertEquals(TaskSituation.ToReview, settled.request.situation)
            assertNull(settled.skipReviewError)
            assertEquals(listOf(false), skipReviewBodies().map { it.getValue("skipReview").jsonPrimitive.boolean })
        }

    @Test
    fun `turning skip review off while a turn runs changes only the option`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-running"))
            backend.route("PUT", skipReviewPath, fixture("chat-skip-review-off-running"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.toggleSkipReview()

            val settled = viewModel.settled()
            assertFalse(settled.request.skipReview)
            assertNull(settled.request.situation)
            assertEquals(1, backend.requestsTo("PUT", skipReviewPath).size)
        }

    @Test
    fun `turning skip review back on only turns the option on and leaves the situation`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-skip-off"))
            backend.route("PUT", skipReviewPath, fixture("chat-skip-review-on"))
            val viewModel = newViewModel()
            assertFalse(viewModel.content().request.skipReview)

            viewModel.toggleSkipReview()

            val settled = viewModel.settled()
            assertTrue(settled.request.skipReview)
            assertEquals(TaskSituation.ToReview, settled.request.situation)
            assertEquals(listOf(true), skipReviewBodies().map { it.getValue("skipReview").jsonPrimitive.boolean })
        }

    @Test
    fun `when the API fails the option and the situation go back and the screen says so`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-done"))
            val release = CountDownLatch(1)
            backend.route("PUT", skipReviewPath) {
                release.await()
                status(500)
            }
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.toggleSkipReview()
            assertFalse(viewModel.content().request.skipReview)
            release.countDown()
            val failed = viewModel.state.first { it is AgentTaskUiState.Content && it.skipReviewError != null } as AgentTaskUiState.Content

            assertEquals(SKIP_REVIEW_FAILED_TEXT, failed.skipReviewError)
            assertEquals("Não foi possível mudar a opção. Tente novamente.", SKIP_REVIEW_FAILED_TEXT)
            assertTrue(failed.request.skipReview)
            assertEquals(TaskSituation.Reviewed, failed.request.situation)
        }

    @Test
    fun `a second tap while the first is saving does nothing`() =
        runTest {
            backend.route("GET", "/api/tasks/chat-1", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/chat-1", fixture("request-chat-done"))
            val release = CountDownLatch(1)
            backend.route("PUT", skipReviewPath) {
                release.await()
                fixture("chat-skip-review-off")
            }
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.toggleSkipReview()
            viewModel.toggleSkipReview()
            release.countDown()
            viewModel.settled()

            assertEquals(1, backend.requestsTo("PUT", skipReviewPath).size)
            assertFalse(viewModel.content().request.skipReview)
        }
}
