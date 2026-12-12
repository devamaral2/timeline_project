package app.braid.mobile.ui.tasks

import app.braid.mobile.data.requests.DefaultAgentRequestRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskDrawerKey
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskSituation
import app.braid.mobile.domain.task.TaskStatus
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.Instant

/**
 * As conversas na lista de Tarefas (S31c, spec 346): depois do corte as conversas do `agents.db` já não são tarefa, e a lista as
 * lê de `GET /api/requests`, ao lado das tarefas de `GET /api/tasks/tracked`.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class TasksConversationsViewModelTest {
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
            DefaultAgentRequestRepository(graph.apis.create(RequestsApi::class.java)),
            viewModes.repository,
            AppClock { Instant.parse("2026-09-14T15:00:00.000Z") },
        ).also(created::add)

    private suspend fun TasksViewModel.settled(): TasksUiState = state.first { it.cards != null }

    private fun TasksUiState.card(id: String): TaskCard = cards.orEmpty().first { it.id == id }

    private fun TasksUiState.drawerOfRow(id: String): TaskDrawerKey? =
        drawers.firstOrNull { drawer -> drawer.cards.any { it.id == id } }?.key

    @Test
    fun `a conversation that exists only as a request appears in its drawer by the situation, with no task behind it`() =
        runTest {
            val state = newViewModel().settled()

            val review = state.card("conv-review")
            assertEquals(TaskKind.Chat, review.kind)
            assertEquals(TaskActor.Agent, review.actor)
            assertEquals("Conversa só no agents.db", review.name)
            assertEquals(TaskDrawerKey.Now, state.drawerOfRow("conv-review"))
            assertEquals(TaskDrawerKey.Ended, state.drawerOfRow("conv-local"))
            assertEquals(TaskDrawerKey.Later, state.drawerOfRow("conv-both"))
            // Nenhuma tarefa por trás: só a lista foi lida.
            assertTrue(
                backend.requests.none {
                    it.requestUrl!!.encodedPath.startsWith("/api/tasks/") &&
                        it.requestUrl!!.encodedPath != trackedPath
                },
            )
        }

    @Test
    fun `a local conversation is flagged local, so its row reads Claude (local)`() =
        runTest {
            val state = newViewModel().settled()

            assertTrue(state.card("conv-local").local)
            assertFalse(state.card("conv-review").local)
        }

    @Test
    fun `a conversation with a turn running is in progress, so it is not a row but the drawer of the shell shows it`() =
        runTest {
            val state = newViewModel().settled()

            assertEquals(TaskStatus.Running, state.card("conv-running").status)
            assertNull(state.drawerOfRow("conv-running"))
            assertTrue(state.onlyAgentWork)
        }

    @Test
    fun `a legacy chat card and its request are one row, the request's, and a chat card the list does not confirm is dropped`() =
        runTest {
            val state = newViewModel().settled()

            assertEquals(1, state.cards.orEmpty().count { it.id == "conv-both" })
            assertEquals("Conversa nas duas fontes", state.card("conv-both").name)
            assertEquals(TaskSituation.Bookmarked, state.card("conv-both").situation)
            // O cartão que nenhum pedido da lista confirma (fora dos 50 mais novos) sai: a lista não tem tarefa de agente (S29a).
            assertNull(state.cards.orEmpty().firstOrNull { it.id == "chat-card-only" })
        }

    @Test
    fun `a request that is not a conversation stays out of the list of tasks`() =
        runTest {
            val state = newViewModel().settled()

            assertTrue(state.cards.orEmpty().none { it.id == "req-plain" })
        }

    @Test
    fun `the requests list asks for the API ceiling`() =
        runTest {
            newViewModel().settled()

            assertEquals(
                "50",
                backend
                    .requestsTo("GET", requestsPath)
                    .first()
                    .requestUrl!!
                    .queryParameter("limit"),
            )
        }

    @Test
    fun `a read of the requests list that fails leaves the tasks and no error`() =
        runTest {
            backend.route("GET", requestsPath, status(500))
            val state = newViewModel().settled()

            assertFalse(state.failed)
            assertEquals(listOf("human-1"), state.cards.orEmpty().map { it.id })
        }

    @Test
    fun `the person's own tasks do not read conversations, and the agents mode reads no tracked list`() =
        runTest {
            viewModes.repository.select(ViewMode.Human)
            val state = newViewModel().state.first { it.cards != null && it.viewMode == ViewMode.Human }

            assertTrue(state.cards.orEmpty().none { it.id == "conv-review" || it.id == "conv-local" })
            assertTrue(backend.requestsTo("GET", requestsPath).isEmpty())
            assertEquals(
                "human",
                backend
                    .requestsTo("GET", trackedPath)
                    .last()
                    .requestUrl!!
                    .queryParameter("actor"),
            )
        }

    @Test
    fun `the agents mode lists only conversations, from the requests list, and never asks for the tracked list`() =
        runTest {
            viewModes.repository.select(ViewMode.Agent)
            val state = newViewModel().state.first { it.cards != null && it.viewMode == ViewMode.Agent }

            assertTrue(state.cards.orEmpty().all { it.kind == TaskKind.Chat && it.actor == TaskActor.Agent })
            assertTrue(state.cards.orEmpty().any { it.id == "conv-review" })
            assertTrue(backend.requestsTo("GET", trackedPath).isEmpty())
        }

    @Test
    fun `a first read of the requests list that fails in the agents mode is an error of the screen`() =
        runTest {
            backend.route("GET", requestsPath, status(500))
            viewModes.repository.select(ViewMode.Agent)
            val state = newViewModel().state.first { it.failed && it.viewMode == ViewMode.Agent }

            assertTrue(state.failed)
        }

    @Test
    fun `the search text narrows the conversations by name, ignoring case and accents`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.search("CLAUDE")
            val narrowed = viewModel.state.first { it.query == "CLAUDE" && it.cards.orEmpty().none { card -> card.id == "conv-review" } }

            assertEquals(
                listOf("conv-local"),
                narrowed.cards
                    .orEmpty()
                    .filter { it.id.startsWith("conv-") }
                    .map { it.id },
            )
        }

    @Test
    fun `choosing a situation of a conversation saves it by skip-review on the conversation, not by the task`() =
        runTest {
            backend.route("PUT", "$requestsPath/conv-review/skip-review", fixture("chat-review-reviewed"))
            val viewModel = newViewModel()
            val before = viewModel.settled()

            viewModel.chooseSituation(before.card("conv-review"), TaskSituation.Reviewed)
            assertEquals(TaskDrawerKey.Ended, viewModel.state.value.drawerOfRow("conv-review"))
            viewModel.state.first { !it.savingSituation }

            val body =
                Json
                    .parseToJsonElement(
                        backend
                            .requestsTo("PUT", "$requestsPath/conv-review/skip-review")
                            .single()
                            .body
                            .clone()
                            .readUtf8(),
                    ).jsonObject
            assertEquals("reviewed", body.getValue("choice").jsonPrimitive.content)
            assertTrue(backend.requests.none { it.requestUrl!!.encodedPath.endsWith("/situation") })
            assertEquals(
                TaskSituation.Reviewed,
                viewModel.state.value
                    .card("conv-review")
                    .situation,
            )
            assertNull(viewModel.state.value.notice)
        }

    @Test
    fun `a conversation situation the server refuses goes back and warns`() =
        runTest {
            backend.route("PUT", "$requestsPath/conv-review/skip-review", status(500))
            val viewModel = newViewModel()
            val before = viewModel.settled()

            viewModel.chooseSituation(before.card("conv-review"), TaskSituation.Reviewed)
            viewModel.state.first { !it.savingSituation }

            assertEquals(
                TaskSituation.ToReview,
                viewModel.state.value
                    .card("conv-review")
                    .situation,
            )
            assertEquals(FAILED_SITUATION_NOTICE, viewModel.state.value.notice)
        }

    @Test
    fun `choosing the situation a conversation already has saves nothing`() =
        runTest {
            val viewModel = newViewModel()
            val before = viewModel.settled()

            viewModel.chooseSituation(before.card("conv-review"), TaskSituation.ToReview)

            assertEquals(0, backend.requests.count { it.method == "PUT" })
        }

    @Test
    fun `a card with no situation is never changed, a person's task or a conversation still running`() =
        runTest {
            val viewModel = newViewModel()
            val before = viewModel.settled()

            viewModel.chooseSituation(before.card("conv-running"), TaskSituation.Reviewed)
            viewModel.chooseSituation(before.card("human-1"), TaskSituation.Reviewed)

            assertNull(
                viewModel.state.value
                    .card("conv-running")
                    .situation,
            )
            assertNull(
                viewModel.state.value
                    .card("human-1")
                    .situation,
            )
            assertEquals(0, backend.requests.count { it.method == "PUT" })
        }
}
