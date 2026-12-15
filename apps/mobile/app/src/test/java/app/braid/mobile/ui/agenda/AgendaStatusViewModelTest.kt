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
import org.junit.Assert.assertNotNull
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
    fun `letting go on Feito saves at once, the card changes when the row shows it, and the row stays in the day`() =
        runTest {
            var saved = false
            serveWeek { if (saved) fixture("tasks-agenda-reference-done") else null }
            backend.route("PATCH", referencePath) {
                saved = true
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel(now = changeNow)
            val reference = card(viewModel.settled(), "task-9")

            viewModel.swipeCommit(reference, TaskStatus.Done)
            // A gravação parte ao soltar, antes de a linha mostrar o status novo.
            awaitPatch(referencePath)
            val body = patchBody()
            assertEquals(expectedPatch("done"), body)
            assertEquals(4, body["expectedRevision"]?.jsonPrimitive?.content?.toInt())
            assertEquals("2026-09-14T15:30:45.123Z", body["finishedAt"]?.jsonPrimitive?.content)

            viewModel.swipeChange(reference, TaskStatus.Done)
            assertEquals(TaskStatus.Done, card(viewModel.state.value, "task-9").status)

            viewModel.swipeLeave(reference, TaskStatus.Done)
            val after = viewModel.state.first { card(it, "task-9").revision == 5 }
            assertEquals(TaskStatus.Done, card(after, "task-9").status)
            assertNull(after.notice)
            assertTrue(after.retries.isEmpty())
        }

    @Test
    fun `reserving keeps the card in the day until the row has left, and then takes it out`() =
        runTest {
            serveWeek()
            backend.route("PATCH", referencePath, MockResponse().setResponseCode(204), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val reference = card(loaded, "task-9")

            viewModel.swipeCommit(reference, TaskStatus.Reserved)
            viewModel.swipeChange(reference, TaskStatus.Reserved)

            // A linha ainda está na agenda, mostrando o status novo, enquanto fecha.
            assertTrue(hasCard(viewModel.state.value, "task-9"))
            assertEquals(TaskStatus.Reserved, card(viewModel.state.value, "task-9").status)
            awaitPatch(referencePath)
            assertEquals(expectedPatch("reserved"), patchBody())

            viewModel.swipeLeave(reference, TaskStatus.Reserved)
            assertFalse(hasCard(viewModel.state.value, "task-9"))
        }

    @Test
    fun `cancelling sends the cancel patch, takes the card out when the row leaves, and it stays out after the re-read`() =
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
            val reference = card(loaded, "task-9")
            val readsBefore = backend.requestsTo("GET", tasksPath).size

            viewModel.swipeCommit(reference, TaskStatus.Cancel)
            viewModel.swipeChange(reference, TaskStatus.Cancel)
            assertTrue(hasCard(viewModel.state.value, "task-9"))
            // A releitura espera a linha terminar: antes disso o dia não é lido de novo.
            awaitPatch(referencePath)
            assertEquals(expectedPatch("cancel"), patchBody())
            assertEquals(readsBefore, backend.requestsTo("GET", tasksPath).size)

            viewModel.swipeLeave(reference, TaskStatus.Cancel)
            assertFalse(hasCard(viewModel.state.value, "task-9"))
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

            viewModel.swipeCommit(card(loaded, "task-1"), TaskStatus.Todo)
            viewModel.swipeCommit(card(loaded, "task-9").copy(actor = app.braid.mobile.domain.task.TaskActor.Agent), TaskStatus.Done)

            assertTrue(backend.requestsTo("PATCH", "/api/tasks/task-1").isEmpty())
            assertTrue(backend.requestsTo("PATCH", referencePath).isEmpty())
        }

    @Test
    fun `a stale revision re-reads the day, warns and remakes the rows`() =
        runTest {
            var conflicted = false
            serveWeek { if (conflicted) fixture("tasks-agenda-reference-todo") else null }
            backend.route("PATCH", referencePath) {
                conflicted = true
                MockResponse().setResponseCode(409).setBody("{}")
            }
            val viewModel = newViewModel()
            val reference = card(viewModel.settled(), "task-9")

            viewModel.swipeCommit(reference, TaskStatus.Cancel)
            viewModel.swipeChange(reference, TaskStatus.Cancel)
            viewModel.swipeLeave(reference, TaskStatus.Cancel)
            val after = viewModel.state.first { it.notice != null && hasCard(it, "task-9") && card(it, "task-9").status == TaskStatus.Todo }

            assertEquals("Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo.", after.notice)
            assertEquals(5, card(after, "task-9").revision)
            assertEquals(mapOf("task-9" to 1), after.retries)
        }

    @Test
    fun `a refused change warns, remakes the rows and the re-read brings the task back, and the next swipe clears the warning`() =
        runTest {
            serveWeek()
            backend.route("PATCH", referencePath, status(500), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val original = card(loaded, "task-9")

            viewModel.swipeCommit(original, TaskStatus.Cancel)
            viewModel.swipeChange(original, TaskStatus.Cancel)
            viewModel.swipeLeave(original, TaskStatus.Cancel)
            val failed = viewModel.state.first { it.notice != null }

            assertEquals("Não foi possível trocar o status. Tente novamente.", failed.notice)
            assertEquals(mapOf("task-9" to 1), failed.retries)
            val restored = viewModel.state.first { hasCard(it, "task-9") }
            assertEquals(null, card(restored, "task-9").status)

            viewModel.swipeCommit(original, TaskStatus.Cancel)
            assertNull(viewModel.state.value.notice)
        }

    /** Espera o servidor de teste receber mais leituras do dia do que [count], em tempo real, e dá um instante para a tela as usar. */
    private suspend fun awaitReadsBeyond(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (backend.requestsTo("GET", tasksPath).size <= count) delay(5) }
            delay(300)
        }

    @Test
    fun `reserving keeps the start time on the row until it leaves, and the patch still clears the schedule`() =
        runTest {
            serveWeek()
            backend.route("PATCH", referencePath, MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val reference = card(viewModel.settled(), "task-9")
            assertNotNull(reference.startedAt)

            viewModel.swipeCommit(reference, TaskStatus.Reserved)
            viewModel.swipeChange(reference, TaskStatus.Reserved)

            // Só o status muda enquanto a linha fecha: o início continua nela, e os dois modos da agenda seguem desenhando-a.
            val shown = card(viewModel.state.value, "task-9")
            assertEquals(TaskStatus.Reserved, shown.status)
            assertEquals(reference.startedAt, shown.startedAt)
            assertEquals(reference.estimatedFinishAt, shown.estimatedFinishAt)
            assertEquals(reference.notifyOffsetsMinutes, shown.notifyOffsetsMinutes)
            awaitPatch(referencePath)
            assertEquals(expectedPatch("reserved"), patchBody())

            viewModel.swipeLeave(reference, TaskStatus.Reserved)
            assertFalse(hasCard(viewModel.state.value, "task-9"))
        }

    @Test
    fun `a failed save remakes only the row that failed, the other row keeps its animation and its result`() =
        runTest {
            serveWeek()
            backend.route("PATCH", referencePath, status(500))
            backend.route("PATCH", "/api/tasks/task-1", MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val failing = card(loaded, "task-9")
            val saving = card(loaded, "task-1")

            viewModel.swipeCommit(failing, TaskStatus.Cancel)
            viewModel.swipeCommit(saving, TaskStatus.Done)
            viewModel.swipeChange(failing, TaskStatus.Cancel)
            viewModel.swipeChange(saving, TaskStatus.Done)
            viewModel.swipeLeave(failing, TaskStatus.Cancel)
            val failed = viewModel.state.first { it.notice != null }

            // A chave que refaz a linha é da tarefa: a outra linha não perde a corrotina dela.
            assertEquals(mapOf("task-9" to 1), failed.retries)
            assertNull(failed.retries["task-1"])

            // E o gesto dela segue valendo: termina, grava e a releitura vem uma vez.
            val reads = backend.requestsTo("GET", tasksPath).size
            viewModel.swipeLeave(saving, TaskStatus.Done)
            awaitReadsBeyond(reads)
            assertEquals(mapOf("task-9" to 1), viewModel.state.value.retries)
            assertEquals(1, backend.requestsTo("PATCH", "/api/tasks/task-1").size)
        }

    @Test
    fun `a row that leaves the screen before the end still gets its change and leave, and the save is reconciled`() =
        runTest {
            var saved = false
            serveWeek { if (saved) fixture("tasks-agenda-reference-done") else null }
            backend.route("PATCH", referencePath) {
                saved = true
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel(now = changeNow)
            val reference = card(viewModel.settled(), "task-9")
            val reads = backend.requestsTo("GET", tasksPath).size

            // O que a linha entrega ao sair da composição no meio do gesto (troca de modo da agenda): os dois momentos de uma vez.
            viewModel.swipeCommit(reference, TaskStatus.Done)
            viewModel.swipeChange(reference, TaskStatus.Done)
            viewModel.swipeLeave(reference, TaskStatus.Done)

            awaitReadsBeyond(reads)
            val after = viewModel.state.value
            assertEquals(TaskStatus.Done, card(after, "task-9").status)
            assertEquals(5, card(after, "task-9").revision)
            // Dispensado o gesto, um aviso repetido da mesma linha não faz nada.
            viewModel.swipeLeave(reference, TaskStatus.Done)
            assertEquals(reads + 1, backend.requestsTo("GET", tasksPath).size)
        }

    @Test
    fun `a task that crosses midnight shows on two days and only the row that was let go owns the save`() =
        runTest {
            serveWeek()
            backend.route("PATCH", "/api/tasks/task-6", MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val sleep = card(loaded, "task-6")
            assertTrue(loaded.tasksByDay.getValue("2026-09-14").any { it.id == "task-6" })
            assertTrue(loaded.tasksByDay.getValue("2026-09-15").any { it.id == "task-6" })

            viewModel.swipeCommit(sleep, TaskStatus.Done, "2026-09-14")
            // A segunda linha da mesma tarefa soltada antes de a primeira sair não grava de novo nem toma o lugar da primeira.
            viewModel.swipeCommit(sleep, TaskStatus.Cancel, "2026-09-15")
            viewModel.swipeChange(sleep, TaskStatus.Cancel, "2026-09-15")
            assertEquals(TaskStatus.Todo, card(viewModel.state.value, "task-6").status)
            viewModel.swipeLeave(sleep, TaskStatus.Cancel, "2026-09-15")
            assertTrue(hasCard(viewModel.state.value, "task-6"))

            viewModel.swipeChange(sleep, TaskStatus.Done, "2026-09-14")
            assertEquals(TaskStatus.Done, card(viewModel.state.value, "task-6").status)
            val reads = backend.requestsTo("GET", tasksPath).size
            viewModel.swipeLeave(sleep, TaskStatus.Done, "2026-09-14")
            awaitReadsBeyond(reads)

            val patches = backend.requestsTo("PATCH", "/api/tasks/task-6")
            assertEquals(1, patches.size)
            assertEquals(
                "done",
                Json
                    .parseToJsonElement(
                        patches
                            .single()
                            .body
                            .clone()
                            .readUtf8(),
                    ).jsonObject["status"]
                    ?.jsonPrimitive
                    ?.content,
            )
        }

    @Test
    fun `a refused cancel whose re-read also fails puts the task back where it was, and the next re-read replaces it`() =
        runTest {
            var saved = false
            serveWeek { if (saved) status(500) else null }
            backend.route("PATCH", referencePath) {
                saved = true
                status(500)
            }
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            val reference = card(loaded, "task-9")
            val position = loaded.tasksByDay.getValue(today).indexOfFirst { it.id == "task-9" }
            val reads = backend.requestsTo("GET", tasksPath).size

            viewModel.swipeCommit(reference, TaskStatus.Cancel)
            viewModel.swipeChange(reference, TaskStatus.Cancel)
            viewModel.swipeLeave(reference, TaskStatus.Cancel)
            val failed = viewModel.state.first { it.notice != null }
            awaitReadsBeyond(reads)

            // A leitura que falha em silêncio deixa a agenda como está: a tarefa não some.
            val after = viewModel.state.value
            assertEquals(failed.notice, after.notice)
            assertEquals(position, after.tasksByDay.getValue(today).indexOfFirst { it.id == "task-9" })
            assertEquals(reference, card(after, "task-9"))
        }

    @Test
    fun `a refused done whose re-read also fails does not leave the task shown as done`() =
        runTest {
            var saved = false
            serveWeek { if (saved) status(500) else null }
            backend.route("PATCH", referencePath) {
                saved = true
                status(500)
            }
            val viewModel = newViewModel()
            val reference = card(viewModel.settled(), "task-9")
            val reads = backend.requestsTo("GET", tasksPath).size

            viewModel.swipeCommit(reference, TaskStatus.Done)
            viewModel.swipeChange(reference, TaskStatus.Done)
            assertEquals(TaskStatus.Done, card(viewModel.state.value, "task-9").status)
            viewModel.swipeLeave(reference, TaskStatus.Done)
            viewModel.state.first { it.notice != null }
            awaitReadsBeyond(reads)

            assertEquals(reference, card(viewModel.state.value, "task-9"))
        }

    @Test
    fun `a card that the re-read replaced with newer data is not put back over it when the save failed`() =
        runTest {
            var saved = false
            serveWeek { if (saved) fixture("tasks-agenda-reference-todo") else null }
            backend.route("PATCH", referencePath) {
                saved = true
                status(409)
            }
            val viewModel = newViewModel()
            val reference = card(viewModel.settled(), "task-9")

            viewModel.swipeCommit(reference, TaskStatus.Done)
            viewModel.swipeChange(reference, TaskStatus.Done)
            viewModel.swipeLeave(reference, TaskStatus.Done)
            val after = viewModel.state.first { it.notice != null && card(it, "task-9").revision == 5 }

            // O cartão do servidor (revisão 5) fica; o de antes (revisão 4) não o cobre.
            assertEquals(TaskStatus.Todo, card(after, "task-9").status)
        }
}
