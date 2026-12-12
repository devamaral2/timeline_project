package app.braid.mobile.ui.tasks

import app.braid.mobile.data.requests.DefaultAgentRequestRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.tasks.DefaultTaskRepository
import app.braid.mobile.data.tasks.TasksApi
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskDrawerKey
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.toNowLabel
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

/** A lista de Tarefas por status, pela rede: leitura, filtros, status pelo glifo e a releitura das tarefas de agente. */
@OptIn(ExperimentalCoroutinesApi::class)
class TasksViewModelTest {
    private val pipeline = Fixtures.json("task-list-rules").jsonObject
    private val patches = pipeline.getValue("patches").jsonObject
    private val now = Instant.parse(pipeline.getValue("now").jsonPrimitive.content)
    private val listPath = "/api/tasks/tracked"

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
            DefaultAgentRequestRepository(graph.apis.create(RequestsApi::class.java)),
            viewModes.repository,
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

    private fun card(
        state: TasksUiState,
        id: String,
    ): TaskCard = state.cards.orEmpty().first { it.id == id }

    private fun drawerIds(state: TasksUiState): Map<TaskDrawerKey, List<String>> =
        state.drawers.associate { drawer -> drawer.key to drawer.cards.map { it.id } }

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
    fun `it reads the tracked list with no filter and puts it in the web's four drawers`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            val query = lastRead()
            assertEquals(setOf<String>(), query.queryParameterNames)
            assertEquals(
                // Pessoa antes de agente em cada gaveta; o trabalho em andamento (task-3, task-4) não está na lista.
                mapOf(
                    TaskDrawerKey.Now to listOf("task-1", "task-2", "series-a-2", "series-a-4", "task-5"),
                    TaskDrawerKey.Continuous to listOf("task-13"),
                    TaskDrawerKey.Later to listOf("task-6", "task-7", "series-c-2"),
                    // task-10 é uma tarefa agendada que falhou: acabou, vai para Finalizadas.
                    TaskDrawerKey.Ended to listOf("task-8", "task-12", "series-b-2", "task-9", "task-10", "task-11"),
                ),
                drawerIds(state),
            )
            assertEquals(listOf("Para agora", "Contínuas", "Para depois", "Finalizadas"), state.drawers.map { it.title })
            assertEquals(false, state.failed)
            assertEquals(now, state.now)
        }

    @Test
    fun `a recurring series is one row, and the count is the tasks for now`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val state = newViewModel().settled()

            assertEquals(1, state.drawers.flatMap { it.cards }.count { it.name == "Meditar" })
            assertEquals(1, state.drawers.flatMap { it.cards }.count { it.name == "Academia" })
            // Para agora: duas tarefas da pessoa, as duas ocorrências de "Meditar" que ficam e a pergunta do agente.
            assertEquals(5, state.toNowCount)
            assertEquals("5 tarefas para agora", toNowLabel(state.toNowCount))
        }

    @Test
    fun `Para agora and Contínuas start open, the others closed, and every drawer opens and closes on a tap`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            val state = viewModel.settled()
            val byKey = state.drawers.associateBy { it.key }

            assertEquals(
                mapOf(
                    TaskDrawerKey.Now to true,
                    TaskDrawerKey.Continuous to true,
                    TaskDrawerKey.Later to false,
                    TaskDrawerKey.Ended to false,
                ),
                byKey.mapValues { (_, drawer) -> state.isExpanded(drawer) },
            )
            viewModel.toggleDrawer(TaskDrawerKey.Ended)
            assertTrue(viewModel.state.value.isExpanded(byKey.getValue(TaskDrawerKey.Ended)))
            viewModel.toggleDrawer(TaskDrawerKey.Ended)
            assertFalse(viewModel.state.value.isExpanded(byKey.getValue(TaskDrawerKey.Ended)))
            viewModel.toggleDrawer(TaskDrawerKey.Now)
            assertFalse(viewModel.state.value.isExpanded(byKey.getValue(TaskDrawerKey.Now)))
            viewModel.toggleDrawer(TaskDrawerKey.Now)
            assertTrue(viewModel.state.value.isExpanded(byKey.getValue(TaskDrawerKey.Now)))
        }

    @Test
    fun `no task in progress is in the list, and only agent work leaves the empty state quiet`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val state = newViewModel().settled()

            assertTrue(state.cards.orEmpty().any { it.id == "task-3" })
            assertTrue(state.drawers.flatMap { it.cards }.none { it.id == "task-3" || it.id == "task-4" })
            assertFalse(state.tree.roots.any { it.id == "task-3" || it.id == "task-4" })
            assertTrue(state.onlyAgentWork)
        }

    @Test
    fun `the executor choice goes as the actor filter and a change re-reads the list`() =
        runTest {
            backend.route("GET", listPath) { request ->
                when (request.requestUrl!!.queryParameter("actor")) {
                    "agent" -> fixture("task-list-agents")
                    "human" -> fixture("task-list-human")
                    else -> fixture("task-list-all")
                }
            }
            val viewModel = newViewModel()
            viewModel.settled()
            assertNull(lastRead().queryParameter("actor"))

            viewModes.repository.select(ViewMode.Agent)
            val agents =
                viewModel.state.first {
                    it.viewMode == ViewMode.Agent &&
                        it.cards?.all { card -> card.actor.code == "agent" } == true
                }

            assertEquals("agent", lastRead().queryParameter("actor"))
            assertTrue(agents.cards!!.isNotEmpty())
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

            assertEquals(setOf("q"), lastRead().queryParameterNames)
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
    fun `clearing the filters drops chips and search but not the executor`() =
        runTest {
            backend.route("GET", listPath) { request ->
                if (request.requestUrl!!.queryParameter("actor") == "human") fixture("task-list-human") else fixture("task-list-all")
            }
            viewModes.repository.select(ViewMode.Human)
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

            assertEquals(ViewMode.Human, cleared.viewMode)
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

            assertTrue(empty.drawers.isEmpty())
            assertFalse(empty.onlyAgentWork)
            assertEquals(0, empty.activeFilters)

            viewModel.toggleFacet("tag", "casa")
            val filtered = viewModel.state.value
            assertTrue(filtered.drawers.isEmpty())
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
    fun `the glyph of a person task opens the picker, whatever its status, and an agent task does not`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            val state = viewModel.settled()

            viewModel.openStatusPicker(card(state, "task-8"))
            assertEquals(
                "task-8",
                viewModel.state.value.statusPicker
                    ?.id,
            )
            viewModel.dismissStatusPicker()
            assertNull(viewModel.state.value.statusPicker)
            viewModel.openStatusPicker(card(state, "task-1"))
            assertEquals(
                "task-1",
                viewModel.state.value.statusPicker
                    ?.id,
            )
            viewModel.dismissStatusPicker()

            viewModel.openStatusPicker(card(state, "task-3"))
            assertNull(viewModel.state.value.statusPicker)
            assertTrue(backend.requestsTo("PATCH", "/api/tasks/task-1").isEmpty())
        }

    @Test
    fun `choosing a status sends the revision that was read and the row changes drawer with the re-read`() =
        runTest {
            var saved = false
            backend.route("GET", listPath) { if (saved) fixture("task-list-after-doing") else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                saved = true
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel()
            viewModel.openStatusPicker(card(viewModel.settled(), "task-1"))

            viewModel.chooseStatus(TaskStatus.Doing)
            assertNull(viewModel.state.value.statusPicker)
            val after = viewModel.state.first { card(it, "task-1").status == TaskStatus.Doing && !it.saving }

            assertEquals(patches.getValue("doing").jsonObject, patchBody("/api/tasks/task-1"))
            assertEquals(4, card(after, "task-1").revision)
            assertEquals(listOf("task-1", "task-2", "series-a-2", "series-a-4", "task-5"), drawerIds(after).getValue(TaskDrawerKey.Now))
            assertNull(after.notice)
        }

    @Test
    fun `finishing sends finishedAt with the current instant, and leaving done sends null`() =
        runTest {
            var saved = false
            backend.route("GET", listPath) { if (saved) fixture("task-list-after-done") else fixture("task-list-all") }
            backend.route("PATCH", "/api/tasks/task-1") {
                saved = true
                MockResponse().setResponseCode(204)
            }
            backend.route("PATCH", "/api/tasks/task-8", MockResponse().setResponseCode(204))
            val viewModel = newViewModel(at = Instant.parse(patches.getValue("now").jsonPrimitive.content))
            val loaded = viewModel.settled()

            viewModel.openStatusPicker(card(loaded, "task-1"))
            viewModel.chooseStatus(TaskStatus.Done)
            val finished = viewModel.state.first { card(it, "task-1").status == TaskStatus.Done && !it.saving }
            assertTrue("task-1" in drawerIds(finished).getValue(TaskDrawerKey.Ended))
            assertFalse("task-1" in drawerIds(finished).getValue(TaskDrawerKey.Now))
            val finish = patchBody("/api/tasks/task-1")
            assertEquals("done", finish["status"]?.jsonPrimitive?.content)
            assertEquals("2026-09-14T15:30:45.123Z", finish["finishedAt"]?.jsonPrimitive?.content)

            viewModel.openStatusPicker(card(loaded, "task-8"))
            viewModel.chooseStatus(TaskStatus.Todo)
            viewModel.state.first { !it.saving && backend.requestsTo("PATCH", "/api/tasks/task-8").isNotEmpty() }
            assertEquals(patches.getValue("reopen").jsonObject, patchBody("/api/tasks/task-8"))
            assertTrue(patchBody("/api/tasks/task-8").containsKey("finishedAt"))
        }

    @Test
    fun `picking the status the task already has only closes the picker`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            viewModel.openStatusPicker(card(viewModel.settled(), "task-1"))

            viewModel.chooseStatus(TaskStatus.Todo)

            assertNull(viewModel.state.value.statusPicker)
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
            viewModel.openStatusPicker(card(viewModel.settled(), "task-1"))

            viewModel.chooseStatus(TaskStatus.Doing)
            val after = viewModel.state.first { card(it, "task-1").status == TaskStatus.Cancel && it.notice != null && !it.saving }

            assertEquals("Esta tarefa mudou em outro lugar. Carregamos a lista atual; confira e tente de novo.", after.notice)
            assertEquals(9, card(after, "task-1").revision)
        }

    @Test
    fun `a refused change warns without re-reading, and the next pick clears the warning`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            backend.route("PATCH", "/api/tasks/task-1", status(500), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            viewModel.openStatusPicker(card(viewModel.settled(), "task-1"))

            viewModel.chooseStatus(TaskStatus.Cancel)
            val failed = viewModel.state.first { it.notice != null && !it.saving }

            assertEquals("Não foi possível trocar o status. Tente novamente.", failed.notice)
            assertEquals(1, reads())
            assertEquals(TaskStatus.Todo, card(failed, "task-1").status)

            viewModel.openStatusPicker(card(failed, "task-1"))
            viewModel.chooseStatus(TaskStatus.Cancel)
            assertNull(viewModel.state.value.notice)
        }

    @Test
    fun `with an agent task open the list re-reads every 3 seconds in silence, only while visible`() =
        runTest {
            backend.route("GET", listPath, fixture("task-list-all"))
            val viewModel = newViewModel()
            viewModel.settled()
            val before = reads()

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads())

            viewModel.setVisible(true)
            advanceTimeBy(2_999)
            runCurrent()
            assertEquals(before, reads())
            advanceTimeBy(1)
            runCurrent()
            awaitReads(before + 1)
            val state = viewModel.state.first { it.cards != null }

            assertFalse(state.failed)
            assertEquals(TaskStatus.Running, card(state, "task-3").status)

            viewModel.setVisible(false)
            val whenLeft = reads()
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(whenLeft, reads())
        }

    @Test
    fun `it stops re-reading when no agent task is left open`() =
        runTest {
            var finished = false
            backend.route("GET", listPath) { if (finished) fixture("task-list-agents-finished") else fixture("task-list-all") }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.settled()
            finished = true

            advanceTimeBy(3_000)
            runCurrent()
            val state = viewModel.state.first { card(it, "task-3").status == TaskStatus.Completed }
            val readsNow = reads()
            advanceTimeBy(60_000)
            runCurrent()

            assertEquals(TaskStatus.Completed, card(state, "task-3").status)
            assertEquals(readsNow, reads())
        }

    @Test
    fun `a scheduled task waiting for its time re-reads every 30 seconds, and every 3 while it runs`() =
        runTest {
            var running = false
            backend.route("GET", listPath) {
                fixture(if (running) "task-list-scheduled-running" else "task-list-scheduled-waiting")
            }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.settled()
            val before = reads()
            running = true

            advanceTimeBy(29_999)
            runCurrent()
            // Espera de verdade, sem andar o relógio virtual: uma leitura disparada antes já teria chegado ao servidor.
            Thread.sleep(200)
            assertEquals(before, reads())
            advanceTimeBy(1)
            runCurrent()
            viewModel.state.first { card(it, "task-cron").status == TaskStatus.Running }
            val whenRunning = reads()
            running = false

            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(whenRunning + 1)
        }

    @Test
    fun `a re-read that fails keeps the list and says nothing`() =
        runTest {
            var broken = false
            backend.route("GET", listPath) { if (broken) status(503) else fixture("task-list-all") }
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.settled()
            val before = reads()
            broken = true

            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(before + 1)
            withContext(Dispatchers.Default) { delay(100) }
            val state = viewModel.state.value

            assertFalse(state.failed)
            assertNull(state.notice)
            assertEquals(TaskStatus.Running, card(state, "task-3").status)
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
            assertEquals(setOf<String>(), lastRead().queryParameterNames)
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
