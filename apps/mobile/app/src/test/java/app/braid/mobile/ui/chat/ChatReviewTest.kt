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
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.InMemoryModelSelectionStore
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

/**
 * Revisada e Guardada, os dois ícones embaixo da última resposta do chat (spec 135, rodada 3): o ViewModel real, com a rede real,
 * contra o servidor de teste. Par do `agent-chat-panel-review.test.tsx` do web.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatReviewTest {
    private val chatId = "chat-1"
    private val chatPath = "/api/requests/$chatId"
    private val requestsPath = "/api/requests"
    private val now = Instant.parse("2026-09-14T14:00:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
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
        Dispatchers.resetMain()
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
            ).also { created += it }
        chat.state.first { it.ready }
        return chat
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState =
        withContext(Dispatchers.Default) { withTimeout(10_000) { state.first(predicate) } }

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun serve(vararg names: String) = backend.route("GET", chatPath, *names.map { fixture(it) }.toTypedArray())

    private fun choices() = backend.requestsTo("PUT", "$chatPath/skip-review").map { bodyOf(it).getValue("choice").jsonPrimitive.content }

    private suspend fun opened(vararg names: String): ChatViewModel {
        serve(*names)
        val chat = newViewModel()
        chat.openConversation(chatId)
        chat.until { it.conversation != null }
        return chat
    }

    @Test
    fun `an opened conversation reads its choice from the server, Revisada being the default`() =
        runTest {
            assertEquals(TaskSituation.Reviewed, opened("chat-open-steps").state.value.review)
            assertEquals(TaskSituation.Bookmarked, opened("chat-open-bookmarked").state.value.review)
            assertEquals(TaskSituation.ToReview, opened("chat-open-to-review").state.value.review)
        }

    @Test
    fun `the marks show under the last answer of a conversation with the turn closed`() =
        runTest {
            assertTrue(opened("chat-open-steps").state.value.reviewMarksShown)
            assertFalse(ChatUiState().reviewMarksShown)
        }

    @Test
    fun `the status line leaves an idle conversation and stays at the start and while a turn runs`() =
        runTest {
            assertTrue(ChatUiState().statusShown)
            assertFalse(opened("chat-open-steps").state.value.statusShown)
            assertTrue(opened("chat-open-running").until { it.pending != null }.statusShown)
        }

    @Test
    fun `the marks do not show while a turn runs`() =
        runTest {
            val chat = opened("chat-open-running")

            assertFalse(chat.until { it.pending != null }.reviewMarksShown)
        }

    @Test
    fun `Guardar turns Revisada off, saves the choice and the situation changes at once`() =
        runTest {
            backend.route("PUT", "$chatPath/skip-review", fixture("chat-review-bookmarked"))
            val chat = opened("chat-open-steps")

            chat.toggleReview(TaskSituation.Bookmarked)

            assertEquals(TaskSituation.Bookmarked, chat.state.value.review)
            chat.until { !it.savingReview }
            assertEquals(listOf("bookmarked"), choices())
            assertEquals(TaskSituation.Bookmarked, chat.state.value.review)
        }

    @Test
    fun `tapping the icon that is on turns both off, and Revisada turns on again from Guardada`() =
        runTest {
            backend.route(
                "PUT",
                "$chatPath/skip-review",
                fixture("chat-review-to-review"),
                fixture("chat-review-bookmarked"),
                fixture("chat-review-reviewed"),
            )
            val chat = opened("chat-open-steps")

            chat.toggleReview(TaskSituation.Reviewed)
            assertEquals(TaskSituation.ToReview, chat.state.value.review)
            chat.until { !it.savingReview }

            chat.toggleReview(TaskSituation.Bookmarked)
            assertEquals(TaskSituation.Bookmarked, chat.state.value.review)
            chat.until { !it.savingReview }

            chat.toggleReview(TaskSituation.Reviewed)
            assertEquals(TaskSituation.Reviewed, chat.state.value.review)
            chat.until { !it.savingReview }

            assertEquals(listOf("to_review", "bookmarked", "reviewed"), choices())
        }

    @Test
    fun `when the API fails the icons go back to what they were`() =
        runTest {
            backend.route("PUT", "$chatPath/skip-review", status(500))
            val chat = opened("chat-open-steps")

            chat.toggleReview(TaskSituation.Bookmarked)
            chat.until { !it.savingReview }

            assertEquals(1, choices().size)
            assertEquals(TaskSituation.Reviewed, chat.state.value.review)
        }

    @Test
    fun `a conversation that was born in the chat gets its choice when the first turn ends`() =
        runTest {
            backend.route("POST", requestsPath, fixture("chat-open-accepted", 202))
            serve("chat-open-to-review")
            val chat = newViewModel()
            assertNull(chat.state.value.review)

            assertTrue(chat.send("monte meus treinos da semana"))
            val done = chat.until { it.pending == null && it.review != null }

            assertEquals(TaskSituation.ToReview, done.review)
        }

    @Test
    fun `leaving the screen clears the choice`() =
        runTest {
            val chat = opened("chat-open-bookmarked")

            chat.startNewConversation()

            assertNull(chat.state.value.review)
        }
}
