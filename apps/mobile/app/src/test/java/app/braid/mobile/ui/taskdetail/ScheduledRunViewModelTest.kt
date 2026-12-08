package app.braid.mobile.ui.taskdetail

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.requests.DefaultAgentRequestRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.domain.task.TaskStatus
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** O detalhe de uma execução agendada pela rede: a resposta e os links, sem campo de resposta, e o cancelamento. */
@OptIn(ExperimentalCoroutinesApi::class)
class ScheduledRunViewModelTest {
    private val taskPath = "/api/tasks/run-new"
    private val requestPath = "/api/requests/run-new"
    private val cancelPath = "/api/requests/run-new/cancel"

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

    private fun serve(request: String) {
        backend.route("GET", taskPath, fixture("task-detail-scheduled-run"))
        backend.route("GET", requestPath, fixture(request))
        backend.route("GET", "/api/tasks/task-cron", fixture("task-detail-scheduled"))
    }

    private suspend fun newViewModel(): AgentTaskViewModel {
        graph.sessionRepository.restore()
        return AgentTaskViewModel(
            SavedStateHandle(mapOf("taskId" to "run-new")),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
            DefaultTaskRepository(graph.apis.create(TasksApi::class.java)),
            DefaultAgentRequestRepository(graph.apis.create(RequestsApi::class.java)),
            graph.sessionRepository,
            AppClock { Instant.parse("2026-09-14T15:00:00.000Z") },
            FakeSpeechRecognizer(),
            FakeMicrophone(),
        ).also(created::add)
    }

    private suspend fun AgentTaskViewModel.until(condition: (AgentTaskUiState.Content) -> Boolean): AgentTaskUiState.Content =
        state.first { it is AgentTaskUiState.Content && condition(it) } as AgentTaskUiState.Content

    @Test
    fun `a finished run shows the answer, the query rows, what it produced and the scheduled task it belongs to`() =
        runTest {
            serve("request-scheduled-run")

            val content = newViewModel().until { it.parent?.cards != null }

            assertTrue(content.isScheduledRun)
            assertEquals("Tentativa 2 de 4", content.attemptLabel)
            assertEquals("Chegaram **dois** e-mails que pedem resposta.", content.answerText)
            assertEquals(listOf(listOf("Reunião", "2026-09-14")), content.answerRows?.rows)
            assertEquals(listOf("art-1", "task-1"), content.request.entities.map { it.id })
            assertEquals(listOf("task-cron"), content.parent?.cards?.map { it.id })
            assertFalse(content.canCancel)
            assertFalse("a run is not a conversation", content.takesReply)
        }

    @Test
    fun `a run that did not end well has no answer`() =
        runTest {
            serve("request-scheduled-run-failed")

            val content = newViewModel().until { true }

            assertNull(content.answerText)
            assertNull(content.answerRows)
        }

    @Test
    fun `an open run can be cancelled, and the task is read again`() =
        runTest {
            serve("request-scheduled-run-running")
            backend.route("POST", cancelPath, fixture("request-scheduled-run-cancelled"))
            val viewModel = newViewModel()
            assertTrue(viewModel.until { true }.canCancel)

            viewModel.cancel()
            val content = viewModel.until { it.request.status == TaskStatus.Cancelled && !it.composer.cancelling }

            assertFalse(content.canCancel)
            assertEquals(1, backend.requestsTo("POST", cancelPath).size)
            withContext(Dispatchers.Default) {
                withTimeout(5_000) { while (backend.requestsTo("GET", taskPath).size < 2) delay(5) }
            }
        }

    @Test
    fun `a cancel that fails says it was the run that could not be cancelled`() =
        runTest {
            serve("request-scheduled-run-running")
            backend.route("POST", cancelPath, status(500))
            val viewModel = newViewModel()
            viewModel.until { true }

            viewModel.cancel()
            val content = viewModel.until { it.composer.error != null }

            assertEquals("Não foi possível cancelar a execução. Tente novamente.", content.composer.error)
            assertTrue(content.canCancel)
            assertFalse(content.composer.cancelling)
        }

    @Test
    fun `nothing is sent from a run`() =
        runTest {
            serve("request-scheduled-run")
            val viewModel = newViewModel()
            viewModel.until { true }

            viewModel.onDraftChange("Faça de novo")
            viewModel.send()

            assertTrue(backend.requestsTo("POST", "/api/requests").isEmpty())
            assertFalse(viewModel.until { true }.composer.sending)
        }
}
