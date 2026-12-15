package app.braid.mobile.ui.tasks

import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.task.TaskActor
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.TaskTab
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.RequestGate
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
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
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
import java.util.concurrent.atomic.AtomicInteger

/** A lista de Tarefas por status, pela rede: leitura, filtros, status pelo glifo e a releitura das tarefas de agente. */
@OptIn(ExperimentalCoroutinesApi::class)
class TasksViewModelTest {
    private val pipeline = Fixtures.json("task-list-rules").jsonObject
    private val patches = pipeline.getValue("patches").jsonObject
    private val now = Instant.parse(pipeline.getValue("now").jsonPrimitive.content)
    private val lenientJson = Json { ignoreUnknownKeys = true }
    private val listPath = "/api/tasks/tracked"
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
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        viewModes.close()
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(at: Instant = now): TasksViewModel =
        TasksViewModel(
            DefaultTaskRepository(graph.apis.create(TasksApi::class.java)),
            AppClock { at },
        ).also(created::add)

    private suspend fun TasksViewModel.settled(): TasksUiState = state.first { it.cards != null || it.failed }

    private fun reads(): Int = backend.requestsTo("GET", listPath).size

    private fun lastRead() = backend.requestsTo("GET", listPath).last().requestUrl!!

    /** Espera o servidor de teste receber [count] leituras, em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (reads() < count) delay(5) }
        }

    /** Espera o servidor de teste receber [count] PATCH em [path]. */
    private suspend fun awaitPatchCount(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (backend.requestsTo("PATCH", path).size < count) delay(5) }
    }

    /** Busca [text] e espera a gaveta Sem status ficar com os ids de [expected]. */
    private suspend fun TestScope.expectReference(
        viewModel: TasksViewModel,
        text: String,
        expected: List<String>,
    ) {
        viewModel.search(text)
        advanceTimeBy(250)
        runCurrent()
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { viewModel.state.first { it.query == text.trim() && it.reference.map { card -> card.id } == expected } }
        }
    }

    /** Uma lista já lida, só para pegar um cartão de partida. */
    private fun newViewModelState(): TasksUiState =
        TasksUiState(
            cards = lenientJson.decodeFromString<List<TaskCardDto>>(Fixtures.text("task-list-all")).map { it.toDomain() },
            now = now,
        )

    private fun card(
        state: TasksUiState,
        id: String,
    ): TaskCard = state.cards.orEmpty().first { it.id == id }

    private fun tabIds(state: TasksUiState): Map<TaskTab, List<String>> =
        state.tabs.associate { rows ->
            rows.tab to
                rows.cards.map { it.id }
        }

    /** Espera o servidor de teste receber o PATCH de [path], em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitPatch(path: String) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (backend.requestsTo("PATCH", path).isEmpty()) delay(5) }
        }

    private fun patchBody(path: String): JsonObject =
        Json
            .parseToJsonElement(
                backend
                    .requestsTo("PATCH", path)
                    .first()
                    .body
                    .clone()
                    .readUtf8(),
            ).jsonObject

    @Test
    fun `it reads the tracked list with no filter and splits it into the five tabs`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            val query = lastRead()
            assertEquals(setOf("actor"), query.queryParameterNames)
            assertEquals("human", query.queryParameter("actor"))
            assertEquals(
                // Só as tarefas de pessoa: a lista pede `actor=human` e as de agente não chegam (S29a).
                mapOf(
                    TaskTab.Open to listOf("task-1", "task-2", "series-a-2", "series-a-4", "series-c-2", "task-13"),
                    TaskTab.Reserved to listOf("task-6", "task-7"),
                    TaskTab.Done to listOf("task-8", "series-b-2"),
                    TaskTab.Cancelled to listOf("task-12"),
                    TaskTab.NoStatus to emptyList(),
                ),
                tabIds(state),
            )
            assertEquals(listOf("Em aberto", "Reservadas", "Feitas", "Canceladas", "Sem status"), state.tabs.map { it.tab.title })
            assertEquals(listOf(true, true, false, false, false), TaskTab.entries.map { state.isExpanded(it) })
            assertEquals(false, state.failed)
            assertEquals(now, state.now)
        }

    @Test
    fun `a recurring series is one row, and each tab counts its rows`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val state = newViewModel().settled()

            assertEquals(1, state.tabs.flatMap { it.cards }.count { it.name == "Meditar" })
            assertEquals(1, state.tabs.flatMap { it.cards }.count { it.name == "Academia" })
            assertEquals(listOf(6, 2, 2, 1, 0), state.tabs.map { it.count })
        }

    @Test
    fun `the empty drawer is hidden, and a tap on a drawer head opens or closes it`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            val state = viewModel.settled()
            // Sem a rota de referência, Sem status fica vazia e não aparece.
            assertEquals(
                listOf(TaskTab.Open, TaskTab.Reserved, TaskTab.Done, TaskTab.Cancelled),
                state.shownTabs.map { it.tab },
            )
            assertEquals(6, state.openCount)

            viewModel.toggleTab(TaskTab.Done)
            assertTrue(viewModel.state.value.isExpanded(TaskTab.Done))
            viewModel.toggleTab(TaskTab.Open)
            assertFalse(viewModel.state.value.isExpanded(TaskTab.Open))
            viewModel.toggleTab(TaskTab.Open)
            assertTrue(viewModel.state.value.isExpanded(TaskTab.Open))
        }

    @Test
    fun `the Sem status tab comes from the reference route, and a server without it only empties that tab`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            backend.route("GET", "/api/tasks/reference", fixture("task-list-reference"))
            val withRoute = newViewModel().settled()
            assertTrue(
                withRoute.tabs
                    .first { it.tab == TaskTab.NoStatus }
                    .cards
                    .isNotEmpty(),
            )
            assertTrue(
                backend
                    .requestsTo("GET", "/api/tasks/reference")
                    .single()
                    .requestUrl!!
                    .queryParameter("from") != null,
            )

            backend.route("GET", "/api/tasks/reference", status(404))
            val without = newViewModel().settled()
            assertFalse(without.failed)
            assertTrue(
                without.tabs
                    .first { it.tab == TaskTab.NoStatus }
                    .cards
                    .isEmpty(),
            )
            assertEquals(6, without.tabs.first { it.tab == TaskTab.Open }.count)
        }

    @Test
    fun `the list is only the person's tasks - the stored executor never adds conversations or reads the requests list`() =
        runTest {
            viewModes.repository.select(ViewMode.Agent)
            backend.route("GET", listPath, fixture("task-list-all"))
            // As conversas existem na API, e a lista não as lê.
            backend.route("GET", requestsPath, fixture("task-list-requests-conversations"))
            val viewModel = newViewModel()
            val state = viewModel.settled()

            assertEquals("human", lastRead().queryParameter("actor"))
            assertTrue(state.cards.orEmpty().isNotEmpty())
            assertTrue(state.cards.orEmpty().none { it.kind == TaskKind.Chat })
            assertTrue(state.cards.orEmpty().all { it.actor == TaskActor.Human })
            assertTrue(backend.requestsTo("GET", requestsPath).isEmpty())

            viewModes.repository.select(ViewMode.All)
            assertEquals(1, reads())
            assertTrue(backend.requestsTo("GET", requestsPath).isEmpty())
        }

    @Test
    fun `only the search and the executor are query parameters, and the chips narrow on the device without a read`() =
        runTest {
            backend.route("GET", listPath) { request ->
                if (request.requestUrl!!.queryParameter("q") == null) fixture("task-list-all") else fixture("task-list-contrato")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            val before = reads()

            viewModel.toggleFacet("tag", "trabalho")
            viewModel.toggleFacet("priority", "low")
            viewModel.toggleFacet("priority", "urgent")
            // Um chip estreita a lista já lida: nenhuma leitura nova e nenhum parâmetro novo.
            assertEquals(before, reads())
            assertEquals(2, viewModel.state.value.activeFilters)
            assertEquals(
                listOf("task-2"),
                viewModel.state.value.rows
                    .map { it.id },
            )

            viewModel.search("  contrato ")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(before + 1)
            val filtered = viewModel.state.first { it.query == "contrato" && it.cards?.size == 1 }

            assertEquals(setOf("actor", "q"), lastRead().queryParameterNames)
            assertEquals("contrato", lastRead().queryParameter("q"))
            assertEquals(3, filtered.activeFilters)
            assertEquals(listOf("task-2"), filtered.cards!!.map { it.id })
            assertEquals(listOf("task-2"), filtered.rows.map { it.id })
        }

    @Test
    fun `the search waits 250 ms after the last key and reads once`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            viewModel.settled()
            val before = reads()

            viewModel.search("c")
            advanceTimeBy(200)
            viewModel.search("co")
            advanceTimeBy(200)
            runCurrent()
            assertEquals(before, reads())
            assertEquals("co", viewModel.state.value.typed)
            assertEquals("", viewModel.state.value.query)

            advanceTimeBy(50)
            runCurrent()
            awaitReads(before + 1)

            assertEquals("co", lastRead().queryParameter("q"))
        }

    @Test
    fun `the chips count the rows that pass out of the listed ones, and choosing a chip again takes it away`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            val unfiltered = viewModel.settled()
            val tags = unfiltered.facetRows.first { it.id == "tag" }
            assertEquals(listOf("#trabalho", "#casa", "#áurea", "#saúde"), tags.options.map { it.label })
            assertFalse(unfiltered.facetsOn)
            assertEquals(unfiltered.listed, unfiltered.rows)

            viewModel.toggleFacet("tag", "trabalho")
            val filtered = viewModel.state.value

            assertTrue(filtered.facetsOn)
            assertEquals(listOf("task-1", "task-2", "task-13"), filtered.rows.map { it.id })
            assertTrue(filtered.listed.size > filtered.rows.size)
            // O que a gaveta não traria com a escolha de agora fica "vazio", mas ainda pode ser tocado.
            val priorities = filtered.facetRows.first { it.id == "priority" }.options
            assertTrue(priorities.first { it.id == "low" }.empty)
            assertFalse(priorities.first { it.id == "high" }.empty)
            // Dentro da própria faceta nada fica vazio: as fichas dela somam.
            assertFalse(
                filtered.facetRows
                    .first { it.id == "tag" }
                    .options
                    .first { it.id == "casa" }
                    .empty,
            )
            assertTrue(
                filtered.facetRows
                    .first { it.id == "tag" }
                    .options
                    .first { it.id == "trabalho" }
                    .selected,
            )

            viewModel.toggleFacet("tag", "trabalho")
            assertEquals(unfiltered.listed, viewModel.state.value.rows)
            assertEquals(1, reads())
        }

    @Test
    fun `clearing the filters drops chips and search, and reads the list with no text`() =
        runTest {
            backend.route("GET", listPath) { request ->
                fixture("task-list-all")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.toggleFacet("tag", "casa")
            viewModel.toggleFacet("priority", "high")
            viewModel.search("banco")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(2)

            viewModel.clearFilters()
            val cleared = viewModel.state.first { it.activeFilters == 0 && it.typed.isEmpty() }
            awaitReads(3)

            assertTrue(cleared.selection.isEmpty())
            assertEquals("human", lastRead().queryParameter("actor"))
            assertEquals(setOf("actor"), lastRead().queryParameterNames)
        }

    @Test
    fun `an empty list with no filter offers the first task, and with a filter offers to clear it`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-empty"))
            val viewModel = newViewModel()
            val empty = viewModel.settled()

            assertTrue(empty.rows.isEmpty())
            assertEquals(0, empty.activeFilters)

            viewModel.toggleFacet("tag", "casa")
            val filtered = viewModel.state.value
            assertTrue(filtered.rows.isEmpty())
            assertEquals(1, filtered.activeFilters)
            // A ficha escolhida que a lista já não traz continua à vista, para a pessoa poder desmarcá-la.
            val chip =
                filtered.facetRows
                    .single { it.id == "tag" }
                    .options
                    .single()
            assertTrue(chip.selected)
            assertEquals("#casa", chip.label)
        }

    @Test
    fun `a failed read shows the error, and retrying reads again`() =
        runTest {
            backend.route("GET", listPath, status(500), fixture("task-list-all"))
            val viewModel = newViewModel()

            val failed = viewModel.settled()
            assertTrue(failed.failed)
            assertNull(failed.cards)

            viewModel.retry()
            val recovered = viewModel.state.first { it.cards != null }

            assertFalse(recovered.failed)
            assertEquals(2, reads())
        }

    @Test
    fun `swiping moves the row to its new tab at once, sends the revision that was read and keeps the tab count right`() =
        runTest {
            var saved = false
            backend.route("GET", listPath) { if (saved) fixture("task-list-after-reserved") else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                saved = true
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel()
            val loaded = viewModel.settled()

            viewModel.swipe(card(loaded, "task-1"), TaskStatus.Reserved)
            // A releitura acabou quando a tarefa volta a aceitar gestos: a linha otimista também tem a revisão 4.
            val after = viewModel.state.first { card(it, "task-1").revision == 4 && "task-1" !in it.pending }

            awaitPatch("/api/tasks/task-1")
            assertEquals(patches.getValue("reserved").jsonObject, patchBody("/api/tasks/task-1"))
            assertEquals(TaskStatus.Reserved, card(after, "task-1").status)
            // O servidor deixa a reservada sem datas, e a releitura as mantém ausentes.
            assertNull(card(after, "task-1").startedAt)
            assertNull(card(after, "task-1").estimatedFinishAt)
            assertTrue(card(after, "task-1").notifyOffsetsMinutes.isEmpty())
            assertTrue("task-1" in tabIds(after).getValue(TaskTab.Reserved))
            assertFalse("task-1" in tabIds(after).getValue(TaskTab.Open))
            assertNull(after.notice)
        }

    @Test
    fun `reserving drops the dates on the device, finishing sends finishedAt, and reopening sends null`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            backend.route("PATCH", "/api/tasks/task-1", MockResponse().setResponseCode(204))
            backend.route("PATCH", "/api/tasks/task-2", MockResponse().setResponseCode(204))
            backend.route("PATCH", "/api/tasks/task-8", MockResponse().setResponseCode(204))
            val viewModel = newViewModel(at = Instant.parse(patches.getValue("now").jsonPrimitive.content))
            val loaded = viewModel.settled()

            viewModel.swipe(card(loaded, "task-1"), TaskStatus.Reserved)
            val reserved = card(viewModel.state.value, "task-1")
            assertNull(reserved.startedAt)
            assertNull(reserved.estimatedFinishAt)

            viewModel.swipe(card(loaded, "task-2"), TaskStatus.Done)
            awaitPatch("/api/tasks/task-2")
            val finish = patchBody("/api/tasks/task-2")
            assertEquals("done", finish["status"]?.jsonPrimitive?.content)
            assertEquals("2026-09-14T15:30:45.123Z", finish["finishedAt"]?.jsonPrimitive?.content)

            viewModel.swipe(card(loaded, "task-8"), TaskStatus.Todo)
            awaitPatch("/api/tasks/task-8")
            assertEquals(patches.getValue("reopen").jsonObject, patchBody("/api/tasks/task-8"))
            assertTrue(patchBody("/api/tasks/task-8").containsKey("finishedAt"))
        }

    @Test
    fun `swiping to the status the task already has sends nothing`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()

            viewModel.swipe(card(viewModel.settled(), "task-1"), TaskStatus.Todo)

            assertTrue(backend.requestsTo("PATCH", "/api/tasks/task-1").isEmpty())
            assertEquals(1, reads())
        }

    @Test
    fun `a stale revision re-reads the list and warns`() =
        runTest {
            var conflicted = false
            backend.route("GET", listPath) { if (conflicted) fixture("task-list-after-conflict") else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                conflicted = true
                MockResponse().setResponseCode(409).setBody("{}")
            }
            val viewModel = newViewModel()

            viewModel.swipe(card(viewModel.settled(), "task-1"), TaskStatus.Reserved)
            val after = viewModel.state.first { card(it, "task-1").status == TaskStatus.Cancel && it.notice != null }

            assertEquals("Esta tarefa mudou em outro lugar. Carregamos a lista atual; confira e tente de novo.", after.notice)
            assertEquals(9, card(after, "task-1").revision)
        }

    @Test
    fun `a refused change brings the row back opening and warns, and the next swipe clears the warning`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            backend.route("PATCH", "/api/tasks/task-1", status(500), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val original = card(viewModel.settled(), "task-1")

            viewModel.swipe(original, TaskStatus.Cancel)
            val failed = viewModel.state.first { it.notice != null }

            assertEquals("Não foi possível trocar o status. Tente novamente.", failed.notice)
            assertEquals(1, reads())
            assertEquals(TaskStatus.Todo, card(failed, "task-1").status)
            assertTrue("task-1" in failed.arriving)

            viewModel.swipe(original, TaskStatus.Cancel)
            assertNull(viewModel.state.value.notice)
        }

    @Test
    fun `a task read both with and without status is one row, the newest revision`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            backend.route("GET", "/api/tasks/reference", fixture("task-list-reference-moved"))

            val loaded = newViewModel().settled()

            val rows = loaded.listed.filter { it.id == "task-1" }
            assertEquals(1, rows.size)
            assertEquals(5, rows.single().revision)
            assertNull(rows.single().status)
            assertEquals(1, loaded.tabs.sumOf { tab -> tab.cards.count { it.id == "task-1" } })
        }

    @Test
    fun `the newest revision wins whichever read comes first, and a tie keeps the first`() {
        val older = card(newViewModelState(), "task-1")
        val newer = older.copy(revision = older.revision + 2, status = null)
        val sibling = older.copy(id = "other", revision = 1)

        assertEquals(listOf(newer, sibling), latestPerTask(listOf(older, sibling, newer)))
        assertEquals(listOf(newer, sibling), latestPerTask(listOf(newer, sibling, older)))
        assertEquals(listOf(older), latestPerTask(listOf(older, older.copy(status = TaskStatus.Done))))
    }

    @Test
    fun `a second gesto on a task waits for the first write and its reread, while other tasks stay free`() =
        runTest {
            val gate = RequestGate()
            var saved = false
            backend.route("GET", listPath) { if (saved) fixture("task-list-after-reserved") else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                gate.pass()
                saved = true
                MockResponse().setResponseCode(204)
            }
            backend.route("PATCH", "/api/tasks/task-2", MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val loaded = viewModel.settled()
            gate.close()

            viewModel.swipe(card(loaded, "task-1"), TaskStatus.Reserved)
            val optimistic = card(viewModel.state.value, "task-1")
            assertTrue("task-1" in viewModel.state.value.pending)
            // Um segundo gesto na mesma tarefa, com a linha otimista (revisão 4), não sai: levaria 409.
            viewModel.swipe(optimistic, TaskStatus.Cancel)
            assertEquals(TaskStatus.Reserved, card(viewModel.state.value, "task-1").status)
            // Outra tarefa segue interativa.
            viewModel.swipe(card(loaded, "task-2"), TaskStatus.Done)
            awaitPatch("/api/tasks/task-2")

            gate.open()
            val settled = viewModel.state.first { "task-1" !in it.pending && "task-2" !in it.pending && reads() >= 2 }
            assertEquals(1, backend.requestsTo("PATCH", "/api/tasks/task-1").size)

            // Depois da releitura a tarefa aceita o gesto, com a revisão lida (4).
            viewModel.swipe(card(settled, "task-1"), TaskStatus.Cancel)
            awaitPatchCount("/api/tasks/task-1", 2)
            val second =
                backend
                    .requestsTo("PATCH", "/api/tasks/task-1")
                    .last()
                    .body
                    .clone()
                    .readUtf8()
            assertEquals(
                4,
                Json
                    .parseToJsonElement(second)
                    .jsonObject
                    .getValue("expectedRevision")
                    .jsonPrimitive.content
                    .toInt(),
            )
        }

    @Test
    fun `a stale revision whose reread fails does not claim the list is current and takes the optimistic row back`() =
        runTest {
            var conflicted = false
            backend.route("GET", listPath) { if (conflicted) status(503) else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                conflicted = true
                MockResponse().setResponseCode(409).setBody("{}")
            }
            val viewModel = newViewModel()
            val original = card(viewModel.settled(), "task-1")

            viewModel.swipe(original, TaskStatus.Reserved)
            val after = viewModel.state.first { it.notice != null && "task-1" !in it.pending }

            assertEquals(STALE_TASK_NOT_RELOADED_NOTICE, after.notice)
            assertEquals(original, card(after, "task-1"))
            assertTrue("task-1" in tabIds(after).getValue(TaskTab.Open))
            assertFalse(after.failed)
        }

    @Test
    fun `a stale revision from the status sheet warns the list is current only when the reread loaded`() =
        runTest {
            var conflicted = false
            backend.route("GET", listPath) { if (conflicted) status(503) else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                conflicted = true
                MockResponse().setResponseCode(409).setBody("{}")
            }
            val viewModel = newViewModel()
            viewModel.openStatusPicker(card(viewModel.settled(), "task-1"))

            viewModel.chooseStatus(TaskStatus.Reserved)
            val after = viewModel.state.first { it.notice != null && !it.saving }

            assertEquals(STALE_TASK_NOT_RELOADED_NOTICE, after.notice)
            assertTrue(after.failed)
            assertTrue("task-1" !in after.pending)
        }

    /**
     * A leitura de recuperação de um 409 fica esperando a gaveta Sem status; um puxar começa nesse meio tempo e falha. A leitura de
     * recuperação é descartada (a mais nova manda), então nada autoritativo chegou à tela.
     */
    private fun routeDiscardedRecovery(gate: RequestGate) {
        val tracked = AtomicInteger()
        backend.route("GET", listPath) {
            when (tracked.incrementAndGet()) {
                1, 2 -> fixture("task-list-all")
                else -> status(503)
            }
        }
        backend.route("PATCH", "/api/tasks/task-1", status(409))
        backend.route("GET", "/api/tasks/reference") {
            gate.pass()
            fixture("task-list-empty")
        }
    }

    @Test
    fun `a stale revision whose reread a pull discards does not claim the list is current and takes the optimistic row back`() =
        runTest {
            val gate = RequestGate()
            routeDiscardedRecovery(gate)
            val viewModel = newViewModel()
            val original = card(viewModel.settled(), "task-1")
            gate.close()

            viewModel.swipe(original, TaskStatus.Reserved)
            awaitReads(2)
            viewModel.pull()
            awaitReads(3)
            viewModel.state.first { it.notice == FAILED_TASK_PULL_NOTICE }
            gate.open()
            val after = viewModel.state.first { it.notice == STALE_TASK_NOT_RELOADED_NOTICE && "task-1" !in it.pending }

            assertEquals(original, card(after, "task-1"))
            assertTrue("task-1" in tabIds(after).getValue(TaskTab.Open))
            // A tarefa volta a aceitar gestos, mas com a revisão lida, nunca a otimista.
            assertEquals(original.revision, card(after, "task-1").revision)
        }

    @Test
    fun `a stale revision from the status sheet whose reread a pull discards does not claim the list is current`() =
        runTest {
            val gate = RequestGate()
            routeDiscardedRecovery(gate)
            val viewModel = newViewModel()
            viewModel.openStatusPicker(card(viewModel.settled(), "task-1"))
            gate.close()

            viewModel.chooseStatus(TaskStatus.Reserved)
            awaitReads(2)
            viewModel.pull()
            awaitReads(3)
            viewModel.state.first { it.notice == FAILED_TASK_PULL_NOTICE }
            gate.open()
            val after = viewModel.state.first { it.notice == STALE_TASK_NOT_RELOADED_NOTICE && !it.saving }

            assertTrue("task-1" !in after.pending)
        }

    @Test
    fun `a refused change does not put the row back over a list a newer read already replaced, but still warns`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", listPath) { request ->
                if (request.requestUrl!!.queryParameter("q") == null) fixture("task-list-all") else fixture("task-list-contrato")
            }
            backend.route("PATCH", "/api/tasks/task-1") {
                gate.pass()
                status(500)
            }
            val viewModel = newViewModel()
            val original = card(viewModel.settled(), "task-1")
            gate.close()

            viewModel.swipe(original, TaskStatus.Cancel)
            viewModel.search("contrato")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(2)
            viewModel.state.first { it.query == "contrato" && it.cards?.size == 1 }
            gate.open()
            val failed = viewModel.state.first { it.notice != null && "task-1" !in it.pending }

            assertEquals(FAILED_TASK_LIST_NOTICE, failed.notice)
            assertEquals(listOf("task-2"), failed.cards!!.map { it.id })
            assertTrue("task-1" !in failed.arriving)
        }

    @Test
    fun `the Sem status search reads the name, the description and the tags, ignoring case`() =
        runTest {
            backend.route("GET", listPath) { fixture("task-list-empty") }
            backend.route("GET", "/api/tasks/reference", fixture("task-list-reference-text"))
            val viewModel = newViewModel()
            assertEquals(3, viewModel.settled().reference.size)

            expectReference(viewModel, "RELATÓRIO", listOf("ref-description"))
            expectReference(viewModel, "casa", listOf("ref-tag"))
            expectReference(viewModel, "inexistente", emptyList())
            expectReference(viewModel, "LÂMPADA", listOf("ref-tag"))
        }

    @Test
    fun `an empty search matches every card, and a match can come from any of name, description or tag`() {
        val base =
            card(
                newViewModelState(),
                "task-1",
            ).copy(name = "Pagar a conta", description = "Vence sexta", tags = listOf("Casa", "banco"))

        assertTrue(matches(base, ""))
        assertTrue(matches(base, "PAGAR"))
        assertTrue(matches(base, "sexta"))
        assertTrue(matches(base, "ban"))
        assertFalse(matches(base, "ausente"))
    }

    @Test
    fun `the list does not re-read on a timer - only a person's own action, a pull or coming back reads it`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            viewModel.settled()
            val before = reads()

            advanceTimeBy(60_000)
            runCurrent()

            assertEquals(before, reads())
        }

    @Test
    fun `a pull reads the list again, keeps it on screen and turns the flag on and off`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", listPath) {
                gate.pass()
                fixture("task-list-all")
            }
            val viewModel = newViewModel()
            val before = viewModel.settled()
            gate.close()

            viewModel.pull()

            assertTrue(viewModel.state.value.refreshing)
            awaitReads(2)
            assertEquals(before.cards, viewModel.state.value.cards)
            assertNull(viewModel.state.value.notice)
            gate.open()
            val after = viewModel.state.first { !it.refreshing }
            assertEquals(2, reads())
            assertEquals(setOf("actor"), lastRead().queryParameterNames)
            assertEquals(before.cards, after.cards)
            assertFalse(after.failed)
            assertNull(after.notice)
        }

    @Test
    fun `a pull keeps the current search and chips`() =
        runTest {
            backend.route("GET", listPath) { request ->
                if (request.requestUrl!!.queryParameter("q") == "contrato") fixture("task-list-contrato") else fixture("task-list-all")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.toggleFacet("priority", "urgent")
            viewModel.search("contrato")
            advanceTimeBy(250)
            runCurrent()
            viewModel.state.first { it.query == "contrato" && it.cards?.size == 1 }
            val before = reads()

            viewModel.pull()
            viewModel.state.first { !it.refreshing }

            assertEquals(before + 1, reads())
            assertEquals("contrato", lastRead().queryParameter("q"))
            assertEquals(
                1,
                viewModel.state.value.cards!!
                    .size,
            )
            assertEquals(mapOf("priority" to listOf("urgent")), viewModel.state.value.selection)
        }

    @Test
    fun `a second pull while one is in flight does nothing`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", listPath) {
                gate.pass()
                fixture("task-list-all")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            gate.close()

            viewModel.pull()
            viewModel.pull()
            awaitReads(2)
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(2, reads())
        }

    @Test
    fun `a failed pull keeps the list and says so, and the next read that works takes the notice away`() =
        runTest {
            var broken = false
            backend.route("GET", listPath) { if (broken) status(503) else fixture("task-list-all") }
            val viewModel = newViewModel()
            val before = viewModel.settled()
            broken = true

            viewModel.pull()
            val failed = viewModel.state.first { !it.refreshing }

            assertEquals(before.cards, failed.cards)
            assertFalse(failed.failed)
            assertEquals("Não foi possível atualizar as tarefas. Tente novamente.", failed.notice)

            broken = false
            viewModel.pull()
            val recovered = viewModel.state.first { !it.refreshing }

            assertNull(recovered.notice)
            assertEquals(before.cards, recovered.cards)
        }

    @Test
    fun `changing the search in the middle of a pull still ends the pull`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", listPath) { request ->
                gate.pass()
                if (request.requestUrl!!.queryParameter("q") == "contrato") fixture("task-list-contrato") else fixture("task-list-all")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            gate.close()

            viewModel.pull()
            viewModel.search("contrato")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(3)
            gate.open()
            val after = viewModel.state.first { !it.refreshing && it.cards?.size == 1 }

            assertEquals("contrato", after.query)
            assertFalse(after.refreshing)
        }

    @Test
    fun `a pull does nothing during the first read, and on the first read's error it tries again`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            var broken = true
            backend.route("GET", listPath) {
                gate.pass()
                if (broken) status(500) else fixture("task-list-all")
            }
            val viewModel = newViewModel()

            viewModel.pull()
            assertFalse(viewModel.state.value.refreshing)
            gate.open()
            assertTrue(viewModel.settled().failed)

            broken = false
            viewModel.pull()
            val recovered = viewModel.state.first { !it.refreshing }

            assertFalse(recovered.failed)
            assertTrue(recovered.cards!!.isNotEmpty())
        }
}
