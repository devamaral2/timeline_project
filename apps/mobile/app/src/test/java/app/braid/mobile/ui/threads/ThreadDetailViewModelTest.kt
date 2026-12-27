package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.externalwrite.DefaultExternalWriteRepository
import app.braid.mobile.data.externalwrite.ExternalWritesApi
import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.threads.DefaultThreadRepository
import app.braid.mobile.data.threads.ThreadsApi
import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.awaitingQuestion
import app.braid.mobile.domain.thread.conversationTarget
import app.braid.mobile.domain.thread.isAwaitingFirstFire
import app.braid.mobile.domain.time.AppClock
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.concurrent.TimeUnit

/** A thread aberta (`GET /api/threads/{id}`) e a decisão sobre ela (`PUT .../situation`): valer na hora e voltar se o servidor recusa. */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadDetailViewModelTest {
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")
    private val read = "/api/threads/thread-conversa"
    private val put = "/api/threads/thread-conversa/situation"
    private val routine = "/api/threads/routine-diaria"
    private val cancelPath = "/api/requests/scheduled/routine-diaria"

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ThreadDetailViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", "/api/projects", fixture("projects-list"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(id: String = "thread-conversa") =
        ThreadDetailViewModel(
            SavedStateHandle(mapOf("threadId" to id)),
            DefaultThreadRepository(graph.apis.create(ThreadsApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            DefaultProjectRepository(graph.apis.create(ProjectsApi::class.java)),
            AppClock { now },
            DefaultExternalWriteRepository(graph.apis.create(ExternalWritesApi::class.java)),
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
    fun `it says which runs have requests waiting for approval, and reads them again when the screen comes back`() =
        runTest {
            val writes = "/api/external-writes"
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"))
            backend.route("GET", writes, fixture("external-writes-waiting"), fixture("external-writes-empty"))
            val viewModel = newViewModel("routine-diaria")

            viewModel.state.first { it is ThreadDetailUiState.Content && it.approvals == mapOf("run-comum" to 1, "run-diaria-2" to 2) }

            viewModel.setVisible(false)
            viewModel.setVisible(true)

            viewModel.state.first { it is ThreadDetailUiState.Content && it.approvals.isEmpty() }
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
    fun `finishing the thread and taking it back to review are written as the decisions they are`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose(ThreadSituation.Finished)
            viewModel.state.first { it is ThreadDetailUiState.Content && !it.saving }

            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("finished")))), sentBodies())
        }

    @Test
    fun `choosing the situation the thread already has, or any on a routine, writes nothing`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail-reserved"))
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"))
            val viewModel = newViewModel()
            val reserved = viewModel.content()
            val scheduled = newViewModel("routine-diaria")
            scheduled.content()

            viewModel.choose(ThreadSituation.Reserved)
            scheduled.choose(ThreadSituation.Finished)
            scheduled.choose(ThreadSituation.Reserved)

            assertEquals(reserved.detail, (viewModel.state.value as ThreadDetailUiState.Content).detail)
            assertTrue(backend.requestsTo("PUT", put).isEmpty())
            assertTrue(backend.requestsTo("PUT", "$routine/situation").isEmpty())
        }

    @Test
    fun `a routine, and a task scheduled for once, can be cancelled, and an ordinary thread cannot`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"))
            backend.route("GET", "/api/threads/agendada-voos", fixture("thread-detail-schedule-once"))

            assertEquals(false, newViewModel().content().cancellable)
            assertEquals(true, newViewModel("routine-diaria").content().cancellable)
            assertEquals(true, newViewModel("agendada-voos").content().cancellable)
        }

    @Test
    fun `asking to cancel opens the confirmation, keeping the routine closes it and writes nothing`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"))
            val viewModel = newViewModel("routine-diaria")
            viewModel.content()

            viewModel.askCancel()
            assertEquals(true, (viewModel.state.value as ThreadDetailUiState.Content).confirmingCancel)

            viewModel.dismissCancel()
            assertEquals(false, (viewModel.state.value as ThreadDetailUiState.Content).confirmingCancel)
            assertTrue(backend.requestsTo("DELETE", cancelPath).isEmpty())
        }

    @Test
    fun `an ordinary thread has no confirmation to open and nothing to cancel`() =
        runTest {
            backend.route("GET", read, fixture("thread-detail"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.askCancel()
            viewModel.confirmCancel()

            assertEquals(false, (viewModel.state.value as ThreadDetailUiState.Content).confirmingCancel)
            assertTrue(backend.requests.none { it.method == "DELETE" })
        }

    @Test
    fun `confirming deletes the schedule by the id of the thread, and the thread goes to Finalizadas without schedule, with its runs`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"), fixture("thread-detail-schedule-cancelled"))
            backend.route("DELETE", cancelPath, MockResponse().setResponseCode(204))
            val viewModel = newViewModel("routine-diaria")
            viewModel.content()

            viewModel.askCancel()
            viewModel.confirmCancel()
            val done =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && !it.cancelling && it.detail.thread.situation == ThreadSituation.Finished
                } as ThreadDetailUiState.Content

            assertEquals(1, backend.requestsTo("DELETE", cancelPath).size)
            assertEquals(false, done.confirmingCancel)
            assertEquals(false, done.cancellable)
            assertNull(done.detail.schedule)
            assertEquals(2, done.detail.runs.size)
            assertNull(done.notice)
        }

    @Test
    fun `when the read after the cancel fails, the thread still shows as finished`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"), status(500))
            backend.route("DELETE", cancelPath, MockResponse().setResponseCode(204))
            val viewModel = newViewModel("routine-diaria")
            viewModel.content()

            viewModel.confirmCancel()
            val done =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && !it.cancelling && it.detail.thread.situation == ThreadSituation.Finished
                } as ThreadDetailUiState.Content

            assertEquals(false, done.cancellable)
            assertEquals(2, done.detail.runs.size)
        }

    @Test
    fun `a cancel the server refuses leaves the routine as it was, closes the confirmation and warns`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"))
            backend.route("DELETE", cancelPath, status(500))
            val viewModel = newViewModel("routine-diaria")
            val before = viewModel.content()

            viewModel.askCancel()
            viewModel.confirmCancel()
            val failed =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && !it.cancelling && it.notice != null
                } as ThreadDetailUiState.Content

            assertEquals(ROUTINE_CANCEL_FAILED_TEXT, failed.notice)
            assertEquals(false, failed.confirmingCancel)
            assertEquals(true, failed.cancellable)
            assertEquals(before.detail, failed.detail)
        }

    private suspend fun awaitReads(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) {
            while (backend.requestsTo("GET", path).size < count) delay(5)
        }
    }

    @Test
    fun `coming back from the routine editor reads the thread again, with the new title and the new project`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"), fixture("thread-detail-schedule-repeat-edited"))
            val viewModel = newViewModel("routine-diaria")
            val before = viewModel.content()
            assertEquals("diario", before.project?.name)

            // A primeira vez à vista não relê: a thread acabou de ser lida.
            viewModel.setVisible(true)
            assertEquals(1, backend.requestsTo("GET", routine).size)

            // A edição abre por cima (a tela é pausada) e, ao voltar, relê.
            viewModel.setVisible(false)
            viewModel.setVisible(true)
            val edited =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && it.detail.thread.title == "Leitura das notícias da manhã"
                } as ThreadDetailUiState.Content

            assertEquals("Açaí", edited.project?.name)
            assertEquals(2, backend.requestsTo("GET", routine).size)
        }

    @Test
    fun `pulling after the routine moved to another project shows and opens the new one`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-repeat"), fixture("thread-detail-schedule-repeat-edited"))
            val viewModel = newViewModel("routine-diaria")
            assertEquals("project-personal", viewModel.content().project?.id)

            viewModel.pull()
            val pulled =
                viewModel.state.first {
                    it is ThreadDetailUiState.Content && !it.refreshing && it.detail.thread.projectId == "project-acai"
                } as ThreadDetailUiState.Content

            assertEquals("project-acai", pulled.project?.id)
        }

    @Test
    fun `a pull still on its way when the cancel is accepted cannot bring the routine back`() =
        runTest {
            // A leitura do puxar (a segunda) demora e traz a rotina em pé; a do cancelamento (a terceira) traz a cancelada.
            backend.route(
                "GET",
                routine,
                fixture("thread-detail-schedule-repeat"),
                fixture("thread-detail-schedule-repeat").setHeadersDelay(500, TimeUnit.MILLISECONDS),
                fixture("thread-detail-schedule-cancelled"),
            )
            backend.route("DELETE", cancelPath, MockResponse().setResponseCode(204))
            val viewModel = newViewModel("routine-diaria")
            viewModel.content()

            viewModel.pull()
            awaitReads(routine, 2)
            viewModel.askCancel()
            viewModel.confirmCancel()
            viewModel.state.first { it is ThreadDetailUiState.Content && !it.cancelling }
            // Só depois da resposta atrasada do puxar.
            val settled = viewModel.state.first { it is ThreadDetailUiState.Content && !it.refreshing } as ThreadDetailUiState.Content

            assertEquals(ThreadSituation.Finished, settled.detail.thread.situation)
            assertEquals(false, settled.cancellable)
            assertNull(settled.detail.schedule)
        }

    @Test
    fun `a task scheduled for once whose run is running shows the run status, not only Agendada`() =
        runTest {
            backend.route("GET", "/api/threads/agendada-rodando", fixture("thread-detail-schedule-once-running"))

            val content = newViewModel("agendada-rodando").content()

            assertEquals(AgentRunStatus.Running, content.detail.thread.status)
            assertEquals(false, isAwaitingFirstFire(content.detail.thread))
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

    private val activationPath = "/api/requests/scheduled/routine-diaria/activation"

    private suspend fun ThreadDetailViewModel.until(condition: (ThreadDetailUiState.Content) -> Boolean) =
        state.first { it is ThreadDetailUiState.Content && condition(it) } as ThreadDetailUiState.Content

    @Test
    fun `a routine an agent created waits, and activating it reads the thread again with the next run`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-awaiting"), fixture("thread-detail-schedule-repeat"))
            backend.route("POST", activationPath, status(204))
            val viewModel = newViewModel("routine-diaria")
            val waiting = viewModel.content()
            assertTrue(waiting.awaitingActivation)
            assertTrue(waiting.detail.schedule?.awaitingActivation == true)
            assertNull(waiting.detail.schedule?.nextRunAt)

            viewModel.activate()
            val active = viewModel.until { !it.activating && it.detail.schedule?.nextRunAt != null }

            assertFalse(active.awaitingActivation)
            assertEquals(Instant.parse("2026-12-05T11:00:00Z"), active.detail.schedule?.nextRunAt)
            assertNull(active.activationError)
            assertEquals(1, backend.requestsTo("POST", activationPath).size)
        }

    @Test
    fun `an accepted activation stays even when the read after it fails`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-awaiting"), status(500))
            backend.route("POST", activationPath, status(204))
            val viewModel = newViewModel("routine-diaria")
            viewModel.content()

            viewModel.activate()
            val active = viewModel.until { !it.activating && !it.awaitingActivation }

            assertFalse(active.detail.schedule?.awaitingActivation == true)
            assertNull(active.activationError)
        }

    @Test
    fun `a refused activation warns and the thread keeps waiting`() =
        runTest {
            backend.route("GET", routine, fixture("thread-detail-schedule-awaiting"))
            backend.route("POST", activationPath, fixture("scheduled-limit-conflict", 409))
            val viewModel = newViewModel("routine-diaria")
            viewModel.content()

            viewModel.activate()
            val refused = viewModel.until { it.activationError != null }

            assertEquals("Você já tem 20 tarefas agendadas ativas, o máximo permitido.", refused.activationError)
            assertTrue(refused.awaitingActivation)
            assertFalse(refused.activating)
        }
}
