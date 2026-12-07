package app.braid.mobile.ui.project

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.domain.project.AutomaticProjectMark
import app.braid.mobile.domain.project.markPreview
import app.braid.mobile.domain.time.AppClock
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
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val ID = "project-timeline"
private const val PATH = "/api/projects/$ID"

@OptIn(ExperimentalCoroutinesApi::class)
class ProjectDetailViewModelTest {
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProjectDetailViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(): ProjectDetailViewModel =
        ProjectDetailViewModel(
            SavedStateHandle(mapOf("projectId" to ID)),
            DefaultProjectRepository(graph.apis.create(ProjectsApi::class.java)),
            AppClock { now },
        ).also(created::add)

    /** Responde como a API: o começo de cada lista do tamanho que os dois limites pedem. */
    private fun serveByLimits(
        gate: RequestGate? = null,
        failing: () -> Int? = { null },
    ) = backend.route("GET", PATH) { request ->
        gate?.pass()
        failing()?.let { return@route status(it) }
        val tasks = checkNotNull(request.requestUrl?.queryParameter("taskLimit")).toInt()
        val artifacts = checkNotNull(request.requestUrl?.queryParameter("artifactLimit")).toInt()
        fixture(
            when (tasks to artifacts) {
                10 to 10 -> "project-detail"
                20 to 10 -> "project-detail-tasks-20"
                30 to 10 -> "project-detail-tasks-30"
                10 to 20 -> "project-detail-artifacts-20"
                else -> error("A tela não deveria pedir $tasks e $artifacts")
            },
        )
    }

    private fun queries(): List<String> = backend.requestsTo("GET", PATH).map { checkNotNull(it.requestUrl?.encodedQuery) }

    private suspend fun ProjectDetailViewModel.settled(): ProjectDetailUiState = state.first { it !is ProjectDetailUiState.Loading }

    private suspend fun ProjectDetailViewModel.ready(): ProjectDetailUiState.Ready = settled() as ProjectDetailUiState.Ready

    private suspend fun ProjectDetailViewModel.until(predicate: (ProjectDetailUiState.Ready) -> Boolean): ProjectDetailUiState.Ready =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) {
                state.first { it is ProjectDetailUiState.Ready && predicate(it) } as ProjectDetailUiState.Ready
            }
        }

    private suspend fun awaitRequests(
        method: String,
        count: Int,
    ) = withContext(Dispatchers.Default) { withTimeout(5_000) { while (backend.requestsTo(method, PATH).size < count) delay(5) } }

    private fun taskIds(range: IntProgression) = range.map { "task-${it.toString().padStart(2, '0')}" }

    private fun artifactIds(range: IntProgression) = range.map { "art-${it.toString().padStart(2, '0')}" }

    @Test
    fun `it opens with ten of each list in the order of the api and the totals`() =
        runTest {
            serveByLimits()

            val ready = newViewModel().ready()

            assertEquals("timeline_project", ready.project.info.project.name)
            assertTrue(
                ready.project.info.description
                    .startsWith("A linha do tempo do Braid."),
            )
            assertEquals(taskIds(23 downTo 14), ready.tasks.rows.map { it.id })
            assertEquals(23, ready.tasks.total)
            assertEquals(10, ready.tasks.showMore)
            assertFalse(ready.tasks.expanded)
            assertEquals(artifactIds(12 downTo 3), ready.artifacts.rows.map { it.id })
            assertEquals(12, ready.artifacts.total)
            assertEquals(2, ready.artifacts.showMore)
            assertEquals(now, ready.now)
            assertNull(ready.notice)
            assertNull(ready.edit)
            assertEquals(listOf("taskLimit=10&artifactLimit=10"), queries())
        }

    @Test
    fun `the line under each row reads as on the web`() =
        runTest {
            serveByLimits()
            val ready = newViewModel().ready()
            val expected = Fixtures.json("project-detail-rows").jsonObject

            fun subs(list: String) =
                expected.getValue(list).jsonArray.map {
                    it.jsonObject
                        .getValue("id")
                        .jsonPrimitive.content to
                        it.jsonObject
                            .getValue("sub")
                            .jsonPrimitive.content
                }

            assertEquals(subs("tasks"), ready.tasks.rows.map { it.id to projectTaskLine(it, ready.now) })
            assertEquals(subs("artifacts"), ready.artifacts.rows.map { it.id to projectArtifactLine(it, ready.now) })
        }

    @Test
    fun `each list grows by ten on its own and collapses to ten without asking again`() =
        runTest {
            serveByLimits()
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.showMore(ProjectListName.Tasks)
            var ready = viewModel.until { it.tasks.rows.size == 20 }
            assertEquals(3, ready.tasks.showMore)
            assertTrue(ready.tasks.expanded)
            assertEquals(10, ready.artifacts.rows.size)
            assertNull(ready.growing)

            viewModel.showMore(ProjectListName.Tasks)
            ready = viewModel.until { it.tasks.rows.size == 23 }
            assertEquals(0, ready.tasks.showMore)

            viewModel.showLess(ProjectListName.Tasks)
            ready = viewModel.ready()
            assertEquals(taskIds(23 downTo 14), ready.tasks.rows.map { it.id })
            assertFalse(ready.tasks.expanded)
            assertEquals(10, ready.tasks.showMore)
            assertEquals(3, queries().size)

            // A lista recolhida volta a pedir 10: o limite que viaja é o que a tela mostra.
            viewModel.showMore(ProjectListName.Artifacts)
            ready = viewModel.until { it.artifacts.rows.size == 12 }
            assertEquals(10, ready.tasks.rows.size)
            assertEquals(0, ready.artifacts.showMore)
            assertEquals(
                listOf(
                    "taskLimit=10&artifactLimit=10",
                    "taskLimit=20&artifactLimit=10",
                    "taskLimit=30&artifactLimit=10",
                    "taskLimit=10&artifactLimit=20",
                ),
                queries(),
            )
        }

    @Test
    fun `while a list grows neither of them asks for more`() =
        runTest {
            val gate = RequestGate()
            serveByLimits(gate)
            val viewModel = newViewModel()
            viewModel.ready()

            gate.close()
            viewModel.showMore(ProjectListName.Tasks)
            assertEquals(ProjectListName.Tasks, viewModel.ready().growing)
            viewModel.showMore(ProjectListName.Tasks)
            viewModel.showMore(ProjectListName.Artifacts)
            gate.open()

            viewModel.until { it.growing == null && it.tasks.rows.size == 20 }
            assertEquals(2, queries().size)
        }

    @Test
    fun `a failure to ask for more keeps the list and warns, and the next success clears the warning`() =
        runTest {
            var code: Int? = null
            serveByLimits(failing = { code })
            val viewModel = newViewModel()
            viewModel.ready()

            code = 500
            viewModel.showMore(ProjectListName.Tasks)
            var ready = viewModel.until { it.notice != null }
            assertEquals("Não foi possível atualizar o projeto. Tente novamente.", ready.notice)
            assertEquals(10, ready.tasks.rows.size)
            assertEquals(10, ready.tasks.showMore)
            assertNull(ready.growing)

            code = null
            viewModel.showMore(ProjectListName.Tasks)
            ready = viewModel.until { it.tasks.rows.size == 20 }
            assertNull(ready.notice)
        }

    @Test
    fun `a project without description, tasks or artifacts`() =
        runTest {
            backend.route("GET", PATH, fixture("project-detail-empty"))

            val ready = newViewModel().ready()

            assertEquals("", ready.project.info.description)
            assertTrue(ready.project.info.project.personal)
            assertTrue(ready.tasks.rows.isEmpty())
            assertEquals(0, ready.tasks.total)
            assertEquals(0, ready.tasks.showMore)
            assertFalse(ready.tasks.expanded)
            assertTrue(ready.artifacts.rows.isEmpty())
        }

    @Test
    fun `a project that does not exist or belongs to someone else is only missing`() =
        runTest {
            for (code in listOf(404, 403)) {
                backend.route("GET", PATH, status(code))
                assertEquals(ProjectDetailUiState.Missing, newViewModel().settled())
            }
        }

    @Test
    fun `any other failure is an error, and pulling reads again`() =
        runTest {
            var code: Int? = 500
            serveByLimits(failing = { code })
            val viewModel = newViewModel()
            assertEquals(ProjectDetailUiState.Failed(), viewModel.settled())

            code = null
            viewModel.pull()

            viewModel.until { true }
            Unit
        }

    @Test
    fun `pulling reads with the limits on screen, and a failure keeps the project and warns`() =
        runTest {
            var code: Int? = null
            serveByLimits(failing = { code })
            val viewModel = newViewModel()
            viewModel.ready()
            viewModel.showMore(ProjectListName.Tasks)
            viewModel.until { it.tasks.rows.size == 20 }

            code = 500
            viewModel.pull()
            var ready = viewModel.until { !it.refreshing && it.notice != null }
            assertEquals(20, ready.tasks.rows.size)
            assertEquals("Não foi possível atualizar o projeto. Tente novamente.", ready.notice)

            code = null
            viewModel.pull()
            ready = viewModel.until { !it.refreshing && it.notice == null }
            assertEquals(20, ready.tasks.rows.size)
            assertEquals("taskLimit=20&artifactLimit=10", queries().last())

            code = 404
            viewModel.pull()
            withContext(Dispatchers.Default) { withTimeout(5_000) { viewModel.state.first { it is ProjectDetailUiState.Missing } } }
            Unit
        }

    @Test
    fun `coming back to the screen reads again, but not on the first time, and keeps what is being written`() =
        runTest {
            serveByLimits()
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.onResume()
            assertEquals(1, queries().size)

            viewModel.startEdit()
            viewModel.changeDraft("rascunho")
            viewModel.onResume()
            awaitRequests("GET", 2)

            assertEquals("rascunho", viewModel.ready().edit?.draft)
        }

    @Test
    fun `the description is written on the screen and saved by a patch`() =
        runTest {
            serveByLimits()
            backend.route("PATCH", PATH, fixture("project-detail-info-saved"))
            val viewModel = newViewModel()
            val before = viewModel.ready()

            viewModel.startEdit()
            assertEquals(before.project.info.description, viewModel.ready().edit?.draft)
            viewModel.changeDraft("A reforma da casa.")
            viewModel.save()
            val ready = viewModel.until { it.edit == null }

            assertEquals("A reforma da casa.", ready.project.info.description)
            assertEquals(now, ready.project.info.updatedAt)
            assertEquals(before.tasks.rows, ready.tasks.rows)
            assertEquals(
                Fixtures.json("project-detail-update-input"),
                Json.parseToJsonElement(
                    backend
                        .requestsTo("PATCH", PATH)
                        .single()
                        .body
                        .readUtf8(),
                ),
            )
        }

    @Test
    fun `an empty description erases the one there was`() =
        runTest {
            serveByLimits()
            backend.route("PATCH", PATH, fixture("project-detail-info-cleared"))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.startEdit()
            viewModel.changeDraft("")
            viewModel.save()
            val ready = viewModel.until { it.edit == null }

            assertEquals("", ready.project.info.description)
            assertEquals(
                Fixtures.json("project-detail-clear-input"),
                Json.parseToJsonElement(
                    backend
                        .requestsTo("PATCH", PATH)
                        .single()
                        .body
                        .readUtf8(),
                ),
            )
        }

    @Test
    fun `a save that fails keeps the draft and says so, and cancel discards it without a request`() =
        runTest {
            serveByLimits()
            backend.route("PATCH", PATH, status(500))
            val viewModel = newViewModel()
            val before = viewModel.ready()

            viewModel.startEdit()
            viewModel.changeDraft("outra")
            viewModel.save()
            val failed = viewModel.until { it.edit?.error != null }

            assertEquals("Não foi possível salvar a descrição. Tente novamente.", failed.edit?.error)
            assertEquals("outra", failed.edit?.draft)
            assertEquals(false, failed.edit?.saving)

            viewModel.cancelEdit()
            val ready = viewModel.ready()
            assertNull(ready.edit)
            assertEquals(before.project.info.description, ready.project.info.description)
            assertEquals(1, backend.requestsTo("PATCH", PATH).size)
        }

    @Test
    fun `while saving, the draft stays and a second save or a cancel does nothing`() =
        runTest {
            val gate = RequestGate()
            serveByLimits()
            backend.route("PATCH", PATH) { _ ->
                gate.pass()
                MockResponse()
                    .setHeader("Content-Type", "application/json")
                    .setBody(Fixtures.text("project-detail-info-saved"))
            }
            val viewModel = newViewModel()
            viewModel.ready()

            gate.close()
            viewModel.startEdit()
            viewModel.changeDraft("A reforma da casa.")
            viewModel.save()
            assertEquals(true, viewModel.ready().edit?.saving)
            viewModel.save()
            viewModel.cancelEdit()
            viewModel.changeDraft("mudou")
            assertEquals("A reforma da casa.", viewModel.ready().edit?.draft)
            gate.open()

            viewModel.until { it.edit == null }
            assertEquals(1, backend.requestsTo("PATCH", PATH).size)
        }

    @Test
    fun `the description stops at two thousand characters without splitting an emoji`() =
        runTest {
            serveByLimits()
            val viewModel = newViewModel()
            viewModel.ready()
            viewModel.startEdit()

            viewModel.changeDraft("a".repeat(2_100))
            assertEquals(
                2_000,
                viewModel
                    .ready()
                    .edit
                    ?.draft
                    ?.length,
            )

            viewModel.changeDraft("a".repeat(1_999) + "😀")
            assertEquals("a".repeat(1_999), viewModel.ready().edit?.draft)
        }

    @Test
    fun `appearance edits send glyph and color, update the project, and allow resetting to automatic`() =
        runTest {
            serveByLimits()
            backend.route("PATCH", PATH, fixture("project-detail-info-appearance-saved"), fixture("project-detail-info-saved"))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.startAppearanceEdit()
            assertNull(viewModel.ready().appearanceEdit?.glyph)
            assertNull(viewModel.ready().appearanceEdit?.color)
            viewModel.selectGlyph("knot")
            viewModel.selectColor("teal")
            viewModel.saveAppearance()
            val saved = viewModel.until { it.appearanceEdit == null }

            assertEquals("knot", saved.project.info.project.glyph)
            assertEquals("teal", saved.project.info.project.color)
            assertEquals(
                Fixtures.json("project-detail-appearance-input"),
                Json.parseToJsonElement(
                    backend
                        .requestsTo("PATCH", PATH)
                        .last()
                        .body
                        .readUtf8(),
                ),
            )

            viewModel.startAppearanceEdit()
            assertEquals("knot", viewModel.ready().appearanceEdit?.glyph)
            assertEquals("teal", viewModel.ready().appearanceEdit?.color)
            viewModel.selectGlyph(null)
            viewModel.selectColor(null)
            viewModel.saveAppearance()
            val reset = viewModel.until { it.appearanceEdit == null }

            // De volta ao automático, o servidor resolve e o app desenha o que ele mandou.
            assertEquals("sun", reset.project.info.project.glyph)
            assertFalse(reset.project.info.project.glyphChosen)
            assertEquals(227, reset.project.info.project.hue)
            assertNull(reset.project.info.project.color)
            assertEquals(
                Fixtures.json("project-detail-appearance-reset-input"),
                Json.parseToJsonElement(
                    backend
                        .requestsTo("PATCH", PATH)
                        .last()
                        .body
                        .readUtf8(),
                ),
            )
        }

    @Test
    fun `an automatic glyph opens as automatic and is not sent when only the colour is chosen`() =
        runTest {
            serveByLimits()
            backend.route("PATCH", PATH, fixture("project-detail-info-saved"))
            val viewModel = newViewModel()
            val info = viewModel.ready().project.info
            assertEquals("sun", info.project.glyph)
            assertEquals(AutomaticProjectMark(glyph = "sun", hue = 227), info.automatic)

            viewModel.startAppearanceEdit()
            assertNull(viewModel.ready().appearanceEdit?.glyph)
            viewModel.selectColor("teal")
            viewModel.saveAppearance()
            viewModel.until { it.appearanceEdit == null }

            val body =
                Json
                    .parseToJsonElement(
                        backend
                            .requestsTo("PATCH", PATH)
                            .single()
                            .body
                            .readUtf8(),
                    ).jsonObject
            assertEquals(JsonNull, body.getValue("glyph"))
            assertEquals("teal", body.getValue("color").jsonPrimitive.content)
        }

    @Test
    fun `a server from before the project mark still loads, and saving the colour keeps its chosen glyph`() =
        runTest {
            backend.route("GET", PATH, fixture("project-detail-older-server"))
            backend.route("PATCH", PATH, fixture("project-detail-info-saved"))
            val viewModel = newViewModel()
            val info = viewModel.ready().project.info
            assertNull(info.automatic)
            // Lá o glifo só vinha quando escolhido.
            assertTrue(info.project.glyphChosen)

            viewModel.startAppearanceEdit()
            assertEquals("knot", viewModel.ready().appearanceEdit?.glyph)
            // Sem a marca automática, voltar ao "Automático" não tem prévia.
            assertNull(info.markPreview(glyph = null, color = null, catalog = null).glyph)
            viewModel.selectColor("teal")
            viewModel.saveAppearance()
            viewModel.until { it.appearanceEdit == null }

            val body =
                Json
                    .parseToJsonElement(
                        backend
                            .requestsTo("PATCH", PATH)
                            .single()
                            .body
                            .readUtf8(),
                    ).jsonObject
            assertEquals("knot", body.getValue("glyph").jsonPrimitive.content)
        }

    @Test
    fun `a failed appearance save keeps the selection and reports the error, and cancel discards it`() =
        runTest {
            serveByLimits()
            backend.route("PATCH", PATH, status(500))
            val viewModel = newViewModel()
            val before = viewModel.ready()

            viewModel.startAppearanceEdit()
            viewModel.selectGlyph("sun")
            viewModel.selectColor("amber")
            viewModel.saveAppearance()
            val failed = viewModel.until { it.appearanceEdit?.error != null }

            assertEquals(PROJECT_APPEARANCE_SAVE_FAILURE, failed.appearanceEdit?.error)
            assertEquals("sun", failed.appearanceEdit?.glyph)
            assertEquals("amber", failed.appearanceEdit?.color)
            assertFalse(failed.appearanceEdit?.saving ?: true)

            viewModel.cancelAppearanceEdit()
            val ready = viewModel.ready()
            assertNull(ready.appearanceEdit)
            assertEquals(before.project.info.project, ready.project.info.project)
            assertEquals(1, backend.requestsTo("PATCH", PATH).size)
        }

    @Test
    fun `while saving appearance, a second save or cancel does nothing`() =
        runTest {
            val gate = RequestGate()
            serveByLimits()
            backend.route("PATCH", PATH) { _ ->
                gate.pass()
                MockResponse()
                    .setHeader("Content-Type", "application/json")
                    .setBody(Fixtures.text("project-detail-info-appearance-saved"))
            }
            val viewModel = newViewModel()
            viewModel.ready()

            gate.close()
            viewModel.startAppearanceEdit()
            viewModel.selectGlyph("knot")
            viewModel.selectColor("teal")
            viewModel.saveAppearance()
            assertTrue(viewModel.ready().appearanceEdit?.saving == true)
            viewModel.saveAppearance()
            viewModel.cancelAppearanceEdit()
            viewModel.selectColor("amber")
            assertEquals("teal", viewModel.ready().appearanceEdit?.color)
            gate.open()

            viewModel.until { it.appearanceEdit == null }
            assertEquals(1, backend.requestsTo("PATCH", PATH).size)
        }
}
