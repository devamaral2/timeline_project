package app.braid.mobile.ui.tasks

import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.TestViewModes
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.Instant

/**
 * A lista de Tarefas é só de pessoa (ticket #354, critério 1): a conversa do `agents.db` e a tarefa agendada vivem em Execuções
 * e nunca viram linha dela, qualquer que seja o modo de visualização guardado (que agora é dos artefatos). A API tem as
 * conversas (`GET /api/requests`), e a lista não as lê.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class TasksOnlyPersonViewModelTest {
    private val trackedPath = "/api/tasks/tracked"
    private val requestsPath = "/api/requests"

    @get:Rule
    val folder = TemporaryFolder()

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private lateinit var viewModes: TestViewModes
    private val created = mutableListOf<TasksViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        viewModes = TestViewModes(folder.root.resolve("settings.preferences_pb"))
        backend.route("GET", trackedPath, fixture("task-list-tracked-with-chats"))
        backend.route("GET", requestsPath, fixture("task-list-requests-conversations"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        viewModes.close()
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(): TasksViewModel =
        TasksViewModel(
            DefaultTaskRepository(graph.apis.create(TasksApi::class.java)),
            AppClock { Instant.parse("2026-09-14T15:00:00.000Z") },
        ).also(created::add)

    private suspend fun TasksViewModel.settled(): TasksUiState = state.first { it.cards != null || it.failed }

    @Test
    fun `a conversation that exists as a request is no row of the list, and the list never reads the requests`() =
        runTest {
            val state = newViewModel().settled()

            val ids = state.cards.orEmpty().map { it.id }
            assertEquals(listOf("human-1"), ids)
            assertTrue(state.cards.orEmpty().none { it.kind == TaskKind.Chat })
            assertTrue(state.cards.orEmpty().all { it.actor == TaskActor.Human })
            assertTrue(backend.requestsTo("GET", requestsPath).isEmpty())
            val lastRead = backend.requestsTo("GET", trackedPath).last()
            assertEquals("human", lastRead.requestUrl!!.queryParameter("actor"))
        }

    @Test
    fun `every executor stored for the artifacts leaves the list the same - person tasks only`() =
        runTest {
            for (mode in ViewMode.entries) {
                viewModes.repository.select(mode)
                val state = newViewModel().settled()

                assertEquals("$mode", listOf("human-1"), state.cards.orEmpty().map { it.id })
                assertFalse("$mode", state.failed)
            }
            assertTrue(backend.requestsTo("GET", requestsPath).isEmpty())
        }

    @Test
    fun `the list does not need the requests - a failing requests list changes nothing`() =
        runTest {
            backend.route("GET", requestsPath, status(500))

            val state = newViewModel().settled()

            assertFalse(state.failed)
            assertEquals(listOf("human-1"), state.cards.orEmpty().map { it.id })
        }
}
