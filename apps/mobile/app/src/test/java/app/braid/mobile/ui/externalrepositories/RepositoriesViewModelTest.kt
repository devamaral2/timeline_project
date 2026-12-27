package app.braid.mobile.ui.externalrepositories

import app.braid.mobile.data.externalrepositories.DefaultExternalRepositoriesRepository
import app.braid.mobile.data.externalrepositories.ExternalRepositoriesApi
import app.braid.mobile.domain.externalrepositories.RepositoryTexts
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.flow.first
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

private const val REPOSITORIES = "/api/ai/repositories"
private const val PERMISSIONS = "/api/ai/permissions"

/** A conexão que cai no meio: sem internet, o app só vê a chamada falhar. */
private fun offline() = MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)

/** "Repositórios" pela rede: os escolhidos e as permissões vêm do `MockWebServer`, com as fixtures do contrato. */
class RepositoriesViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<RepositoriesViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", REPOSITORIES, fixture("external-repositories-mixed"))
        backend.route("GET", PERMISSIONS, fixture("external-permissions-mixed"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): RepositoriesViewModel =
        RepositoriesViewModel(
            DefaultExternalRepositoriesRepository(graph.apis.create(ExternalRepositoriesApi::class.java)),
        ).also(created::add)

    private suspend fun RepositoriesViewModel.settled() = state.first { it.phase != RepositoriesPhase.Loading }

    private fun RepositoriesViewModel.names() = state.value.repositories.map { it.repository }

    @Test
    fun `it lists the chosen repositories and what was always allowed`() =
        runTest {
            val state = newViewModel().settled()

            assertEquals(RepositoriesPhase.Ready, state.phase)
            assertEquals(listOf("ana/app", "ana/site", "zed/lib"), state.repositories.map { it.repository })
            assertEquals(listOf<Boolean?>(false, true, null), state.repositories.map { it.isPublic })
            assertEquals(
                listOf(
                    "Fazer commit na branch principal",
                    "Comentar uma issue ou um pull request",
                    "Abrir o pull request de uma branch do agente",
                    "Fazer o merge de um pull request",
                ),
                state.permissions.map { it.action },
            )
            // Só a linha "Livre" de um repositório escolhido segue liberada sem a permissão.
            assertEquals(listOf(false, true, false, false), state.permissions.map(state::stillChosen))
        }

    @Test
    fun `with nothing chosen and nothing allowed both lists are empty`() =
        runTest {
            backend.route("GET", REPOSITORIES, fixture("external-repositories-empty"))
            backend.route("GET", PERMISSIONS, fixture("external-permissions-empty"))

            val state = newViewModel().settled()

            assertEquals(RepositoriesPhase.Ready, state.phase)
            assertTrue(state.repositories.isEmpty())
            assertTrue(state.permissions.isEmpty())
        }

    @Test
    fun `without connection it says so, and trying again reads the lists`() =
        runTest {
            backend.route("GET", REPOSITORIES, offline())
            val viewModel = newViewModel()

            assertEquals(RepositoriesPhase.Failed, viewModel.settled().phase)

            backend.route("GET", REPOSITORIES, fixture("external-repositories-mixed"))
            viewModel.retry()
            val after = viewModel.state.first { it.phase == RepositoriesPhase.Ready }

            assertEquals(3, after.repositories.size)
        }

    @Test
    fun `a server error on either list is the error state`() =
        runTest {
            backend.route("GET", PERMISSIONS, status(500))

            assertEquals(RepositoriesPhase.Failed, newViewModel().settled().phase)
        }

    @Test
    fun `a reread that fails keeps the lists and only warns`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            backend.route("GET", PERMISSIONS, offline())
            viewModel.refresh()
            val after = viewModel.state.first { !it.refreshing }

            assertEquals(RepositoriesPhase.Ready, after.phase)
            assertEquals(RepositoryTexts.LIST_FAILURE, after.listError)
            assertEquals(4, after.permissions.size)

            backend.route("GET", PERMISSIONS, fixture("external-permissions-empty"))
            viewModel.refresh()
            val recovered = viewModel.state.first { !it.refreshing }

            assertNull(recovered.listError)
            assertTrue(recovered.permissions.isEmpty())
        }

    @Test
    fun `a session that ran out asks to sign in again`() =
        runTest {
            backend.route("GET", REPOSITORIES, status(401))

            assertEquals(RepositoriesPhase.Expired, newViewModel().settled().phase)
        }

    @Test
    fun `back from another screen it reads the lists again`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.setVisible(true)

            backend.route("GET", REPOSITORIES, fixture("external-repositories-private"))
            viewModel.setVisible(false)
            viewModel.setVisible(true)
            viewModel.state.first { it.repositories.size == 1 }

            assertEquals(listOf("ana/app"), viewModel.names())
        }

    private fun puts(path: String) = backend.requestsTo("PUT", path).map { it.body.clone().readUtf8() }

    private suspend fun RepositoriesViewModel.addAndWait(value: String) {
        type(value)
        submit()
        state.first { !it.adding }
    }

    @Test
    fun `a private repository is chosen at once and enters the list by name`() =
        runTest {
            backend.route("PUT", "$REPOSITORIES/Bia/API", fixture("external-repository-chosen"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.addAndWait("  Bia/API ")

            assertEquals(listOf("ana/app", "ana/site", "bia/api", "zed/lib"), viewModel.names())
            assertEquals("", viewModel.state.value.draft)
            assertEquals("bia/api escolhido.", viewModel.state.value.announcement)
            assertNull(viewModel.state.value.warning)
            // Sem aviso lido, o corpo não leva "confirmed".
            assertEquals(listOf("{}"), puts("$REPOSITORIES/Bia/API"))
        }

    @Test
    fun `a public repository is chosen only after the warning is read and accepted`() =
        runTest {
            backend.route(
                "PUT",
                "$REPOSITORIES/ana/blog",
                fixture("external-repository-refusal-public", 409),
                fixture("external-repository-chosen-public"),
            )
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.addAndWait("ana/blog")
            val warning = checkNotNull(viewModel.state.value.warning)

            assertEquals("ana/blog", warning.repository)
            assertEquals(RepositoryWarning.Public, warning.reason)
            assertEquals(3, viewModel.state.value.repositories.size)
            assertNull(viewModel.state.value.problem)

            viewModel.confirm()
            val after = viewModel.state.first { it.warning == null }

            assertEquals(true, after.repositories.single { it.repository == "ana/blog" }.isPublic)
            assertEquals("", after.draft)
            assertEquals(listOf("{}", """{"confirmed":true}"""), puts("$REPOSITORIES/ana/blog"))
        }

    @Test
    fun `the warning of what could not be checked is another, and cancelling chooses nothing`() =
        runTest {
            backend.route("PUT", "$REPOSITORIES/ana/blog", fixture("external-repository-refusal-unknown", 409))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.addAndWait("ana/blog")
            assertEquals(
                RepositoryWarning.Unknown,
                viewModel.state.value.warning
                    ?.reason,
            )
            viewModel.cancelWarning()

            assertNull(viewModel.state.value.warning)
            // O digitado fica, para corrigir ou tentar outra vez.
            assertEquals("ana/blog", viewModel.state.value.draft)
            assertEquals(3, viewModel.state.value.repositories.size)
            assertEquals(1, puts("$REPOSITORIES/ana/blog").size)
        }

    @Test
    fun `a confirmation that fails keeps the warning open to try again`() =
        runTest {
            backend.route("PUT", "$REPOSITORIES/ana/blog", fixture("external-repository-refusal-public", 409))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.addAndWait("ana/blog")

            backend.route("PUT", "$REPOSITORIES/ana/blog", offline())
            viewModel.confirm()
            val failed = viewModel.state.first { it.warning?.busy == false && it.warning.failed }

            assertEquals(3, failed.repositories.size)

            backend.route("PUT", "$REPOSITORIES/ana/blog", fixture("external-repository-chosen-public"))
            viewModel.confirm()
            viewModel.state.first { it.warning == null }

            assertEquals(4, viewModel.state.value.repositories.size)
        }

    @Test
    fun `what is not owner and name is refused without calling the server`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            listOf("app", "ana/app/x", "ana/", "ana/..", "an a/app").forEach { value ->
                viewModel.addAndWait(value)
                assertEquals(value, RepositoryTexts.INVALID, viewModel.state.value.problem)
                assertEquals(value, viewModel.state.value.draft)
            }
            viewModel.type("ana/ap")
            assertNull(viewModel.state.value.problem)
            assertTrue(backend.requests.none { it.method == "PUT" })
        }

    @Test
    fun `choosing without connection, or refused for another reason, says it failed and keeps what was typed`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            listOf(offline(), fixture("external-repository-refusal-other", 409)).forEach { answer ->
                backend.route("PUT", "$REPOSITORIES/ana/blog", answer)
                viewModel.addAndWait("ana/blog")

                assertEquals(RepositoryTexts.ADD_FAILED, viewModel.state.value.problem)
                assertEquals("ana/blog", viewModel.state.value.draft)
                assertNull(viewModel.state.value.warning)
            }
        }

    @Test
    fun `a session that ran out while choosing asks to sign in again`() =
        runTest {
            backend.route("PUT", "$REPOSITORIES/ana/blog", fixture("external-repository-refusal-public", 409), status(401))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.addAndWait("ana/blog")

            viewModel.confirm()
            val after = viewModel.state.first { it.phase == RepositoriesPhase.Expired }

            assertNull(after.warning)
        }

    private fun RepositoriesViewModel.permission(
        operation: String,
        target: String,
    ) = state.value.permissions.single { it.operation == operation && it.target == target }

    private fun RepositoriesViewModel.operations() = state.value.permissions.map { "${it.operation} ${it.target}" }

    @Test
    fun `a chosen repository leaves the list at once, and its free permission stops being covered`() =
        runTest {
            backend.route("DELETE", "$REPOSITORIES/ana/app", status(204))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.remove("ana/app")
            val after = viewModel.state.first { it.repositories.size == 2 }

            assertEquals(listOf("ana/site", "zed/lib"), viewModel.names())
            assertEquals("ana/app removido.", after.announcement)
            // As permissões dele ficam, e agora remover faz o agente voltar a perguntar.
            assertEquals(4, after.permissions.size)
            assertTrue(after.permissions.none(after::stillChosen))
            assertEquals(1, backend.requestsTo("DELETE", "$REPOSITORIES/ana/app").size)
        }

    @Test
    fun `a permission is removed by its service, operation and repository, and only its line leaves`() =
        runTest {
            val path = "$PERMISSIONS/github/commit.default_branch/ana/app"
            backend.route("DELETE", path, status(204))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.revoke(viewModel.permission("commit.default_branch", "ana/app"))
            val after = viewModel.state.first { it.permissions.size == 3 }

            assertEquals(
                listOf("issue.comment ana/app", "pull_request.create bia/web", "pull_request.merge zed/tool"),
                viewModel.operations(),
            )
            assertEquals(
                "Permissão removida: o agente volta a perguntar antes de “Fazer commit na branch principal” em ana/app.",
                after.announcement,
            )
            assertEquals(1, backend.requestsTo("DELETE", path).size)
        }

    @Test
    fun `removing a free permission of a chosen repository says it is still allowed`() =
        runTest {
            backend.route("DELETE", "$PERMISSIONS/github/issue.comment/ana/app", status(204))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.revoke(viewModel.permission("issue.comment", "ana/app"))
            val after = viewModel.state.first { it.permissions.size == 3 }

            assertEquals(
                "Permissão removida: “Comentar uma issue ou um pull request” em ana/app " +
                    "continua liberada pelo repositório escolhido.",
                after.announcement,
            )
        }

    @Test
    fun `a removal without connection keeps the line and says it failed`() =
        runTest {
            backend.route("DELETE", "$REPOSITORIES/ana/app", offline())
            backend.route("DELETE", "$PERMISSIONS/github/issue.comment/ana/app", offline())
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.remove("ana/app")
            viewModel.revoke(viewModel.permission("issue.comment", "ana/app"))
            val failed = viewModel.state.first { it.removeProblem != null && it.permissionProblem != null }

            assertEquals("Não foi possível remover ana/app. Tente de novo.", failed.removeProblem)
            assertEquals(
                "Não foi possível remover “Comentar uma issue ou um pull request” em ana/app. Tente de novo.",
                failed.permissionProblem,
            )
            assertEquals(3, failed.repositories.size)
            assertEquals(4, failed.permissions.size)

            backend.route("DELETE", "$REPOSITORIES/ana/app", status(204))
            viewModel.remove("ana/app")
            val after = viewModel.state.first { it.repositories.size == 2 }

            assertNull(after.removeProblem)
        }

    @Test
    fun `a session that ran out while removing asks to sign in again`() =
        runTest {
            backend.route("DELETE", "$PERMISSIONS/github/issue.comment/ana/app", status(401))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.revoke(viewModel.permission("issue.comment", "ana/app"))

            viewModel.state.first { it.phase == RepositoriesPhase.Expired }
        }

    @Test
    fun `a reading that started before a removal does not bring the line back`() =
        runTest {
            val gate = CountDownLatch(1)
            backend.route("DELETE", "$REPOSITORIES/ana/app", status(204))
            val viewModel = newViewModel()
            viewModel.settled()
            backend.route("GET", REPOSITORIES) {
                gate.await(5, TimeUnit.SECONDS)
                fixture("external-repositories-mixed")
            }

            viewModel.refresh()
            viewModel.remove("ana/app")
            viewModel.state.first { it.repositories.size == 2 }
            gate.countDown()
            val after = viewModel.state.first { !it.refreshing }

            assertEquals(listOf("ana/site", "zed/lib"), after.repositories.map { it.repository })
        }
}
