package app.braid.mobile.ui.connections

import app.braid.mobile.data.connections.ConnectionsApi
import app.braid.mobile.data.connections.DefaultConnectionsRepository
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.detailLine
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

private const val LIST = "/api/ai/connections"
private const val TOOLKITS = "/api/ai/connections/toolkits"
private val GITHUB = Toolkit(slug = "github", name = "GitHub", logo = null, description = null)
private val EXA = Toolkit(slug = "exa", name = "Exa", logo = null, description = null)

/**
 * As Conexões do Composio pela rede: as quatro rotas (`GET` das contas, `GET` do catálogo, `POST` de ligar e
 * `DELETE` da conta) vêm do `MockWebServer` com as fixtures geradas dos schemas do contrato.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConnectionsViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ConnectionsViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", LIST, fixture("connections-list"))
        // O catálogo responde como a API: os mais usados sem texto, e só o GitHub quando o texto é "git".
        backend.route("GET", TOOLKITS) { request ->
            fixture(
                if (request.requestUrl?.queryParameter("query").isNullOrEmpty()) "connections-toolkits" else "connections-toolkits-github",
            )
        }
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): ConnectionsViewModel =
        ConnectionsViewModel(DefaultConnectionsRepository(graph.apis.create(ConnectionsApi::class.java))).also(created::add)

    private suspend fun ConnectionsViewModel.ready() = state.first { it.phase == ConnectionsPhase.Ready && it.toolkits != null }

    @Test
    fun `it lists the connected accounts with their situation and the most used services`() =
        runTest {
            val viewModel = newViewModel()

            val state = viewModel.ready()

            assertEquals(listOf("Gmail", "Notion"), state.connections.map { it.toolkit.name })
            assertEquals(listOf("pessoal · Conectada", "Expirada — reconecte"), state.connections.map { it.detailLine() })
            assertEquals(ConnectionStatus.Expired, state.connections.last().status)
            assertEquals(listOf("gmail", "notion", "github"), state.toolkits?.map { it.slug })
            assertEquals(setOf("gmail", "notion"), state.connectedSlugs)
            assertEquals(
                "https://logos.composio.dev/api/gmail",
                state.connections
                    .first()
                    .toolkit.logo,
            )
            assertNull(
                state.connections
                    .last()
                    .toolkit.logo,
            )
            assertNull(state.notice)
            assertEquals(1, backend.requestsTo("GET", LIST).size)
            val catalog = backend.requestsTo("GET", TOOLKITS).single()
            assertEquals("", catalog.requestUrl?.queryParameter("query"))
        }

    @Test
    fun `without the Composio key it says so and never asks for the catalog`() =
        runTest {
            backend.route("GET", LIST, fixture("connections-unconfigured"))
            val viewModel = newViewModel()

            val state = viewModel.state.first { it.phase == ConnectionsPhase.Unconfigured }

            assertTrue(state.connections.isEmpty())
            assertNull(state.toolkits)
            assertTrue(backend.requestsTo("GET", TOOLKITS).isEmpty())

            // A chave colada na tela foi aceita: as contas e o catálogo vêm sem outro toque.
            backend.route("GET", LIST, fixture("connections-list"))
            viewModel.keyReady()
            assertEquals(2, viewModel.ready().connections.size)
        }

    @Test
    fun `a connect refused for lack of the person's key shows what is missing`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.ready()
            backend.route("POST", LIST, status(409))
            backend.route("GET", LIST, fixture("connections-unconfigured"))

            viewModel.connect(GITHUB)

            val state = viewModel.state.first { it.phase == ConnectionsPhase.Unconfigured && it.busy == null }
            assertTrue(state.connections.isEmpty())
        }

    @Test
    fun `an empty account list is ready, with no notice`() =
        runTest {
            backend.route("GET", LIST, fixture("connections-empty"))
            val viewModel = newViewModel()

            val state = viewModel.ready()

            assertTrue(state.connections.isEmpty())
            assertNull(state.notice)
        }

    @Test
    fun `a failed first read shows the failure and nothing to connect`() =
        runTest {
            backend.route("GET", LIST, status(500))
            val viewModel = newViewModel()

            val state = viewModel.state.first { it.phase == ConnectionsPhase.Failed }

            assertEquals(ConnectionsNotice(CONNECTIONS_FAILURE, ok = false), state.notice)
            assertTrue(backend.requestsTo("GET", TOOLKITS).isEmpty())
        }

    @Test
    fun `typing searches the catalog with the text after the pause`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.setQuery("git")

            val state = viewModel.state.first { it.toolkits?.map { toolkit -> toolkit.slug } == listOf("github") }
            assertEquals("git", state.query)
            assertFalse(state.searchFailed)
            assertEquals(
                "git",
                backend
                    .requestsTo("GET", TOOLKITS)
                    .last()
                    .requestUrl
                    ?.queryParameter("query"),
            )
        }

    @Test
    fun `a failed catalog search is flagged without losing the accounts`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.ready()
            backend.route("GET", TOOLKITS, status(500))

            viewModel.setQuery("git")

            val state = viewModel.state.first { it.searchFailed }
            assertEquals(2, state.connections.size)
        }

    @Test
    fun `connecting posts only the service and hands out the Connect Link`() =
        runTest {
            backend.route("POST", LIST, fixture("connections-start-result"))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.connect(GITHUB)
            val link = viewModel.links.first()

            assertEquals("https://connect.composio.dev/link/lk_abc123", link)
            val request = backend.requestsTo("POST", LIST).single()
            // O app não manda `callbackUrl`: o corpo é exatamente o `startComposioConnectionInput` da fixture.
            assertEquals(Fixtures.json("connections-start-input"), Json.parseToJsonElement(request.body.readUtf8()))
            assertNull(request.getHeader("Idempotency-Key"))
            assertNull(viewModel.state.first { it.busy == null }.busy)
        }

    /** O diálogo do Exa aberto, com a chave já colada. */
    private suspend fun ConnectionsViewModel.askedForExa(): AskedServiceKey {
        backend.route("POST", LIST, fixture("connections-start-key"))
        connect(EXA)
        val asked = checkNotNull(state.first { it.asking != null && it.busy == null }.asking)
        typeKey(asked.form.fields.first(), " exa-0123456789 ")
        return asked
    }

    @Test
    fun `a service without login asks for its key here, and the account shows up once saved`() =
        runTest {
            val saved = AtomicBoolean(false)
            backend.route("GET", LIST) { fixture(if (saved.get()) "connections-list-with-exa" else "connections-list") }
            val viewModel = newViewModel()
            viewModel.ready()

            val asked = viewModel.askedForExa()

            assertEquals("Exa", asked.service.name)
            assertEquals("https://dashboard.exa.ai/api-keys", asked.form.helpUrl)
            assertFalse(asked.draft.canSave(asked.form))
            // O endereço vem sugerido no campo à vista.
            assertEquals("https://api.exa.ai", asked.draft.value(asked.form.fields.last()))
            assertFalse(
                viewModel.state.value
                    .toString()
                    .contains("exa-0123456789"),
            )

            backend.route("POST", LIST) {
                saved.set(true)
                fixture("connections-start-connected")
            }
            viewModel.saveKey()
            val state = viewModel.state.first { it.connections.size == 3 }

            assertNull(state.asking)
            assertEquals(ConnectionsNotice(ServiceKeyTexts.saved("Exa"), ok = true), state.notice)
            val request = backend.requestsTo("POST", LIST).last()
            assertEquals(Fixtures.json("connections-start-key-input"), Json.parseToJsonElement(request.body.readUtf8()))
        }

    @Test
    fun `a key the Composio refuses stays in the field, with the reason, until the person tries again`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.ready()
            val asked = viewModel.askedForExa()
            val key = asked.form.fields.first()

            backend.route("POST", LIST, status(422), status(502))
            viewModel.saveKey()
            val refused = checkNotNull(viewModel.state.first { it.asking?.draft?.problem != null }.asking).draft
            assertEquals(ServiceKeyTexts.REJECTED, refused.problem)
            assertEquals(" exa-0123456789 ", refused.value(key))
            assertFalse(refused.saving)

            viewModel.saveKey()
            val failed = viewModel.state.first { it.asking?.draft?.problem == ServiceKeyTexts.FAILED }
            assertNull(failed.notice)

            viewModel.typeKey(key, "outra")
            assertNull(
                viewModel.state.value.asking
                    ?.draft
                    ?.problem,
            )
            viewModel.dismissKey()
            assertNull(viewModel.state.value.asking)
        }

    @Test
    fun `without the Composio key the dialog gives way to the screen that asks for it`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.ready()
            viewModel.askedForExa()
            backend.route("GET", LIST, fixture("connections-unconfigured"))
            backend.route("POST", LIST, status(409))

            viewModel.saveKey()

            assertNull(viewModel.state.first { it.phase == ConnectionsPhase.Unconfigured }.asking)
        }

    @Test
    fun `a connect answer that says nothing to do is a failure`() =
        runTest {
            backend.route("POST", LIST, fixture("connections-start-connected"))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.connect(GITHUB)

            val state = viewModel.state.first { it.notice != null && it.busy == null }
            assertEquals(ConnectionsNotice(CONNECTIONS_START_FAILURE, ok = false), state.notice)
        }

    @Test
    fun `a failed connect says so and nothing opens`() =
        runTest {
            backend.route("POST", LIST, status(502))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.connect(GITHUB)

            val state = viewModel.state.first { it.notice != null && it.busy == null }
            assertEquals(ConnectionsNotice(CONNECTIONS_START_FAILURE, ok = false), state.notice)
        }

    @Test
    fun `disconnecting asks for confirmation first and then removes the row`() =
        runTest {
            // Depois da desconexão o servidor já não tem a conta: é o que a releitura traz.
            val deleted = AtomicBoolean(false)
            backend.route("DELETE", "$LIST/ca_gmail") {
                deleted.set(true)
                MockResponse().setResponseCode(204)
            }
            backend.route("GET", LIST) {
                fixture(if (deleted.get()) "connections-list-without-gmail" else "connections-list")
            }
            val viewModel = newViewModel()
            val gmail = viewModel.ready().connections.first()

            viewModel.disconnect(gmail)

            assertEquals("ca_gmail", viewModel.state.value.confirming)
            assertTrue(backend.requestsTo("DELETE", "$LIST/ca_gmail").isEmpty())

            viewModel.disconnect(gmail)
            // A tela fica com o que a releitura depois da desconexão traz (o Notion reconectado só vem dela).
            val state = viewModel.state.first { it.connections.singleOrNull()?.status == ConnectionStatus.Active }

            assertEquals(1, backend.requestsTo("DELETE", "$LIST/ca_gmail").size)
            assertEquals(listOf("Notion"), state.connections.map { it.toolkit.name })
            assertEquals(ConnectionsNotice("Gmail desconectado.", ok = true), state.notice)
            assertNull(state.confirming)
        }

    @Test
    fun `a failed disconnect keeps the row and says so`() =
        runTest {
            backend.route("DELETE", "$LIST/ca_notion", status(500))
            val viewModel = newViewModel()
            val notion = viewModel.ready().connections.last()

            viewModel.disconnect(notion)
            viewModel.disconnect(notion)
            val state = viewModel.state.first { it.notice != null && it.busy == null }

            assertEquals(ConnectionsNotice(CONNECTIONS_DISCONNECT_FAILURE, ok = false), state.notice)
            assertEquals(2, state.connections.size)
            assertNull(state.confirming)
        }

    @Test
    fun `coming back to the foreground reads the accounts again`() =
        runTest {
            backend.route("GET", LIST, fixture("connections-list"), fixture("connections-list-reconnected"))
            val viewModel = newViewModel()
            viewModel.ready()

            // Sem ter saído, voltar não relê.
            viewModel.onResume()
            assertEquals(1, backend.requestsTo("GET", LIST).size)

            viewModel.onPause()
            viewModel.onResume()
            val state = viewModel.state.first { s -> s.connections.last().status == ConnectionStatus.Active }

            assertEquals(2, backend.requestsTo("GET", LIST).size)
            assertEquals(ConnectionsPhase.Ready, state.phase)
        }

    @Test
    fun `a failed re-read keeps the accounts on screen and warns`() =
        runTest {
            backend.route("GET", LIST, fixture("connections-list"), status(500))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.onPause()
            viewModel.onResume()
            val state = viewModel.state.first { it.notice != null }

            assertEquals(ConnectionsPhase.Ready, state.phase)
            assertEquals(2, state.connections.size)
        }

    @Test
    fun `a read that started before a disconnect cannot bring the account back`() =
        runTest {
            val viewModel = newViewModel()
            val gmail = viewModel.ready().connections.first()
            val deleted = AtomicBoolean(false)
            backend.route("DELETE", "$LIST/ca_gmail") {
                deleted.set(true)
                MockResponse().setResponseCode(204)
            }
            // As duas leituras ficam paradas no servidor até o teste soltá-las: a do puxar (A), ainda com o Gmail na
            // lista, e a releitura depois da desconexão (B), que já não o traz. Com B parada, só A pode tirar o
            // `refreshing`: é a barreira de que A foi processada.
            val staleEntered = CountDownLatch(1)
            val staleRelease = CountDownLatch(1)
            val reloadEntered = CountDownLatch(1)
            val reloadRelease = CountDownLatch(1)
            val call = AtomicInteger(0)
            backend.route("GET", LIST) {
                val body = fixture(if (deleted.get()) "connections-list-without-gmail" else "connections-list")
                // Sem prazo: cada leitura só segue quando o teste a solta (o `finally` solta as duas se ele falhar).
                when (call.getAndIncrement()) {
                    0 -> {
                        staleEntered.countDown()
                        staleRelease.await()
                    }
                    1 -> {
                        reloadEntered.countDown()
                        reloadRelease.await()
                    }
                }
                body
            }

            try {
                viewModel.refresh()
                assertTrue(withContext(Dispatchers.Default) { staleEntered.await(5, TimeUnit.SECONDS) })
                viewModel.disconnect(gmail)
                viewModel.disconnect(gmail)
                viewModel.state.first { it.notice?.ok == true && it.busy == null }
                assertTrue(withContext(Dispatchers.Default) { reloadEntered.await(5, TimeUnit.SECONDS) })
                assertTrue(viewModel.state.value.refreshing)

                staleRelease.countDown()
                val afterStale = viewModel.state.first { !it.refreshing }
                assertEquals(listOf("Notion"), afterStale.connections.map { it.toolkit.name })
                assertEquals(ConnectionsNotice("Gmail desconectado.", ok = true), afterStale.notice)
            } finally {
                staleRelease.countDown()
                reloadRelease.countDown()
            }

            // A releitura traz o Notion reconectado: só ela muda o estado assim.
            val state = viewModel.state.first { it.connections.singleOrNull()?.status == ConnectionStatus.Active }
            assertEquals(listOf("Notion"), state.connections.map { it.toolkit.name })

            // Uma leitura que começa depois da mutação continua valendo.
            backend.route("GET", LIST, fixture("connections-list-reconnected"))
            viewModel.refresh()
            val reread = viewModel.state.first { !it.refreshing && it.connections.size == 2 }
            assertEquals(ConnectionStatus.Active, reread.connections.last().status)
        }

    @Test
    fun `a pull refresh retries a catalog search that failed earlier`() =
        runTest {
            backend.route("GET", TOOLKITS, status(500))
            val viewModel = newViewModel()
            val failed = viewModel.state.first { it.phase == ConnectionsPhase.Ready && it.searchFailed }
            assertNull(failed.toolkits)
            assertEquals(1, backend.requestsTo("GET", TOOLKITS).size)

            backend.route("GET", TOOLKITS, fixture("connections-toolkits"))
            viewModel.refresh()
            val state = viewModel.state.first { it.toolkits != null && !it.refreshing }

            assertFalse(state.searchFailed)
            assertEquals(listOf("gmail", "notion", "github"), state.toolkits?.map { it.slug })
            assertEquals(2, backend.requestsTo("GET", TOOLKITS).size)

            // Com a busca em dia, as próximas releituras não pedem o catálogo de novo.
            viewModel.refresh()
            viewModel.state.first { !it.refreshing }
            assertEquals(2, backend.requestsTo("GET", TOOLKITS).size)
        }

    @Test
    fun `an unsafe redirectUrl does not emit link and warns`() =
        runTest {
            backend.route("POST", LIST, MockResponse().setBody("""{"kind":"login","redirectUrl":"javascript:alert(1)"}"""))
            val viewModel = newViewModel()
            viewModel.ready()

            viewModel.connect(GITHUB)

            val state = viewModel.state.first { it.notice != null && it.busy == null }
            assertEquals(ConnectionsNotice(CONNECTIONS_START_FAILURE, ok = false), state.notice)
        }
}
