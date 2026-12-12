package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.DefaultAgentRequestRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.domain.request.RequestRoute
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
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
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * O resumo da conversa pela rede (S31a, spec 346): o `ChatTaskViewModel` real, com a rede real, lê só `GET /api/requests/{id}`
 * (o `RequestDto`), nunca `/api/tasks`: o id é o da conversa, que depois do corte (S22b) nenhuma tarefa responde. A conversa
 * antiga, com tarefa de mesmo id, abre do mesmo jeito.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatTaskViewModelTest {
    private val conversationId = "conv-9f3a"
    private val legacyId = "chat-1"
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatTaskViewModel>()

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

    private suspend fun newViewModel(id: String = conversationId): ChatTaskViewModel {
        graph.sessionRepository.restore()
        val api = graph.apis.create(RequestsApi::class.java)
        return ChatTaskViewModel(
            SavedStateHandle(mapOf("conversationId" to id)),
            DefaultAgentRequestRepository(api),
            DefaultChatRepository(api),
            AppClock { Instant.parse("2026-09-14T18:00:00.000Z") },
        ).also(created::add)
    }

    private suspend fun ChatTaskViewModel.content(): ChatTaskUiState.Content =
        state.first { it is ChatTaskUiState.Content } as ChatTaskUiState.Content

    private fun choicesPut(id: String = conversationId) =
        backend
            .requestsTo("PUT", "/api/requests/$id/skip-review")
            .map {
                Json
                    .parseToJsonElement(it.body.clone().readUtf8())
                    .jsonObject
                    .getValue("choice")
                    .jsonPrimitive.content
            }

    @Test
    fun `a conversation without a task opens from the request alone, with its turns and project`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", fixture("request-conversation"))

            val content = newViewModel().content()

            assertEquals(TaskKind.Chat, content.request.kind)
            assertEquals("Treinos da semana", content.request.title)
            assertEquals(2, content.request.turns.size)
            assertEquals(TaskSituation.Reviewed, content.request.situation)
            // Nenhuma tarefa é lida: depois do corte esse id é só de conversa.
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/tasks") == true })
            assertEquals(1, backend.requestsTo("GET", "/api/requests/$conversationId").size)
        }

    @Test
    fun `a legacy chat with a task of the same id opens the same way and never reads the task`() =
        runTest {
            backend.route("GET", "/api/tasks/$legacyId", fixture("task-detail-chat"))
            backend.route("GET", "/api/requests/$legacyId", fixture("request-chat-done"))

            val content = newViewModel(legacyId).content()

            assertEquals(2, content.request.turns.size)
            assertEquals(TaskSituation.Reviewed, content.request.situation)
            assertTrue(backend.requestsTo("GET", "/api/tasks/$legacyId").isEmpty())
        }

    @Test
    fun `the situation is written through skip-review, never through the task, and shows at once`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", fixture("request-conversation"))
            backend.route("PUT", "/api/requests/$conversationId/skip-review", fixture("chat-review-bookmarked"))

            val viewModel = newViewModel()
            assertEquals(TaskSituation.Reviewed, viewModel.content().request.situation)

            viewModel.chooseSituation(TaskSituation.Bookmarked)
            assertEquals(TaskSituation.Bookmarked, viewModel.content().request.situation)
            viewModel.state.first { it is ChatTaskUiState.Content && !it.savingSituation }

            assertEquals(listOf("bookmarked"), choicesPut())
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.contains("/situation") == true })
        }

    @Test
    fun `choosing the situation already shown writes nothing`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", fixture("request-conversation"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.chooseSituation(TaskSituation.Reviewed)

            assertTrue(choicesPut().isEmpty())
        }

    @Test
    fun `a failed write puts the situation back and warns`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", fixture("request-conversation"))
            backend.route("PUT", "/api/requests/$conversationId/skip-review", status(500))

            val viewModel = newViewModel()
            viewModel.content()
            viewModel.chooseSituation(TaskSituation.ToReview)
            val failed =
                viewModel.state.first {
                    it is ChatTaskUiState.Content && it.situationError != null && !it.savingSituation
                } as ChatTaskUiState.Content

            assertEquals(TaskSituation.Reviewed, failed.request.situation)
            assertEquals(SITUATION_FAILED_TEXT, failed.situationError)
            assertFalse(failed.savingSituation)
        }

    @Test
    fun `an unknown conversation says it was not found`() =
        runTest {
            val viewModel = newViewModel("gone")

            val missing = viewModel.state.first { it !is ChatTaskUiState.Loading }

            assertEquals(ChatTaskUiState.Missing(CONVERSATION_NOT_FOUND_TEXT), missing)
        }

    @Test
    fun `a request that is not a conversation is not shown as one`() =
        runTest {
            backend.route("GET", "/api/requests/task-agent", fixture("request-running"))

            val missing = newViewModel("task-agent").state.first { it !is ChatTaskUiState.Loading }

            assertEquals(ChatTaskUiState.Missing(CONVERSATION_NOT_FOUND_TEXT), missing)
        }

    @Test
    fun `another failure offers to try again`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", status(500), fixture("request-conversation"))
            val viewModel = newViewModel()

            assertEquals(ChatTaskUiState.Failed(CONVERSATION_LOAD_FAILED_TEXT), viewModel.state.first { it !is ChatTaskUiState.Loading })
            viewModel.retry()

            assertEquals(
                2,
                viewModel
                    .content()
                    .request.turns.size,
            )
        }

    @Test
    fun `a local conversation is read like any other and keeps its route`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", fixture("request-conversation-local"))

            val content = newViewModel().content()

            assertEquals(RequestRoute.Local, content.request.route)
            assertTrue(content.local)
        }

    @Test
    fun `pulling rereads the request only and keeps the screen when it fails`() =
        runTest {
            backend.route("GET", "/api/requests/$conversationId", fixture("request-conversation"), status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.pull()
            val after =
                viewModel.state.first {
                    it is ChatTaskUiState.Content && !it.refreshing && it.pullNotice != null
                } as ChatTaskUiState.Content

            assertEquals(CONVERSATION_PULL_FAILED_TEXT, after.pullNotice)
            assertEquals(2, after.request.turns.size)
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/tasks") == true })
        }

    @Test
    fun `an open turn is reread every 3 seconds while the screen is visible, until it closes`() =
        runTest {
            val path = "/api/requests/$conversationId"
            backend.route("GET", path, fixture("request-conversation-running"), fixture("request-conversation"))
            val viewModel = newViewModel()
            assertTrue(
                viewModel
                    .content()
                    .request.turns
                    .last()
                    .finishedAt == null,
            )
            val before = backend.requestsTo("GET", path).size

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, backend.requestsTo("GET", path).size)

            viewModel.setVisible(true)
            advanceTimeBy(2_999)
            runCurrent()
            assertEquals(before, backend.requestsTo("GET", path).size)
            advanceTimeBy(1)
            runCurrent()
            val done =
                withContext(Dispatchers.Default) {
                    withTimeout(5_000) {
                        viewModel.state.first {
                            it is ChatTaskUiState.Content &&
                                it.request.turns
                                    .last()
                                    .finishedAt != null
                        }
                    }
                } as ChatTaskUiState.Content

            assertEquals(TaskSituation.Reviewed, done.request.situation)
            val closed = backend.requestsTo("GET", path).size
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("closed, no more polling", closed, backend.requestsTo("GET", path).size)
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/tasks") == true })
        }
}
