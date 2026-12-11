package app.braid.mobile.ui.taskedit

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.DefaultTaskDetailRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.tasks.TaskDetailApi
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.task.AgentOption
import app.braid.mobile.domain.task.ScheduleFrequency
import app.braid.mobile.domain.task.ScheduleMode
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
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.TimeZone

/** Criar e editar a tarefa agendada pela rede: o corpo, a chave, o fuso e a frase de cada recusa. */
@OptIn(ExperimentalCoroutinesApi::class)
class ScheduledTaskFormViewModelTest {
    private val createPath = "/api/requests/scheduled"
    private val agentsPath = "/api/requests/agents"
    private val taskPath = "/api/tasks/task-cron"
    private val updatePath = "/api/requests/scheduled/task-cron"
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")
    private val deviceZone: TimeZone = TimeZone.getDefault()
    private var time = now

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ScheduledTaskFormViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        TimeZone.setDefault(TimeZone.getTimeZone("America/Sao_Paulo"))
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", userId = "user-7", email = "a@b.c", name = "Ana")
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        TimeZone.setDefault(deviceZone)
        Dispatchers.resetMain()
    }

    private suspend fun newViewModel(taskId: String? = null): ScheduledTaskFormViewModel {
        graph.sessionRepository.restore()
        return ScheduledTaskFormViewModel(
            SavedStateHandle(if (taskId == null) emptyMap() else mapOf("taskId" to taskId)),
            DefaultTaskDetailRepository(graph.apis.create(TaskDetailApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            DefaultProjectRepository(graph.apis.create(ProjectsApi::class.java)),
            AppClock { time },
        ).also(created::add)
    }

    private suspend fun ScheduledTaskFormViewModel.until(condition: (ScheduledFormUiState.Form) -> Boolean): ScheduledFormUiState.Form =
        state.first { it is ScheduledFormUiState.Form && condition(it) } as ScheduledFormUiState.Form

    private val ScheduledTaskFormViewModel.current: ScheduledFormUiState.Form get() = state.value as ScheduledFormUiState.Form

    private suspend fun ScheduledTaskFormViewModel.saveAndSettle(): ScheduledFormUiState.Form {
        save()
        return until { !it.saving && (it.done || it.failure != null) }
    }

    private fun serveCreated() = backend.route("POST", createPath, fixture("scheduled-task-created", code = 201))

    private fun serveEdit(task: String = "task-detail-scheduled") {
        backend.route("GET", taskPath, fixture(task))
        backend.route("PUT", updatePath, MockResponse().setResponseCode(204))
    }

    private fun body(request: RecordedRequest): JsonElement = Json.parseToJsonElement(request.body.clone().readUtf8())

    private fun posts() = backend.requestsTo("POST", createPath)

    private fun puts() = backend.requestsTo("PUT", updatePath)

    private suspend fun filled(): ScheduledTaskFormViewModel =
        newViewModel().apply {
            changeName("  Revisão da sexta ")
            changeDescription(" Revise o que ficou aberto na semana. ")
        }

    @Test
    fun `a new scheduled task opens with the default rule in the device zone and the next three runs`() =
        runTest {
            val form = newViewModel().until { true }

            assertNull(form.taskId)
            assertEquals("Todo dia · 07:00", scheduleLabel(form.schedule))
            assertEquals("America/Sao_Paulo", form.schedule.timeZone)
            assertEquals(
                listOf("2026-09-15T10:00:00Z", "2026-09-16T10:00:00Z", "2026-09-17T10:00:00Z").map(Instant::parse),
                form.nextRuns,
            )
            assertNull(form.problem)
        }

    @Test
    fun `saving posts name, instruction and schedule with a key, and leaves`() =
        runTest {
            serveCreated()

            filled().saveAndSettle().also { assertTrue(it.done) }

            val post = posts().single()
            assertEquals(Fixtures.json("scheduled-task-create-body"), body(post))
            assertTrue(!post.getHeader("Idempotency-Key").isNullOrEmpty())
        }

    @Test
    fun `without a name or an instruction each field says why and nothing is sent`() =
        runTest {
            serveCreated()
            val viewModel = newViewModel()
            viewModel.changeName("   ")

            viewModel.save()

            assertEquals("Dê um nome à tarefa agendada.", viewModel.current.nameError)
            assertEquals("Escreva a instrução para a IA.", viewModel.current.descriptionError)
            assertTrue(posts().isEmpty())
        }

    @Test
    fun `a schedule that cannot be saved says why, promises no run and nothing is sent`() =
        runTest {
            serveCreated()
            val viewModel = filled()

            viewModel.changeSchedule { it.copy(frequency = ScheduleFrequency.Weekly, weekdays = 0) }
            viewModel.save()

            assertEquals("Escolha um dia da semana.", viewModel.current.problem)
            assertTrue(viewModel.current.nextRuns.isEmpty())
            assertTrue(posts().isEmpty())
        }

    @Test
    fun `what was typed in the task form comes along, with the chosen project`() =
        runTest {
            serveCreated()
            val viewModel = newViewModel()
            val project = Project.Personal.copy(id = "project-skills", name = "agent-skills", personal = false)

            viewModel.start(NewTaskCarry("Revisão", "Revise.", project))
            viewModel.saveAndSettle()

            val sent = body(posts().single()).jsonObject
            assertEquals("Revisão", sent.getValue("name").jsonPrimitive.content)
            assertEquals("Revise.", sent.getValue("description").jsonPrimitive.content)
            assertEquals("project-skills", sent.getValue("projectId").jsonPrimitive.content)
        }

    @Test
    fun `the same input keeps the key for the retry, and a changed one gets another`() =
        runTest {
            backend.route("POST", createPath, status(500), status(500), fixture("scheduled-task-created", code = 201))
            val viewModel = filled()

            viewModel.saveAndSettle()
            viewModel.saveAndSettle()
            viewModel.changeName("Outro nome")
            viewModel.saveAndSettle()

            val (first, retry, changed) = posts().map { it.getHeader("Idempotency-Key") }
            assertEquals(first, retry)
            assertNotEquals(retry, changed)
        }

    @Test
    fun `starting over while it is being created keeps the draft being sent, and creates once`() =
        runTest {
            val gate = RequestGate()
            backend.route("POST", createPath) {
                gate.pass()
                fixture("scheduled-task-created", code = 201)
            }
            val viewModel = filled()
            gate.close()

            viewModel.save()
            viewModel.start(NewTaskCarry("Outra", "Outra instrução.", null))

            assertEquals("  Revisão da sexta ", viewModel.current.name)
            assertTrue(viewModel.current.saving)
            gate.open()
            viewModel.until { it.done }
            assertEquals(1, posts().size)
        }

    @Test
    fun `the same creation goes again after its time has passed, with the same key`() =
        runTest {
            backend.route("POST", createPath, status(500), fixture("scheduled-task-created", code = 201))
            val viewModel = filled()
            viewModel.changeSchedule { it.copy(mode = ScheduleMode.Once, date = "2026-09-14", time = "13:00") }
            viewModel.saveAndSettle()

            time = now.plusSeconds(2 * 60 * 60)
            viewModel.saveAndSettle().also { assertTrue(it.done) }

            val (first, again) = posts().map { it.getHeader("Idempotency-Key") }
            assertEquals(first, again)
        }

    @Test
    fun `what changes while it is being created does not get in`() =
        runTest {
            val gate = RequestGate()
            backend.route("POST", createPath) {
                gate.pass()
                fixture("scheduled-task-created", code = 201)
            }
            val viewModel = filled()
            val schedule = viewModel.current.schedule
            gate.close()

            viewModel.save()
            viewModel.changeName("Outra")
            viewModel.changeDescription("Outra instrução.")
            viewModel.changeSchedule { it.copy(frequency = ScheduleFrequency.Weekly, weekdays = 0) }

            assertEquals("  Revisão da sexta ", viewModel.current.name)
            assertNotEquals("Outra instrução.", viewModel.current.description)
            assertEquals(schedule, viewModel.current.schedule)
            gate.open()
            viewModel.until { it.done }
        }

    @Test
    fun `after a failure, going to another type and back with the same fields keeps the key`() =
        runTest {
            backend.route("POST", createPath, status(500), fixture("scheduled-task-created", code = 201))
            val viewModel = newViewModel()
            val carry = NewTaskCarry("Revisão", "Revise.", null)

            viewModel.start(carry)
            viewModel.saveAndSettle()
            viewModel.start(carry)
            viewModel.saveAndSettle()

            val (first, again) = posts().map { it.getHeader("Idempotency-Key") }
            assertEquals(first, again)
        }

    private fun refusals() =
        Fixtures
            .json("scheduled-failures")
            .jsonObject
            .getValue("cases")
            .jsonArray
            .map { it.jsonObject }

    private fun refusal(
        code: Int,
        limit: JsonElement,
    ): MockResponse =
        when {
            limit !is JsonNull -> fixture("scheduled-limit-conflict", code)
            code == 409 -> fixture("scheduled-pending-conflict", code)
            else -> status(code)
        }

    @Test
    fun `each refusal of a creation shows the web's sentence and keeps what was typed`() =
        runTest {
            for (case in refusals()) {
                backend.route("POST", createPath, refusal(case.getValue("status").jsonPrimitive.int, case.getValue("code")))
                val viewModel = filled()

                val form = viewModel.saveAndSettle()

                assertEquals(case.getValue("name").jsonPrimitive.content, case.getValue("create").jsonPrimitive.content, form.failure)
                assertEquals("  Revisão da sexta ", form.name)
            }
        }

    @Test
    fun `each refusal of an edit shows the web's sentence`() =
        runTest {
            for (case in refusals()) {
                serveEdit()
                backend.route("PUT", updatePath, refusal(case.getValue("status").jsonPrimitive.int, case.getValue("code")))
                val viewModel = newViewModel("task-cron")
                viewModel.until { true }

                val form = viewModel.saveAndSettle()

                assertEquals(case.getValue("name").jsonPrimitive.content, case.getValue("edit").jsonPrimitive.content, form.failure)
            }
        }

    @Test
    fun `editing opens with what is saved, and saving replaces everything, keeping the saved zone`() =
        runTest {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Tokyo"))
            serveEdit()
            val viewModel = newViewModel("task-cron")
            val form = viewModel.until { true }
            assertEquals("Resumo da manhã", form.name)
            assertEquals("agent-skills", form.project?.name)
            assertEquals("America/Sao_Paulo", form.schedule.timeZone)

            viewModel.changeName("Resumo da tarde")
            assertTrue(viewModel.saveAndSettle().done)

            assertEquals(Fixtures.json("scheduled-task-update-body"), body(puts().single()))
        }

    @Test
    fun `the owner chooses among every profile the API lists, with its labels`() =
        runTest {
            backend.route("GET", agentsPath, fixture("agent-options-owner"))

            val options = newViewModel().agentOptions.first { it.isNotEmpty() }

            assertEquals(listOf("Entidades", "Refeições", "E-mail e treinos", "WhatsApp", "Geral"), options.map { it.label })
            assertEquals(listOf("entidades", "refeicoes", "email", "whatsapp", "geral"), options.map { it.name })
        }

    @Test
    fun `someone who is not the owner only gets the profiles the API lists for them`() =
        runTest {
            backend.route("GET", agentsPath, fixture("agent-options-member"))

            val options = newViewModel().agentOptions.first { it.isNotEmpty() }

            assertEquals(listOf("entidades", "refeicoes", "geral"), options.map { it.name })
        }

    @Test
    fun `without the list of profiles there is nothing to choose, and the task still saves`() =
        runTest {
            serveCreated()
            val viewModel = filled()

            assertEquals(emptyList<AgentOption>(), viewModel.agentOptions.value)
            assertTrue(viewModel.saveAndSettle().done)
            assertEquals(Fixtures.json("scheduled-task-create-body"), body(posts().single()))
        }

    @Test
    fun `a new task starts with no agent, and the chosen one goes in the creation body`() =
        runTest {
            serveCreated()
            val viewModel = filled()
            assertNull(viewModel.current.agent)

            viewModel.changeAgent("refeicoes")
            viewModel.saveAndSettle()

            assertEquals(Fixtures.json("scheduled-task-create-body-agent"), body(posts().single()))
        }

    @Test
    fun `going back to choosing by the request takes the agent out of the body`() =
        runTest {
            serveCreated()
            val viewModel = filled()

            viewModel.changeAgent("refeicoes")
            viewModel.changeAgent(null)
            viewModel.saveAndSettle()

            assertEquals(Fixtures.json("scheduled-task-create-body"), body(posts().single()))
        }

    @Test
    fun `editing a task with an agent opens with it, and saving only the name keeps it`() =
        runTest {
            serveEdit("task-detail-scheduled-agent")
            val viewModel = newViewModel("task-cron")
            assertEquals("email", viewModel.until { true }.agent)

            viewModel.changeName("Resumo da tarde")
            viewModel.saveAndSettle()

            assertEquals(Fixtures.json("scheduled-task-update-body-agent"), body(puts().single()))
        }

    @Test
    fun `editing the agent to the request's choice removes it from the body`() =
        runTest {
            serveEdit("task-detail-scheduled-agent")
            val viewModel = newViewModel("task-cron")
            viewModel.until { true }

            viewModel.changeName("Resumo da tarde")
            viewModel.changeAgent(null)
            viewModel.saveAndSettle()

            assertEquals(Fixtures.json("scheduled-task-update-body"), body(puts().single()))
        }

    @Test
    fun `what changes in the agent while saving does not get in`() =
        runTest {
            val gate = RequestGate()
            backend.route("POST", createPath) {
                gate.pass()
                fixture("scheduled-task-created", code = 201)
            }
            val viewModel = filled()
            gate.close()

            viewModel.save()
            viewModel.changeAgent("geral")

            assertNull(viewModel.current.agent)
            gate.open()
            viewModel.until { it.done }
        }

    @Test
    fun `a changed schedule is saved in the device zone, and undoing it brings back the saved one`() =
        runTest {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Tokyo"))
            serveEdit()
            val viewModel = newViewModel("task-cron")
            viewModel.until { true }

            viewModel.changeSchedule { it.copy(time = "08:30") }
            assertEquals("Asia/Tokyo", viewModel.current.schedule.timeZone)
            viewModel.changeSchedule { it.copy(time = "07:00") }
            assertEquals("America/Sao_Paulo", viewModel.current.schedule.timeZone)
        }

    @Test
    fun `a one-time task whose time has passed can still be renamed`() =
        runTest {
            serveEdit("task-detail-scheduled-ended")
            val viewModel = newViewModel("task-cron")
            assertNull(viewModel.until { true }.problem)

            viewModel.changeName("Resumo antigo")

            assertTrue(viewModel.saveAndSettle().done)
            assertEquals(1, puts().size)
        }

    @Test
    fun `a task that does not load can be tried again, and a missing one says so`() =
        runTest {
            backend.route("GET", taskPath, status(500), fixture("task-detail-scheduled"))
            val viewModel = newViewModel("task-cron")
            viewModel.state.first { it == ScheduledFormUiState.Failed }

            viewModel.retry()
            viewModel.until { true }

            backend.route("GET", taskPath, status(404))
            newViewModel("task-cron").state.first { it == ScheduledFormUiState.Missing }
        }
}
