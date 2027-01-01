package app.braid.mobile.ui.project

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import app.braid.mobile.ui.folders.ChosenFolder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val ID = "project-timeline"
private const val PATH = "/api/projects/$ID"
private const val REPOSITORIES = "/api/ai/repositories"
private const val BRAID = "$REPOSITORIES/ana/braid"
private const val DESK = "00000000-0000-4000-8000-000000000001"
private const val NOTEBOOK = "00000000-0000-4000-8000-000000000002"
private const val OPEN = "/api/ai/machines/$NOTEBOOK/folders/open"

private fun RecordedRequest.bodyText(): String = body.clone().readUtf8()

/** O código do projeto nos detalhes, pela rede: o repositório do GitHub, a chave do agente e a pasta do computador. */
class ProjectCodeControllerTest {
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProjectDetailViewModel>()

    /** A liberação de `ana/braid`, o repositório que `project-detail` guarda: o contrato não traz uma fixture própria. */
    private val released = Fixtures.text("external-repositories-private").replace("ana/app", "ana/braid")

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", PATH, fixture("project-detail"))
        backend.route("GET", REPOSITORIES, fixture("external-repositories-empty"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): ProjectDetailViewModel =
        ProjectDetailViewModel(
            SavedStateHandle(mapOf("projectId" to ID)),
            graph.projects(),
            graph.externalRepositories(),
            graph.machineFolders(),
            graph.machines(),
            AppClock { now },
        ).also(created::add)

    private fun routeReleased() =
        backend.route(
            "GET",
            REPOSITORIES,
            MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").setBody(released),
        )

    private suspend fun ProjectDetailViewModel.ready(): ProjectDetailUiState.Ready =
        state.first { it is ProjectDetailUiState.Ready } as ProjectDetailUiState.Ready

    /** Espera a chave ler a liberação do repositório do projeto. */
    private suspend fun ProjectDetailViewModel.withAutonomy(): ProjectDetailViewModel {
        code.state.first { it.autonomy !is AutonomyState.Loading }
        return this
    }

    private suspend fun ProjectDetailViewModel.until(predicate: (ProjectDetailUiState.Ready) -> Boolean): ProjectDetailUiState.Ready =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { state.first { it is ProjectDetailUiState.Ready && predicate(it) } as ProjectDetailUiState.Ready }
        }

    private suspend fun ProjectDetailViewModel.codeUntil(predicate: (ProjectCodeState) -> Boolean): ProjectCodeState =
        withContext(Dispatchers.Default) { withTimeout(5_000) { code.state.first(predicate) } }

    private fun patches() = backend.requestsTo("PATCH", PATH)

    private fun order(): List<String> =
        backend.requests
            .filter { it.method == "PATCH" || it.method == "DELETE" || it.method == "PUT" }
            .map { "${it.method} ${it.requestUrl?.encodedPath}" }

    private suspend fun settle() = withContext(Dispatchers.Default) { delay(150) }

    @Test
    fun `a project with a repository shows it with the switch off, and nothing is released by linking`() =
        runTest {
            val viewModel = newViewModel().withAutonomy()

            assertEquals(
                "ana/braid",
                viewModel
                    .ready()
                    .project.info.repository,
            )
            assertEquals(
                listOf("mesa-linux"),
                viewModel
                    .ready()
                    .project.computers
                    .map { it.name },
            )
            assertEquals(AutonomyState.Ready(null), viewModel.code.state.value.autonomy)
            assertTrue(backend.requests.none { it.method == "PUT" || it.method == "DELETE" })
        }

    @Test
    fun `turning the switch on releases a private repository with an empty body, and turning it off removes the release`() =
        runTest {
            backend.route("PUT", BRAID, fixture("external-repository-chosen"))
            backend.route("DELETE", BRAID, status(204))
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.toggleAutonomy()
            val on =
                viewModel.codeUntil {
                    it.autonomy is AutonomyState.Ready &&
                        (it.autonomy as AutonomyState.Ready).chosen != null &&
                        !it.autonomyBusy
                }
            assertNotNull((on.autonomy as AutonomyState.Ready).chosen)
            assertEquals("{}", backend.requestsTo("PUT", BRAID).single().bodyText())

            viewModel.code.toggleAutonomy()
            val off = viewModel.codeUntil { it.autonomy == AutonomyState.Ready(null) && !it.autonomyBusy }
            assertNull((off.autonomy as AutonomyState.Ready).chosen)
            assertEquals(1, backend.requestsTo("DELETE", BRAID).size)
        }

    @Test
    fun `a public repository only enters after the warning, with the second request confirmed`() =
        runTest {
            backend.route(
                "PUT",
                BRAID,
                fixture("external-repository-refusal-public", 409),
                fixture("external-repository-chosen-public"),
            )
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.toggleAutonomy()
            val warned = viewModel.codeUntil { it.warning != null && !it.autonomyBusy }
            assertEquals(RepositoryWarning.Public, warned.warning)
            assertEquals(AutonomyState.Ready(null), warned.autonomy)
            assertEquals(listOf("{}"), backend.requestsTo("PUT", BRAID).map { it.bodyText() })

            viewModel.code.confirmWarning()
            val done =
                viewModel.codeUntil {
                    it.warning == null && (it.autonomy as? AutonomyState.Ready)?.chosen != null && !it.autonomyBusy
                }
            assertNotNull((done.autonomy as AutonomyState.Ready).chosen)
            assertEquals(listOf("{}", """{"confirmed":true}"""), backend.requestsTo("PUT", BRAID).map { it.bodyText() })
        }

    @Test
    fun `a repository that could not be checked also asks first, and cancelling keeps the switch off`() =
        runTest {
            backend.route("PUT", BRAID, fixture("external-repository-refusal-unknown", 409))
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.toggleAutonomy()
            val warned = viewModel.codeUntil { it.warning != null && !it.autonomyBusy }
            assertEquals(RepositoryWarning.Unknown, warned.warning)

            viewModel.code.cancelWarning()
            assertNull(viewModel.code.state.value.warning)
            assertEquals(AutonomyState.Ready(null), viewModel.code.state.value.autonomy)
            assertEquals(1, backend.requestsTo("PUT", BRAID).size)
        }

    @Test
    fun `when the release cannot be read the switch says so instead of showing it off`() =
        runTest {
            backend.route("GET", REPOSITORIES, status(500))
            val viewModel = newViewModel().withAutonomy()

            assertEquals(AutonomyState.Unknown, viewModel.code.state.value.autonomy)
            viewModel.code.toggleAutonomy()
            settle()
            assertTrue(backend.requestsTo("PUT", BRAID).isEmpty())

            routeReleased()
            viewModel.code.retryAutonomy()
            assertEquals(
                AutonomyState.Ready(
                    viewModel.code.state
                        .first {
                            it.autonomy is AutonomyState.Ready
                        }.let { (it.autonomy as AutonomyState.Ready).chosen },
                ),
                viewModel.code.state.value.autonomy,
            )
            assertNotNull((viewModel.code.state.value.autonomy as AutonomyState.Ready).chosen)
        }

    @Test
    fun `removing a repository that is released revokes it before the project is changed`() =
        runTest {
            routeReleased()
            backend.route("DELETE", BRAID, status(204))
            backend.route("PATCH", PATH, fixture("project-detail-info-repository-removed"))
            val viewModel = newViewModel().withAutonomy()
            assertNotNull((viewModel.code.state.value.autonomy as AutonomyState.Ready).chosen)

            viewModel.code.removeRepository()
            val saved = viewModel.until { it.project.info.repository == null }

            assertEquals(listOf("DELETE $BRAID", "PATCH $PATH"), order())
            assertEquals(Fixtures.json("project-detail-repository-remove-input"), Json.parseToJsonElement(patches().single().bodyText()))
            assertEquals(listOf("mesa-linux"), saved.project.computers.map { it.name })
            // Sem repositório não há chave: a tela não a mostra, e a liberação antiga não sobra nela.
            assertNull((viewModel.code.state.value.autonomy as? AutonomyState.Ready)?.chosen)
            assertNull(viewModel.code.state.value.repositoryProblem)
        }

    @Test
    fun `when revoking fails nothing changes and the screen says so`() =
        runTest {
            routeReleased()
            backend.route("DELETE", BRAID, status(500))
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.removeRepository()
            val failed = viewModel.codeUntil { it.repositoryProblem != null && !it.repositoryBusy }

            assertEquals(ProjectsTexts.REPOSITORY_FAILED, failed.repositoryProblem)
            assertTrue(patches().isEmpty())
            assertEquals(
                "ana/braid",
                viewModel
                    .ready()
                    .project.info.repository,
            )
            assertNotNull((failed.autonomy as AutonomyState.Ready).chosen)
        }

    @Test
    fun `when the releases cannot be read the repository is not changed either`() =
        runTest {
            val viewModel = newViewModel().withAutonomy()
            backend.route("GET", REPOSITORIES, status(500))

            viewModel.code.removeRepository()
            val failed = viewModel.codeUntil { it.repositoryProblem != null && !it.repositoryBusy }

            assertEquals(ProjectsTexts.REPOSITORY_FAILED, failed.repositoryProblem)
            assertTrue(patches().isEmpty())
            assertTrue(backend.requests.none { it.method == "DELETE" })
            assertEquals(
                "ana/braid",
                viewModel
                    .ready()
                    .project.info.repository,
            )
        }

    @Test
    fun `a revoke that worked and a change that failed leave the switch off and the repository as it was`() =
        runTest {
            routeReleased()
            backend.route("DELETE", BRAID, status(204))
            backend.route("PATCH", PATH, status(500))
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.removeRepository()
            val failed = viewModel.codeUntil { it.repositoryProblem != null && !it.repositoryBusy }

            assertEquals(listOf("DELETE $BRAID", "PATCH $PATH"), order())
            assertEquals(AutonomyState.Ready(null), failed.autonomy)
            assertEquals(
                "ana/braid",
                viewModel
                    .ready()
                    .project.info.repository,
            )
        }

    @Test
    fun `changing the repository revokes the old one, saves the new one and the switch starts off for it`() =
        runTest {
            routeReleased()
            backend.route("DELETE", BRAID, status(204))
            backend.route(
                "PATCH",
                PATH,
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "application/json")
                    .setBody(
                        Fixtures
                            .text(
                                "project-detail-info-repository-removed",
                            ).replace("\"repository\": null", "\"repository\": \"ana/outro\""),
                    ),
            )
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.startRepositoryEdit()
            assertEquals("ana/braid", viewModel.code.state.value.repositoryDraft)
            viewModel.code.typeRepository("https://github.com/ana/outro")
            viewModel.code.submitRepository()
            viewModel.until { it.project.info.repository == "ana/outro" }

            assertEquals(listOf("DELETE $BRAID", "PATCH $PATH"), order())
            assertEquals("""{"repository":"ana/outro"}""", patches().single().bodyText())
            assertNull(viewModel.code.state.value.repositoryDraft)
            // A chave passa a falar do repositório novo, e lê a liberação dele.
            viewModel.code.state.first { it.autonomy == AutonomyState.Ready(null) }
        }

    @Test
    fun `a repository that is not released is changed without any revoke, and an invalid address does not leave the phone`() =
        runTest {
            backend.route("PATCH", PATH, fixture("project-detail-info-repository-removed"))
            val viewModel = newViewModel().withAutonomy()

            viewModel.code.startRepositoryEdit()
            viewModel.code.typeRepository("isto não é um repositório")
            viewModel.code.submitRepository()
            assertEquals(ProjectsTexts.REPOSITORY_INVALID, viewModel.code.state.value.repositoryProblem)
            assertTrue(patches().isEmpty())

            viewModel.code.cancelRepositoryEdit()
            viewModel.code.removeRepository()
            viewModel.until { it.project.info.repository == null }

            assertEquals(listOf("PATCH $PATH"), order())
        }

    @Test
    fun `saving the description or the appearance keeps the computers of the project on the screen`() =
        runTest {
            backend.route("PATCH", PATH, fixture("project-detail-info-saved"), fixture("project-detail-info-appearance-saved"))
            val viewModel = newViewModel().withAutonomy()
            viewModel.ready()

            viewModel.startEdit()
            viewModel.changeDraft("Outra descrição.")
            viewModel.save()
            viewModel.until { it.edit == null && patches().size == 1 }
            assertEquals(
                listOf("mesa-linux"),
                viewModel
                    .ready()
                    .project.computers
                    .map { it.name },
            )

            viewModel.startAppearanceEdit()
            viewModel.selectGlyph("knot")
            viewModel.saveAppearance()
            viewModel.until { it.appearanceEdit == null && patches().size == 2 }
            assertEquals(
                listOf("mesa-linux"),
                viewModel
                    .ready()
                    .project.computers
                    .map { it.name },
            )
        }

    @Test
    fun `a folder is linked with the project id, the computer enters the list, and a project that has another folder asks first`() =
        runTest {
            backend.route("POST", "/api/ai/machines/$NOTEBOOK/folders", fixture("machine-folders-home"))
            backend.route("GET", "/api/ai/machines", fixture("machine-folders-machines"))
            backend.route(
                "POST",
                OPEN,
                fixture("machine-folder-refusal-project-has-folder", 409),
                fixture("machine-folder-opened"),
            )
            val viewModel = newViewModel().withAutonomy()
            val folder = ChosenFolder(NOTEBOOK, "notebook", "projetos/braid")

            viewModel.code.startPicking()
            assertTrue(viewModel.code.state.value.picking)
            viewModel.code.useFolder(folder)
            val asked = viewModel.codeUntil { it.replacing != null && !it.folderBusy }
            assertEquals(folder, asked.replacing)
            assertEquals(1, backend.requestsTo("POST", OPEN).size)
            assertFalse(
                backend
                    .requestsTo("POST", OPEN)
                    .single()
                    .bodyText()
                    .contains("replace"),
            )

            viewModel.code.confirmReplace()
            val linked = viewModel.codeUntil { it.linked != null && !it.folderBusy }

            assertEquals(ProjectsTexts.folderLinked("notebook"), linked.linked)
            val bodies = backend.requestsTo("POST", OPEN).map { it.bodyText() }
            assertEquals(2, bodies.size)
            assertTrue(bodies.all { it.contains(""""projectId":"$ID"""") })
            assertTrue(bodies.last().contains(""""replace":true"""))
            assertEquals(
                setOf("mesa-linux", "notebook"),
                viewModel
                    .ready()
                    .project.computers
                    .map { it.name }
                    .toSet(),
            )
            assertFalse(viewModel.code.state.value.picking)
            assertEquals(
                DESK,
                viewModel
                    .ready()
                    .project.computers
                    .first()
                    .id,
            )
        }

    @Test
    fun `a no to the question of replacing sends nothing more, and a refusal of the folder shows its reason`() =
        runTest {
            backend.route("POST", "/api/ai/machines", fixture("machine-folders-machines"))
            backend.route(
                "POST",
                OPEN,
                fixture("machine-folder-refusal-project-has-folder", 409),
                fixture("machine-folder-refusal-machine-offline", 409),
            )
            val viewModel = newViewModel().withAutonomy()
            val folder = ChosenFolder(NOTEBOOK, "notebook", "projetos/braid")

            viewModel.code.useFolder(folder)
            viewModel.codeUntil { it.replacing != null && !it.folderBusy }
            viewModel.code.cancelReplace()
            assertNull(viewModel.code.state.value.replacing)
            assertEquals(1, backend.requestsTo("POST", OPEN).size)

            viewModel.code.useFolder(folder)
            val refused = viewModel.codeUntil { it.folderProblem != null && !it.folderBusy }
            assertEquals(FolderTexts.ERROR_MESSAGES["machine_offline"], refused.folderProblem)
            assertNull(refused.replacing)
        }
}
