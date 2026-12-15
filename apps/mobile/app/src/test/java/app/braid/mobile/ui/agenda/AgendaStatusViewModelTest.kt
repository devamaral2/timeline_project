package app.braid.mobile.ui.agenda

import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.TestViewModes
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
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

/** Mudar o status de uma tarefa de pessoa pelos gestos da linha da agenda (ADR 0047). */
@OptIn(ExperimentalCoroutinesApi::class)
class AgendaStatusViewModelTest {
    private val window = Fixtures.json("tasks-agenda-window").jsonObject
    private val change = Fixtures.json("tasks-status-change").jsonObject
    private val weekNow = Instant.parse(window.getValue("now").jsonPrimitive.content)
    private val changeNow = Instant.parse(change.getValue("now").jsonPrimitive.content)
    private val tasksPath = "/api/tasks"
    private val referencePath = "/api/tasks/task-9"
    private val today = "2026-09-14"

    @get:Rule
    val folder = TemporaryFolder()

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private lateinit var viewModes: TestViewModes
    private val created = mutableListOf<AgendaViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        viewModes = TestViewModes(folder.root.resolve("settings.preferences_pb"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        viewModes.close()
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(now: Instant = weekNow): AgendaViewModel =
        AgendaViewModel(
            DefaultTaskRepository(graph.apis.create(TasksApi::class.java)),
            viewModes.freeTime,
            AppClock { now },
        ).also(created::add)

    private suspend fun AgendaViewModel.settled(): AgendaUiState = state.first { it.load != AgendaLoad.Loading }

    /** A semana inteira, nas duas páginas que o servidor devolve, até alguém mudar o que ela serve. */
    private fun serveWeek(afterwards: () -> MockResponse? = { null }) {
        backend.route("GET", tasksPath) { request ->
            afterwards()
                ?: if (request.requestUrl!!.queryParameter("cursor") ==
                    null
                ) {
                    fixture("tasks-agenda-page-1")
                } else {
                    fixture("tasks-agenda-page-2")
                }
        }
    }

    private fun card(
        state: AgendaUiState,
        id: String,
    ): TaskCard =
        state.tasksByDay.values
            .flatten()
            .first { it.id == id }

    private fun patchBody(index: Int = 0): JsonObject =
        Json
            .parseToJsonElement(
                backend
                    .requestsTo("PATCH", referencePath)[index]
                    .body
                    .clone()
                    .readUtf8(),
            ).jsonObject

    /** O corpo que o web manda ao sair de "só agenda" (sem status) para [to], gerado por `statusPatch`. */
    private fun expectedPatch(to: String): JsonObject =
        (change.getValue("patches") as JsonArray)
            .map { it.jsonObject }
            .first { it.getValue("from") is JsonNull && it.getValue("to").jsonPrimitive.content == to }
            .getValue("patch")
            .jsonObject

    /** Espera o servidor de teste receber o PATCH de [path], em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitPatch(path: String) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (backend.requestsTo("PATCH", path).isEmpty()) delay(5) }
        }

    /** A fixture [name] com a tarefa [taskId] cancelada. */
    private fun cancelled(
        name: String,
        taskId: String,
    ): MockResponse {
        fun swap(element: JsonElement): JsonElement =
            when (element) {
                is JsonArray -> JsonArray(element.map(::swap))
                is JsonObject ->
                    JsonObject(
                        element.mapValues { (key, value) ->
                            if (key == "status" && element["id"] == JsonPrimitive(taskId)) JsonPrimitive("cancel") else swap(value)
                        },
                    )
                else -> element
            }
        return MockResponse()
            .setResponseCode(200)
            .setHeader("Content-Type", "application/json")
            .setBody(swap(Fixtures.json(name)).toString())
    }

    private fun hasCard(
        state: AgendaUiState,
        id: String,
    ): Boolean =
        state.tasksByDay.values
            .flatten()
            .any { it.id == id }

    @Test
    fun `swiping to done changes the card at once, sends the revision that was read and keeps the row in the day`() =
        runTest {
            var saved = false
            serveWeek { if (saved) fixture("tasks-agenda-reference-done") else null }
            backend.route("PATCH", referencePath) {
                saved = true
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel(now = changeNow)
            val reference = card(viewModel.settled(), "task-9")

            viewModel.swipe(reference, TaskStatus.Done)
            val after = viewModel.state.first { card(it, "task-9").revision == 5 }

            assertEquals(TaskStatus.Done, card(after, "task-9").status)
            awaitPatch(referencePath)
            val body = patchBody()
            assertEquals(expectedPatch("done"), body)
            assertEquals(4, body["expectedRevision"]?.jsonPrimitive?.content?.toInt())
            assertEquals("2026-09-14T15:30:45.123Z", body["finishedAt"]?.jsonPrimitive?.content)
            assertNull(after.notice)
        }

    @Test
    fun `reserving takes the card out of the agenda at once`() =
        runTest {
            serveWeek()
            backend.route("PATCH", referencePath, MockResponse().setResponseCode(204), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()

            viewModel.swipe(card(loaded, "task-9"), TaskStatus.Reserved)

            assertFalse(hasCard(viewModel.state.value, "task-9"))
            awaitPatch(referencePath)
            assertEquals(expectedPatch("reserved"), patchBody())
        }

    @Test
    fun `cancelling takes the card out at once, sends the cancel patch, and it stays out after the re-read`() =
        runTest {
            var saved = false
            // O servidor exclui a cancelada da consulta; mesmo que uma resposta a traga, o app a deixa fora da agenda.
            serveWeek { if (saved) cancelled("tasks-agenda-reference-todo", "task-9") else null }
            backend.route("PATCH", referencePath) {
                saved = true
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val readsBefore = backend.requestsTo("GET", tasksPath).size

            viewModel.swipe(card(loaded, "task-9"), TaskStatus.Cancel)
            assertFalse(hasCard(viewModel.state.value, "task-9"))

            awaitPatch(referencePath)
            assertEquals(expectedPatch("cancel"), patchBody())
            // A releitura que vem depois do PATCH não a devolve à agenda. O GET só prova que o pedido chegou: a releitura terminou
            // quando o estado mostra a resposta dela, que só tem a task-9 (cancelada), então a task-1 some.
            withContext(Dispatchers.Default) {
                withTimeout(5_000) { while (backend.requestsTo("GET", tasksPath).size <= readsBefore) delay(5) }
                withTimeout(5_000) { viewModel.state.first { !hasCard(it, "task-1") } }
            }
            assertFalse(hasCard(viewModel.state.value, "task-9"))
        }

    @Test
    fun `swiping to the status the task already has, or on an agent task, sends nothing`() =
        runTest {
            serveWeek()
            val viewModel = newViewModel()
            val loaded = viewModel.settled()

            viewModel.swipe(card(loaded, "task-1"), TaskStatus.Todo)
            viewModel.swipe(card(loaded, "task-9").copy(actor = app.braid.mobile.domain.task.TaskActor.Agent), TaskStatus.Done)

            assertTrue(backend.requestsTo("PATCH", "/api/tasks/task-1").isEmpty())
            assertTrue(backend.requestsTo("PATCH", referencePath).isEmpty())
        }

    @Test
    fun `a stale revision re-reads the day and warns`() =
        runTest {
            var conflicted = false
            serveWeek { if (conflicted) fixture("tasks-agenda-reference-todo") else null }
            backend.route("PATCH", referencePath) {
                conflicted = true
                MockResponse().setResponseCode(409).setBody("{}")
            }
            val viewModel = newViewModel()

            viewModel.swipe(card(viewModel.settled(), "task-9"), TaskStatus.Cancel)
            val after = viewModel.state.first { it.notice != null && hasCard(it, "task-9") && card(it, "task-9").status == TaskStatus.Todo }

            assertEquals("Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo.", after.notice)
            assertEquals(5, card(after, "task-9").revision)
        }

    @Test
    fun `a refused change brings the row back opening, warns, and the next swipe clears the warning`() =
        runTest {
            serveWeek()
            backend.route("PATCH", referencePath, status(500), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val original = card(loaded, "task-9")

            viewModel.swipe(original, TaskStatus.Cancel)
            val failed = viewModel.state.first { it.notice != null }

            assertEquals("Não foi possível trocar o status. Tente novamente.", failed.notice)
            assertEquals(null, card(failed, "task-9").status)
            assertTrue("task-9" in failed.arriving)

            viewModel.swipe(original, TaskStatus.Cancel)
            assertNull(viewModel.state.value.notice)
        }
}
