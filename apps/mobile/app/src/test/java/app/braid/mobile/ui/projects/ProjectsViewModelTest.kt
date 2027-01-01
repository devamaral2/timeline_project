package app.braid.mobile.ui.projects

import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val PROJECTS = "/api/projects"
private const val REPOSITORIES = "/api/ai/repositories"
private const val PERMISSIONS = "/api/ai/permissions"

/** A tela "Projetos" pela rede: os projetos de `projects-list` e as liberações do agente no GitHub, lidas em separado. */
class ProjectsViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProjectsViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", PROJECTS, fixture("projects-list"))
        backend.route("GET", REPOSITORIES, fixture("external-repositories-mixed"))
        backend.route("GET", PERMISSIONS, fixture("external-permissions-mixed"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): ProjectsViewModel = ProjectsViewModel(graph.projects(), graph.externalRepositories()).also(created::add)

    private suspend fun ProjectsViewModel.loaded(): ProjectsUiState =
        state.first { it.phase != ProjectsPhase.Loading && (it.grants != null || it.grantsFailed) }

    @Test
    fun `it lists the projects with what each one keeps, and the grants of the agent apart`() =
        runTest {
            val state = newViewModel().loaded()

            assertEquals(ProjectsPhase.Ready, state.phase)
            assertEquals(listOf("diario", "Açaí", "agent-skills", "timeline_project"), state.projects.map { it.project.name })
            assertEquals(listOf(null, null, "ana/agent-skills", "ana/braid"), state.projects.map { it.repository })
            assertEquals(
                listOf(emptyList(), listOf("mesa-linux"), emptyList(), listOf("mesa-linux", "notebook")),
                state.projects.map {
                    it.computers.map { c ->
                        c.name
                    }
                },
            )
            // Um projeto não libera nada: as liberações são as da conta, lidas de outra rota.
            val rows = checkNotNull(state.grants).rows
            assertEquals(7, rows.size)
            assertTrue(state.showGrants)
            assertFalse(state.grantsFailed)
        }

    @Test
    fun `a grant of a repository that is in no project is still listed and removable`() =
        runTest {
            backend.route("DELETE", "$REPOSITORIES/zed/lib", status(204))
            val viewModel = newViewModel()
            val state = viewModel.loaded()
            val row = checkNotNull(state.grants).rows.first { it.repository == "zed/lib" && it.permission == null }
            assertTrue(state.projects.none { it.repository == "zed/lib" })

            viewModel.remove(row)
            val after = viewModel.state.first { it.removing == null && it.announcement.isNotEmpty() }

            assertEquals(1, backend.requestsTo("DELETE", "$REPOSITORIES/zed/lib").size)
            assertTrue(checkNotNull(after.grants).rows.none { it.key == row.key })
            assertEquals(RepositoryTexts.removed(row.action, "zed/lib"), after.announcement)
            assertNull(after.grantProblem)
        }

    @Test
    fun `removing a permission revokes only that operation`() =
        runTest {
            backend.route("DELETE", "$PERMISSIONS/github/pull_request.merge/zed/tool", status(204))
            val viewModel = newViewModel()
            val row = checkNotNull(viewModel.loaded().grants).rows.first { it.permission?.operation == "pull_request.merge" }

            viewModel.remove(row)
            val after = viewModel.state.first { it.removing == null && it.announcement.isNotEmpty() }

            assertEquals(1, backend.requestsTo("DELETE", "$PERMISSIONS/github/pull_request.merge/zed/tool").size)
            assertTrue(backend.requestsTo("DELETE", "$REPOSITORIES/zed/tool").isEmpty())
            assertEquals(6, checkNotNull(after.grants).rows.size)
        }

    @Test
    fun `a removal that fails keeps the row and says which one failed`() =
        runTest {
            backend.route("DELETE", "$REPOSITORIES/ana/app", MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            val viewModel = newViewModel()
            val row = checkNotNull(viewModel.loaded().grants).rows.first { it.repository == "ana/app" && it.permission == null }

            viewModel.remove(row)
            val after = viewModel.state.first { it.removing == null && it.grantProblem != null }

            assertEquals(RepositoryTexts.removeFailed(row.action, "ana/app"), after.grantProblem)
            assertEquals(7, checkNotNull(after.grants).rows.size)
        }

    @Test
    fun `without any grant the section does not show, and when reading it fails the projects still show`() =
        runTest {
            backend.route("GET", REPOSITORIES, fixture("external-repositories-empty"))
            backend.route("GET", PERMISSIONS, fixture("external-permissions-empty"))
            val empty = newViewModel().loaded()
            assertFalse(empty.showGrants)
            assertEquals(4, empty.projects.size)

            backend.route("GET", PERMISSIONS, status(500))
            val viewModel = newViewModel()
            val failed = viewModel.loaded()
            assertTrue(failed.grantsFailed)
            assertTrue(failed.showGrants)
            assertEquals(ProjectsPhase.Ready, failed.phase)
            assertEquals(4, failed.projects.size)

            backend.route("GET", PERMISSIONS, fixture("external-permissions-mixed"))
            viewModel.retryGrants()
            assertFalse(viewModel.state.first { !it.grantsFailed }.grantsFailed)
        }

    @Test
    fun `when the projects fail the screen says so and the grants stay readable, and trying again reads them`() =
        runTest {
            backend.route("GET", PROJECTS, status(500))
            val viewModel = newViewModel()
            val failed = viewModel.loaded()
            assertEquals(ProjectsPhase.Failed, failed.phase)
            assertNotNull(failed.grants)

            backend.route("GET", PROJECTS, fixture("projects-list"))
            viewModel.retry()
            assertEquals(
                4,
                viewModel.state
                    .first { it.phase == ProjectsPhase.Ready }
                    .projects.size,
            )
        }

    @Test
    fun `a session that ran out asks to sign in again`() =
        runTest {
            backend.route("GET", PROJECTS, status(401))
            assertEquals(ProjectsPhase.Expired, newViewModel().state.first { it.phase == ProjectsPhase.Expired }.phase)
        }

    @Test
    fun `coming back to the screen reads again, and the first time does not`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.setVisible(true)
            assertEquals(1, backend.requestsTo("GET", PROJECTS).size)

            viewModel.setVisible(false)
            viewModel.setVisible(true)
            withContext(Dispatchers.Default) {
                withTimeout(5_000) {
                    while (backend.requestsTo("GET", PROJECTS).size < 2 ||
                        backend.requestsTo("GET", REPOSITORIES).size < 2
                    ) {
                        delay(5)
                    }
                }
            }
            assertEquals(2, backend.requestsTo("GET", PROJECTS).size)
        }
}
