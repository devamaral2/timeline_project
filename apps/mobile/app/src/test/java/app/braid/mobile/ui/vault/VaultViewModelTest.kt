package app.braid.mobile.ui.vault

import app.braid.mobile.data.connections.CustomProvidersApi
import app.braid.mobile.data.connections.DefaultCustomProvidersRepository
import app.braid.mobile.data.providers.DefaultProvidersRepository
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.domain.vault.vaultKeyPlace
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val LIST = "/api/ai/vault"
private const val PROVIDERS = "/api/ai/providers"
private const val CUSTOM_PROVIDERS = "/api/ai/custom-providers"

/** O Vault pela rede: as chaves salvas e a remoção; a lista do vault e a do catálogo vêm do `MockWebServer`, com as fixtures do contrato. */
@OptIn(ExperimentalCoroutinesApi::class)
class VaultViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<VaultViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", LIST, fixture("vault-empty"))
        backend.route("GET", PROVIDERS, fixture("providers-mixed"))
        backend.route("GET", CUSTOM_PROVIDERS, fixture("custom-providers-empty"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): VaultViewModel =
        VaultViewModel(
            DefaultVaultRepository(graph.apis.create(VaultApi::class.java)),
            DefaultProvidersRepository(graph.apis.create(ProvidersApi::class.java)),
            DefaultCustomProvidersRepository(graph.apis.create(CustomProvidersApi::class.java)),
        ).also(created::add)

    private suspend fun VaultViewModel.settled() = state.first { it.phase != VaultPhase.Loading }

    private fun VaultViewModel.key(name: String) = state.value.keys.single { it.name == name }

    private fun reads(): Int = backend.requestsTo("GET", LIST).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) { withTimeout(5_000) { while (reads() < count) delay(5) } }

    private fun TestScope.pass(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `it lists only what was saved, the keys of the vault and of the providers, by name`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-mixed"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(VaultPhase.Ready, state.phase)
            // Sem chave salva, a linha não aparece; a do provedor do catálogo entra junto, em ordem de nome.
            assertEquals(
                listOf("Anthropic", "Cerebras", "Composio", "Exa", "Firecrawl", "Mistral", "OpenAI", "OpenRouter"),
                state.keys.map { it.label },
            )
            assertTrue(state.keys.none { it.name == "github" || it.name == "ai-memory" })
            assertEquals("cerebras", state.keys.single { it.label == "Cerebras" }.name)
        }

    @Test
    fun `the key of a provider the person added shows with its name`() =
        runTest {
            backend.route("GET", CUSTOM_PROVIDERS, fixture("custom-providers-connected"))
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))

            val saved = newViewModel().settled().keys.single()

            assertEquals("Modelos do Exemplo", saved.label)
            assertEquals(VaultTexts.CONNECTIONS_PLACE, vaultKeyPlace(saved.name))
        }

    @Test
    fun `with nothing saved the list is empty and says so`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            val state = newViewModel().settled()

            assertEquals(VaultPhase.Ready, state.phase)
            assertTrue(state.keys.isEmpty())
        }

    @Test
    fun `reading the screen neither sends nor removes a key`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-mixed"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.refresh()
            viewModel.state.first { !it.refreshing }

            assertTrue(backend.requestsTo("PUT", "/api/ai/vault/openai").isEmpty())
            assertTrue(backend.requestsTo("DELETE", "/api/ai/vault/openai").isEmpty())
        }

    @Test
    fun `a key is removed only after the confirmation, and its line leaves the list`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            backend.route("GET", LIST, fixture("vault-composio-valid"), fixture("vault-empty"))
            backend.route("DELETE", "$LIST/composio", status(204))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.askRemove("composio")
            assertEquals(
                "do Composio",
                viewModel.state.value.removal
                    ?.of,
            )
            viewModel.cancelRemove()
            assertNull(viewModel.state.value.removal)
            assertTrue(backend.requestsTo("DELETE", "$LIST/composio").isEmpty())

            viewModel.askRemove("composio")
            viewModel.remove()
            val after = viewModel.state.first { it.keys.isEmpty() }

            assertEquals("Chave do Composio removida.", after.announcement)
            assertNull(after.removal)
            assertEquals(1, backend.requestsTo("DELETE", "$LIST/composio").size)
        }

    @Test
    fun `a removal that failed keeps the key and says so in the confirmation`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-composio-valid"))
            backend.route("DELETE", "$LIST/composio", status(503))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.askRemove("composio")
            viewModel.remove()
            val failed = viewModel.state.first { it.removal?.failed == true }

            assertEquals(false, failed.removal?.busy)
            assertTrue(failed.keys.any { it.name == "composio" })
        }

    @Test
    fun `without network the first read fails and trying again works`() =
        runTest {
            var offline = true
            backend.route("GET", LIST) {
                if (offline) MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) else fixture("vault-empty")
            }
            val viewModel = newViewModel()

            val failed = viewModel.settled()
            assertEquals(VaultPhase.Failed, failed.phase)

            offline = false
            viewModel.retry()

            assertEquals(VaultPhase.Ready, viewModel.state.first { it.phase == VaultPhase.Ready }.phase)
        }

    @Test
    fun `while a key is being checked it re-reads every second, only on screen, and stops at the answer`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-saved-pending"), fixture("vault-saved-pending"), fixture("vault-saved-accepted"))
            val viewModel = newViewModel()
            viewModel.settled()

            pass(10_000)
            assertEquals(1, reads())

            viewModel.setVisible(true)
            pass(999)
            assertEquals(1, reads())
            pass(1)
            awaitReads(2)
            // A resposta chega numa thread de rede; só então o próximo segundo começa a contar.
            withContext(Dispatchers.Default) { delay(100) }
            pass(1_000)
            val done = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals("OpenRouter: chave válida, termina em z9z9.", done.announcement)
            pass(60_000)
            assertEquals(3, reads())
        }

    @Test
    fun `out of sight it stops reading, and a failed re-read keeps the list with a warning`() =
        runTest {
            var broken = false
            backend.route("GET", LIST) { if (broken) status(503) else fixture("vault-saved-pending") }
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.setVisible(true)
            broken = true
            pass(1_000)
            val warned = viewModel.state.first { it.listError != null }

            assertEquals(VaultPhase.Ready, warned.phase)
            assertEquals(VaultTexts.LIST_FAILURE, warned.listError)
            assertEquals("z9z9", viewModel.key("openrouter").candidate?.lastFour)

            viewModel.setVisible(false)
            val before = reads()
            pass(60_000)
            assertEquals(before, reads())
        }

    @Test
    fun `coming back from Provedores reads the keys again, because a key saved there is not on the screen yet`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-empty"), fixture("vault-saved-accepted"))
            val viewModel = newViewModel()
            viewModel.settled()
            assertTrue(
                viewModel.state.value.keys
                    .none { it.name == "openrouter" && it.current?.lastFour == "z9z9" },
            )

            viewModel.setVisible(true)
            viewModel.setVisible(false)
            viewModel.setVisible(true)
            awaitReads(2)

            viewModel.state.first { state -> state.keys.any { it.name == "openrouter" && it.current?.lastFour == "z9z9" } }
        }

    @Test
    fun `an expired session says so without signing out, and signing in again only reads again`() =
        runTest {
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            backend.route("GET", LIST, fixture("vault-empty"), status(401))
            // O Auth fora do ar na primeira renovação; de volta, ele recusa a segunda.
            backend.route("POST", "/auth/token/refresh", status(500), status(401))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.refresh()
            val expired = viewModel.state.first { it.phase == VaultPhase.Expired }

            assertEquals(VaultPhase.Expired, expired.phase)
            assertTrue(graph.storage.session != null)

            viewModel.retry()
            graph.sessionRepository.state.first { it == SessionState.SignedOut }

            assertNull(graph.storage.session)
            assertTrue(backend.requestsTo("POST", "/auth/logout").isEmpty())
        }
}
