package app.braid.mobile.ui.scheduled

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.domain.task.ScheduleMode
import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.scheduledRunAttemptLabel
import app.braid.mobile.domain.task.scheduledTaskStatusName
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.timeline.scheduleLabel
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.RequestGate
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
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicInteger

/** O detalhe da tarefa agendada pela rede: o agendamento, o histórico, "Executar agora" e a releitura a cada 3 s. */
@OptIn(ExperimentalCoroutinesApi::class)
class ScheduledTaskViewModelTest {
    private val schedulePath = "/api/requests/scheduled/task-cron"
    private val runsPath = "/api/requests/scheduled/task-cron/runs"
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ScheduledTaskViewModel>()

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

    private fun serve(schedule: String = "scheduled-task") {
        backend.route("GET", schedulePath, fixture(schedule))
    }

    private suspend fun newViewModel(): ScheduledTaskViewModel {
        graph.sessionRepository.restore()
        return ScheduledTaskViewModel(
            SavedStateHandle(mapOf("scheduleId" to "task-cron")),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            AppClock { now },
        ).also(created::add)
    }

    private suspend fun ScheduledTaskViewModel.until(condition: (ScheduledTaskUiState.Content) -> Boolean): ScheduledTaskUiState.Content =
        state.first { it is ScheduledTaskUiState.Content && condition(it) } as ScheduledTaskUiState.Content

    private suspend fun ScheduledTaskViewModel.loaded() = until { true }

    private fun reads(path: String): Int = backend.requestsTo("GET", path).size

    private fun runKeys(): List<String?> = backend.requestsTo("POST", runsPath).map { it.getHeader("Idempotency-Key") }

    /** Espera o servidor de teste receber [count] leituras de [path], em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitReads(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (reads(path) < count) delay(5) }
    }

    private fun accepted() = fixture("scheduled-run-started", code = 202)

    @Test
    fun `it shows the rule, the next three runs and the history in the order the API sends`() =
        runTest {
            serve()

            val content = newViewModel().loaded()

            assertEquals("Resumo da manhã", content.name)
            assertEquals("task-cron", content.id)
            assertEquals(TaskStatus.Queued, content.status)
            assertEquals("Todo dia · 07:00", scheduleLabel(checkNotNull(content.scheduled.schedule)))
            assertEquals(
                listOf("2026-09-15T10:00:00Z", "2026-09-16T10:00:00Z", "2026-09-17T10:00:00Z").map(Instant::parse),
                content.nextRuns,
            )
            assertEquals(listOf("run-new", "run-nostart", "run-failed"), content.runs.map { it.id })
            assertEquals(
                listOf("Tentativa 2 de 4", "Tentativa 1 de 4", "Tentativa 1 de 4"),
                content.runs.map { scheduledRunAttemptLabel(it.attempt) },
            )
            assertFalse(content.busy)
        }

    @Test
    fun `a one-time task waiting for a new attempt has no next time and is still re-read`() =
        runTest {
            serve("scheduled-task-retrying")
            val viewModel = newViewModel()
            assertNull(viewModel.loaded().scheduled?.nextRunAt)
            val before = reads(schedulePath)

            viewModel.setVisible(true)
            advanceTimeBy(30_000)
            runCurrent()

            awaitReads(schedulePath, before + 1)
        }

    @Test
    fun `a scheduled task that does not exist is not found`() =
        runTest {
            backend.route("GET", schedulePath, status(404))

            newViewModel().state.first { it == ScheduledTaskUiState.Missing }
        }

    @Test
    fun `a scheduled task that does not load can be tried again`() =
        runTest {
            backend.route("GET", schedulePath, status(500), fixture("scheduled-task"))
            val viewModel = newViewModel()
            viewModel.state.first { it == ScheduledTaskUiState.Failed }

            viewModel.retry()

            assertEquals("task-cron", viewModel.loaded().id)
        }

    @Test
    fun `a scheduled task that was deleted elsewhere is not found on the next read`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()
            backend.route("GET", schedulePath, status(404))

            viewModel.pull()

            viewModel.state.first { it == ScheduledTaskUiState.Missing }
        }

    @Test
    fun `run now posts with a key and no body, stays disabled and then shows the open run`() =
        runTest {
            serve()
            val gate = RequestGate()
            backend.route("POST", runsPath) {
                gate.pass()
                accepted()
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            backend.route("GET", schedulePath, fixture("scheduled-task-running"))
            gate.close()

            viewModel.runNow()
            val starting = viewModel.until { it.starting }
            assertTrue(starting.busy)
            viewModel.runNow()
            gate.open()
            val content = viewModel.until { !it.starting }

            assertEquals(TaskStatus.Running, content.status)
            assertTrue(content.busy)
            assertNull(content.runError)
            assertEquals("run-open", content.runs.first().id)
            val post = backend.requestsTo("POST", runsPath).single()
            assertEquals(0L, post.bodySize)
            assertFalse(post.getHeader("Idempotency-Key").isNullOrEmpty())
        }

    @Test
    fun `with an open run the button is off and nothing is posted`() =
        runTest {
            serve("scheduled-task-running")
            val viewModel = newViewModel()
            assertTrue(viewModel.loaded().busy)

            viewModel.runNow()

            assertTrue(runKeys().isEmpty())
        }

    @Test
    fun `a run already open is a notice, re-reads the task and the next attempt has a new key`() =
        runTest {
            serve()
            backend.route("POST", runsPath, status(409), accepted())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.runNow()
            val refused = viewModel.until { !it.starting && it.runError != null }

            assertEquals("Já há uma execução em andamento.", refused.runError)
            assertEquals(before + 1, reads(schedulePath))

            viewModel.runNow()
            viewModel.until { !it.starting && it.runError == null }

            val (first, second) = runKeys()
            assertNotEquals(first, second)
        }

    @Test
    fun `too many requests under way refuse the run with the text of the server and no shortcut`() =
        runTest {
            serve()
            backend.route("POST", runsPath, fixture("open-run-limit-refusal", 429))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.runNow()
            val refused = viewModel.until { !it.starting && it.runError != null }

            assertEquals(
                Fixtures
                    .json("open-run-limit-refusal")
                    .jsonObject
                    .getValue("error")
                    .jsonPrimitive.content,
                refused.runError,
            )
            assertFalse(refused.freeRefused)
        }

    @Test
    fun `the end of the free usage shows the text of the server with the shortcut, and the next attempt has a new key`() =
        runTest {
            serve()
            backend.route("POST", runsPath, fixture("free-limit-refusal", 403), accepted())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.runNow()
            val refused = viewModel.until { !it.starting && it.runError != null }

            assertEquals(
                Fixtures
                    .json("free-limit-refusal")
                    .jsonObject
                    .getValue("error")
                    .jsonPrimitive.content,
                refused.runError,
            )
            assertTrue(refused.freeRefused)
            assertEquals("nothing was started, nothing to re-read", before, reads(schedulePath))

            // Depois de salvar uma chave, a nova tentativa abre um pedido novo: a recusa foi uma resposta, não uma falha.
            viewModel.runNow()
            val started = viewModel.until { !it.starting && it.runError == null }
            assertFalse(started.freeRefused)
            val (first, second) = runKeys()
            assertNotEquals(first, second)
        }

    @Test
    fun `a model only the administrator uses is refused with the text of the server and the shortcut`() =
        runTest {
            serve()
            backend.route("POST", runsPath, fixture("admin-only-model-refusal", 403))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.runNow()
            val refused = viewModel.until { !it.starting && it.runError != null }

            assertEquals(
                Fixtures
                    .json("admin-only-model-refusal")
                    .jsonObject
                    .getValue("error")
                    .jsonPrimitive.content,
                refused.runError,
            )
            assertTrue(refused.freeRefused)
        }

    @Test
    fun `a 403 that is not about the free usage is the usual failure, without the shortcut`() =
        runTest {
            serve()
            backend.route("POST", runsPath, status(403))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.runNow()
            val failed = viewModel.until { !it.starting && it.runError != null }

            assertEquals("Não foi possível executar agora. Tente de novo.", failed.runError)
            assertFalse(failed.freeRefused)
        }

    @Test
    fun `a failure keeps the key for the retry, and each answer gets a new one`() =
        runTest {
            serve()
            backend.route("POST", runsPath, status(500), accepted())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.runNow()
            val failed = viewModel.until { !it.starting && it.runError != null }

            assertEquals("Não foi possível executar agora. Tente de novo.", failed.runError)
            assertEquals("nothing was started, nothing to re-read", before, reads(schedulePath))

            viewModel.runNow()
            viewModel.until { !it.starting && it.runError == null }
            viewModel.runNow()
            viewModel.until { !it.starting }
            withContext(Dispatchers.Default) { withTimeout(5_000) { while (runKeys().size < 3) delay(5) } }

            val (first, retry, next) = runKeys()
            assertEquals(first, retry)
            assertNotEquals(retry, next)
        }

    @Test
    fun `waiting for the scheduled time, it re-reads every 30 seconds and only while visible`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads(schedulePath))

            viewModel.setVisible(true)
            advanceTimeBy(29_999)
            runCurrent()
            assertEquals(before, reads(schedulePath))
            advanceTimeBy(1)
            runCurrent()
            awaitReads(schedulePath, before + 1)
        }

    @Test
    fun `a one-time task that ended is not re-read`() =
        runTest {
            serve("scheduled-task-ended")
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()
            val before = reads(schedulePath)

            advanceTimeBy(120_000)
            runCurrent()

            assertEquals(before, reads(schedulePath))
        }

    @Test
    fun `it re-reads every 3 seconds while a run is open and the screen is visible, and slows down when it ends`() =
        runTest {
            serve("scheduled-task-running")
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads(schedulePath))

            viewModel.setVisible(true)
            backend.route("GET", schedulePath, fixture("scheduled-task"))
            advanceTimeBy(3_000)
            runCurrent()
            val ended = viewModel.until { !it.busy }
            val after = reads(schedulePath)
            advanceTimeBy(3_000)
            runCurrent()

            assertEquals(TaskStatus.Queued, ended.status)
            assertEquals(after, reads(schedulePath))
        }

    @Test
    fun `coming back to the screen reads the schedule again`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.setVisible(false)
            backend.route("GET", schedulePath, fixture("scheduled-task-new"))
            viewModel.setVisible(true)
            val content = viewModel.until { it.status == TaskStatus.Preparing }

            assertTrue(content.runs.isEmpty())
            // O relógio virtual anda enquanto a E/S responde: pode ter havido também uma releitura da espera.
            assertTrue(reads(schedulePath) >= before + 1)
        }

    private fun deletes() = backend.requestsTo("DELETE", schedulePath).size

    private fun puts() = backend.requestsTo("PUT", schedulePath)

    private fun noContent() = MockResponse().setResponseCode(204)

    @Test
    fun `deleting asks first, and giving up deletes nothing`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            assertTrue(viewModel.until { true }.delete.open)
            viewModel.dismissDelete()

            assertFalse(viewModel.until { true }.delete.open)
            assertEquals(0, deletes())
        }

    @Test
    fun `confirming deletes the scheduled task and leaves the detail`() =
        runTest {
            serve()
            backend.route("DELETE", schedulePath, noContent())
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            viewModel.confirmDelete()
            viewModel.until { it.deleted }

            assertEquals(1, deletes())
        }

    @Test
    fun `a task already deleted elsewhere only offers going back`() =
        runTest {
            serve()
            backend.route("DELETE", schedulePath, status(404))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            viewModel.confirmDelete()
            val content = viewModel.until { it.delete.gone }

            assertEquals("Esta tarefa já não existe. Ela foi apagada em outro lugar.", content.delete.error)
            assertFalse(content.deleted)
        }

    @Test
    fun `a delete that fails keeps the task and says so`() =
        runTest {
            serve()
            backend.route("DELETE", schedulePath, status(500))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.askDelete()
            viewModel.confirmDelete()
            val content = viewModel.until { it.delete.error != null }

            assertEquals("Não foi possível excluir a tarefa agendada. Tente novamente.", content.delete.error)
            assertFalse(content.delete.running)
            assertFalse(content.deleted)
        }

    @Test
    fun `the schedule changes in place and saving sends only the schedule`() =
        runTest {
            serve()
            backend.route("PUT", schedulePath, noContent())
            val viewModel = newViewModel()
            viewModel.loaded()
            val before = reads(schedulePath)

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            val editing = viewModel.until { it.edit?.draft?.time == "08:30" }
            assertEquals("Todo dia · 08:30", scheduleLabel(checkNotNull(editing.shownSchedule)))
            viewModel.saveSchedule()
            viewModel.until { it.edit == null }

            val sent =
                Json
                    .parseToJsonElement(
                        puts()
                            .single()
                            .body
                            .clone()
                            .readUtf8(),
                    ).jsonObject
            assertEquals("name, instruction and project stay as the API has them", setOf("schedule"), sent.keys)
            val schedule = sent.getValue("schedule").jsonObject
            assertEquals("08:30", schedule.getValue("time").jsonPrimitive.content)
            assertEquals(TimeZone.getDefault().id, schedule.getValue("timeZone").jsonPrimitive.content)
            assertEquals("the new next time is read", before + 1, reads(schedulePath))
        }

    @Test
    fun `a field changed while the schedule is being saved is not accepted`() =
        runTest {
            serve()
            val gate = RequestGate()
            backend.route("PUT", schedulePath) {
                gate.pass()
                noContent()
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            gate.close()

            viewModel.saveSchedule()
            viewModel.until { it.edit?.saving == true }
            viewModel.changeSchedule { it.copy(time = "09:00") }

            assertEquals(
                "08:30",
                viewModel
                    .until { true }
                    .edit
                    ?.draft
                    ?.time,
            )
            gate.open()
            viewModel.until { it.edit == null }
        }

    /** A de uma vez que já rodou: nada nela se relê sozinho. */
    private fun serveEnded(vararg reads: MockResponse) {
        backend.route("GET", schedulePath, *reads)
    }

    @Test
    fun `a re-read that fails after running now is tried again, without running again`() =
        runTest {
            serveEnded(fixture("scheduled-task-ended"), status(500), fixture("scheduled-task-running"))
            backend.route("POST", runsPath, accepted())
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()

            viewModel.runNow()
            val behind = viewModel.until { !it.starting }
            assertEquals(SCHEDULE_OUTDATED_TEXT, behind.outdatedNotice)
            advanceTimeBy(3_000)
            runCurrent()

            awaitReads(schedulePath, 3)
            val content = viewModel.until { it.status == TaskStatus.Running }
            assertNull(content.outdatedNotice)
            assertEquals(1, runKeys().size)
        }

    @Test
    fun `a re-read that fails after saving the schedule is tried again, without saving again`() =
        runTest {
            serveEnded(fixture("scheduled-task-ended"), status(500), fixture("scheduled-task"))
            backend.route("PUT", schedulePath, noContent())
            val viewModel = newViewModel()
            viewModel.setVisible(true)
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(date = "2026-09-20") }
            viewModel.saveSchedule()
            assertEquals(SCHEDULE_OUTDATED_TEXT, viewModel.until { it.edit == null }.outdatedNotice)
            advanceTimeBy(3_000)
            runCurrent()

            awaitReads(schedulePath, 3)
            assertNull(viewModel.until { it.status == TaskStatus.Queued }.outdatedNotice)
            assertEquals(1, puts().size)
        }

    /** Uma leitura (ao voltar à tela) só responde [late] depois de outra, mais nova (a do "Executar agora"), já estar na tela. */
    private suspend fun assertLateReadIsDropped(late: MockResponse) {
        val gate = RequestGate().apply { close() }
        val calls = AtomicInteger()
        backend.route("GET", schedulePath) {
            when (calls.incrementAndGet()) {
                1 -> fixture("scheduled-task-ended")
                2 -> {
                    gate.pass()
                    late
                }
                else -> fixture("scheduled-task-running")
            }
        }
        backend.route("POST", runsPath, accepted())
        val viewModel = newViewModel()
        viewModel.loaded()
        viewModel.setVisible(true)
        viewModel.setVisible(false)
        viewModel.setVisible(true)
        awaitReads(schedulePath, 2)
        viewModel.runNow()
        val newer = viewModel.until { !it.starting && it.status == TaskStatus.Running }

        gate.open()
        val changed =
            withContext(Dispatchers.Default) {
                withTimeoutOrNull(1_000) { viewModel.state.first { it != newer } }
            }

        assertNull(changed)
    }

    @Test
    fun `an older read that answers after a newer one does not replace it`() =
        runTest { assertLateReadIsDropped(fixture("scheduled-task-ended")) }

    @Test
    fun `an older failure that arrives after a newer read does not clear it`() = runTest { assertLateReadIsDropped(status(404)) }

    @Test
    fun `saving a schedule that did not change closes the editor without a request`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            viewModel.changeSchedule { it.copy(time = "07:00") }
            viewModel.saveSchedule()

            assertNull(viewModel.until { true }.edit)
            assertTrue(puts().isEmpty())
        }

    @Test
    fun `a schedule that cannot be saved says why, promises no run and is not sent`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(mode = ScheduleMode.Cron, expression = "*/5 * * * *") }
            viewModel.saveSchedule()
            val content = viewModel.until { true }

            assertEquals("Deixe pelo menos 15 minutos entre uma execução e outra.", content.editProblem)
            assertTrue(content.nextRuns.isEmpty())
            assertTrue(puts().isEmpty())

            viewModel.cancelScheduleEdit()
            assertEquals(3, viewModel.until { it.edit == null }.nextRuns.size)
        }

    @Test
    fun `a refused save keeps the editor open with the web's sentence`() =
        runTest {
            serve()
            backend.route("PUT", schedulePath, fixture("scheduled-limit-conflict", code = 409))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.editSchedule()
            viewModel.changeSchedule { it.copy(time = "08:30") }
            viewModel.saveSchedule()
            val content = viewModel.until { it.edit?.failure != null }

            assertEquals("Você já tem 20 tarefas agendadas ativas, o máximo permitido.", content.edit?.failure)
            assertEquals("08:30", content.edit?.draft?.time)
            assertFalse(checkNotNull(content.edit).saving)
        }

    @Test
    fun `a pull that fails keeps the screen and says so, and the next good one clears the notice`() =
        runTest {
            serve()
            val viewModel = newViewModel()
            viewModel.loaded()
            backend.route("GET", schedulePath, status(500))

            viewModel.pull()
            val failed = viewModel.until { !it.refreshing && it.pullNotice != null }

            assertEquals(SCHEDULED_PULL_FAILED_TEXT, failed.pullNotice)
            assertEquals(3, failed.runs.size)

            backend.route("GET", schedulePath, fixture("scheduled-task-new"))
            viewModel.pull()
            val content = viewModel.until { !it.refreshing && it.runs.isEmpty() }

            assertNull(content.pullNotice)
        }

    private val activationPath = "/api/requests/scheduled/task-cron/activation"

    @Test
    fun `a task an agent created waits for the activation, with no next run to promise`() =
        runTest {
            serve("scheduled-task-awaiting")

            val content = newViewModel().loaded()

            assertEquals(TaskStatus.AwaitingActivation, content.status)
            assertEquals("Aguardando sua ativação", scheduledTaskStatusName(content.status))
            assertTrue(content.awaitingActivation)
            assertEquals(emptyList<Instant>(), content.nextRuns)
            // "Executar agora" continua: roda uma vez, sem ativar.
            assertFalse(content.busy)
            // Ativada em outro lugar, a tela nota na releitura sem pressa.
            assertTrue(content.awaitsSchedule)
        }

    @Test
    fun `a run now on a waiting task shows as running and the task keeps waiting`() =
        runTest {
            serve("scheduled-task-awaiting-running")

            val content = newViewModel().loaded()

            assertTrue(content.awaitingActivation)
            assertTrue(content.busy)
            assertFalse(content.awaitsSchedule)
        }

    @Test
    fun `activating sends the activation once, without a body, and reads the task again`() =
        runTest {
            backend.route("GET", schedulePath, fixture("scheduled-task-awaiting"), fixture("scheduled-task"))
            backend.route("POST", activationPath, status(204))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.activate()
            viewModel.activate()
            val active = viewModel.until { !it.awaitingActivation && !it.activating }

            assertEquals(TaskStatus.Queued, active.status)
            assertEquals(3, active.nextRuns.size)
            assertNull(active.activationError)
            assertEquals(0L, backend.requestsTo("POST", activationPath).single().bodySize)
        }

    @Test
    fun `each refusal of an activation shows the web's sentence and the task keeps waiting`() =
        runTest {
            val cases =
                Fixtures
                    .json("scheduled-failures")
                    .jsonObject
                    .getValue("cases")
                    .jsonArray
                    .map { it.jsonObject }
            for (case in cases) {
                val code = case.getValue("status").jsonPrimitive.int
                serve("scheduled-task-awaiting")
                backend.route(
                    "POST",
                    activationPath,
                    when {
                        case.getValue("code") !is JsonNull -> fixture("scheduled-limit-conflict", code)
                        code == 409 -> fixture("scheduled-pending-conflict", code)
                        else -> status(code)
                    },
                )
                val viewModel = newViewModel()
                viewModel.loaded()

                viewModel.activate()
                val refused = viewModel.until { it.activationError != null }

                val name = case.getValue("name").jsonPrimitive.content
                assertEquals(name, case.getValue("activate").jsonPrimitive.content, refused.activationError)
                assertTrue(name, refused.awaitingActivation)
                assertFalse(name, refused.activating)
            }
        }
}
