package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.threads.DefaultThreadRepository
import app.braid.mobile.data.threads.ThreadsApi
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.awaitingQuestion
import app.braid.mobile.domain.thread.conversationTarget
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** A thread aberta (`GET /api/threads/{id}`) e a decisão sobre ela (`PUT .../situation`): valer na hora e voltar se o servidor recusa. */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadDetailViewModelTest {
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")
    private val read = "/api/threads/thread-conversa"
    private val put = "/api/threads/thread-conversa/situation"

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ThreadDetailViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", "/api/projects", fixture("projects-list"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(id: String = "thread-conversa") =
        ThreadDetailViewModel(
            SavedStateHandle(mapOf("threadId" to id)),
            DefaultThreadRepository(graph.apis.create(ThreadsApi::class.java)),
            DefaultProjectRepository(graph.apis.create(ProjectsApi::class.java)),
            AppClock { now },
        ).also(created::add)

    private suspend fun ThreadDetailViewModel.content() = state.first { it is ThreadDetailUiState.Content } as ThreadDetailUiState.Content

    private fun sentBodies() = backend.requestsTo("PUT", put).map { Json.parseToJsonElement(it.body.readUtf8()) }

    @Test
    fun `it reads the thread with its runs and its project`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))

            val content = newViewModel().content()

            assertEquals(listOf("run-chat-1", "run-chat-2"), content.detail.runs.map { it.id })
            assertEquals(ThreadSituation.AwaitingReview, content.detail.thread.situation)
            assertEquals("diario", content.project?.name)
        }

    @Test
    fun `a thread that is not there, or is someone else's, is missing`() =
        runTest {
            backend.route("GET", read, status(403))

            newViewModel().state.first { it == ThreadDetailUiState.Missing }
        }

    @Test
    fun `a read that fails is a failure, and trying again reads`() =
        runTest {
            backend.route("GET", read, status(500), fixture("thread-detail"))
            val viewModel = newViewModel()
            viewModel.state.first { it == ThreadDetailUiState.Failed }

            viewModel.retry()

            viewModel.content()
        }

    @Test
    fun `reserving the thread sends the decision and shows the thread as the server ended it`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose(ThreadSituation.Reserved)
            val saved =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content &&
                        !it.saving &&
                        it.detail.thread.situation == ThreadSituation.Reserved
                }

            assertTrue(saved is ThreadDetailUiState.Content)
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("reserved")))), sentBodies())
        }

    @Test
    fun `clearing the thread sends a null and the thread goes back to ordinary`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            backend.route("PUT", put, fixture("thread-detail-cleared"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose(null)
            val saved = viewModel.state.first { it is ThreadDetailUiState.Content && !it.saving } as ThreadDetailUiState.Content

            assertNull(saved.detail.thread.situation)
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonNull))), sentBodies())
        }

    @Test
    fun `choosing the situation the thread already has writes nothing, and the routine in Rotinas is already without a mark`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail-reserved"))
            backend.route("GET", "/api/threads/routine-vazia", fixture("thread-detail-routine"))
            val viewModel = newViewModel()
            val reserved = viewModel.content()
            val routine = newViewModel("routine-vazia")
            routine.content()

            viewModel.choose(ThreadSituation.Reserved)
            routine.choose(null)

            assertEquals(ThreadSituation.Reserved, (viewModel.state.value as ThreadDetailUiState.Content).detail.thread.situation)
            assertEquals(reserved.detail, (viewModel.state.value as ThreadDetailUiState.Content).detail)
            assertTrue(backend.requestsTo("PUT", put).isEmpty())
            assertTrue(backend.requestsTo("PUT", "/api/threads/routine-vazia/situation").isEmpty())
        }

    @Test
    fun `copying the id says so in the screen, and a decision after it clears the line`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.idCopied()
            assertEquals("ID copiado: thread-conversa", (viewModel.state.value as ThreadDetailUiState.Content).info)

            viewModel.choose(ThreadSituation.Reserved)
            val saved = viewModel.state.first { it is ThreadDetailUiState.Content && !it.saving } as ThreadDetailUiState.Content
            assertNull(saved.info)
        }

    @Test
    fun `a thread waiting for the answer carries the question of the agent and the way to answer it`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail-awaiting"))

            val content = newViewModel().content()

            assertEquals("Treino de pernas ou de costas?", awaitingQuestion(content.detail))
            val thread = content.detail.thread
            val last = content.detail.runs.last()
            val replies = last.status == AgentRunStatus.AwaitingUser
            assertEquals(
                ConversationTarget.Chat("thread-conversa", last.id, focus = true),
                conversationTarget(thread.kind, thread.id, last.id, reply = replies),
            )
        }

    @Test
    fun `a decision the server refuses goes back to what it was, with a warning`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            backend.route("PUT", put, status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose(ThreadSituation.Finished)
            val failed =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && !it.saving && it.notice != null
                } as ThreadDetailUiState.Content

            assertEquals(ThreadSituation.AwaitingReview, failed.detail.thread.situation)
            assertEquals(SITUATION_FAILED_TEXT, failed.notice)
        }

    @Test
    fun `a refused decision on a routine leaves it in Rotinas`() =
        runTest {
            backend.route("GET", "/api/threads/routine-vazia", fixture("thread-detail-routine"))
            backend.route("PUT", "/api/threads/routine-vazia/situation") { status(500) }
            val viewModel = newViewModel("routine-vazia")
            val before = viewModel.content()
            assertEquals(ThreadSituation.Routines, before.detail.thread.situation)

            viewModel.choose(ThreadSituation.Finished)
            val failed =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && !it.saving && it.notice != null
                } as ThreadDetailUiState.Content

            assertEquals("the refused decision is undone", ThreadSituation.Routines, failed.detail.thread.situation)
        }
}
