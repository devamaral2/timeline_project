package app.braid.mobile.ui.vault

import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.vault.VaultTexts
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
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
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val LIST = "/api/ai/vault"
private const val OPENROUTER = "/api/ai/vault/openrouter"
private const val OPENAI = "/api/ai/vault/openai"
private const val KEY = "sk-or-v1-0123456789abcdefz9z9"

/** O vault pela rede: as três rotas vêm do `MockWebServer`, com as fixtures geradas do contrato. */
@OptIn(ExperimentalCoroutinesApi::class)
class VaultViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<VaultViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", LIST, fixture("vault-empty"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(): VaultViewModel =
        VaultViewModel(DefaultVaultRepository(graph.apis.create(VaultApi::class.java))).also(created::add)

    private suspend fun VaultViewModel.settled() = state.first { it.phase != VaultPhase.Loading }

    /** Espera a gravação ou o apagar terminar. */
    private suspend fun VaultViewModel.idle() = state.first { it.busy == null }

    private fun VaultViewModel.entry(name: String) = state.value.entries.single { it.name == name }

    private fun reads(): Int = backend.requestsTo("GET", LIST).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) { withTimeout(5_000) { while (reads() < count) delay(5) } }

    private fun TestScope.pass(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `it lists one entry per service, including one the app does not know`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-unknown-name"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(VaultPhase.Ready, state.phase)
            assertEquals(9, state.entries.size)
            assertEquals("mistral", state.entries.last().name)
            assertTrue(state.hasAnyStored)
        }

    @Test
    fun `saving sends the trimmed key only in the body, clears the field and announces it`() =
        runTest {
            backend.route("PUT", OPENROUTER, fixture("vault-saved", code = 202))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("openrouter", "  $KEY\n")
            assertFalse(
                viewModel.state.value
                    .toString()
                    .contains(KEY),
            )
            viewModel.save("openrouter")
            viewModel.idle()

            val request = backend.requestsTo("PUT", OPENROUTER).single()
            assertNull(request.requestUrl?.query)
            val body = Json.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals(setOf("value"), body.keys)
            assertEquals(KEY, body.getValue("value").jsonPrimitive.content)
            val state = viewModel.state.value
            assertEquals("", state.draft("openrouter"))
            assertTrue(state.drafts.isEmpty())
            assertEquals("z9z9", viewModel.entry("openrouter").candidate?.lastFour)
            assertEquals(VaultTexts.savedAnnouncement("OpenRouter", false), state.announcement)
            assertFalse(state.toString().contains(KEY))
        }

    @Test
    fun `an empty or short key is refused on the device and nothing is sent`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("openai", "   ")
            viewModel.save("openai")
            assertEquals(VaultTexts.keyRequired("OpenAI"), viewModel.state.value.formErrors["openai"])

            viewModel.type("openai", "curta")
            assertNull(viewModel.state.value.formErrors["openai"])
            viewModel.save("openai")
            assertEquals(VaultTexts.INVALID_KEY, viewModel.state.value.formErrors["openai"])
            assertEquals("curta", viewModel.state.value.draft("openai"))

            assertTrue(backend.requestsTo("PUT", OPENAI).isEmpty())
        }

    @Test
    fun `the field stops at the contract limit, like the web`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("openai", "a".repeat(5_000))

            assertEquals(
                4_096,
                viewModel.state.value
                    .draft("openai")
                    .length,
            )
        }

    @Test
    fun `a refused save keeps what was typed and says why`() =
        runTest {
            backend.route(
                "PUT",
                OPENROUTER,
                fixture("vault-refusal-invalid", code = 400),
                fixture("vault-refusal-limit", code = 429),
                fixture("vault-refusal-limit-without-wait", code = 429),
                status(500),
                status(503),
            )
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openrouter", KEY)

            val expected =
                listOf(
                    VaultTexts.INVALID_KEY,
                    VaultTexts.rateLimited("30 minutos"),
                    VaultTexts.rateLimited("um pouco"),
                    VaultTexts.SAVE_FAILURE,
                    // Um 503 sem o código do vault é uma falha qualquer: o vault continua pronto.
                    VaultTexts.SAVE_FAILURE,
                )
            for ((index, message) in expected.withIndex()) {
                viewModel.save("openrouter")
                viewModel.idle()
                assertEquals("resposta $index", message, viewModel.state.value.formErrors["openrouter"])
                assertEquals(KEY, viewModel.state.value.draft("openrouter"))
            }
            assertTrue(viewModel.state.value.ready)
        }

    @Test
    fun `a refusal of the service is announced and the previous key stays`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-mixed"), fixture("vault-mixed-swap-rejected"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.setVisible(true)
            pass(1_000)
            val state = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals("OpenAI: a chave nova foi recusada. A chave anterior continua valendo.", state.announcement)
            assertEquals("oa03", viewModel.entry("openai").current?.lastFour)
        }

    @Test
    fun `a save the vault is not ready for says nothing was written and locks the form`() =
        runTest {
            backend.route("PUT", OPENROUTER, fixture("vault-refusal-not-ready", code = 503))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openrouter", KEY)

            viewModel.save("openrouter")
            viewModel.idle()
            viewModel.save("openrouter")
            viewModel.idle()

            val state = viewModel.state.value
            assertFalse(state.ready)
            assertEquals(VaultTexts.NOT_READY_SAVE, state.formErrors["openrouter"])
            assertEquals(1, backend.requestsTo("PUT", OPENROUTER).size)
        }

    @Test
    fun `a server without the vault pair is not ready and nothing is sent`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-not-ready"))
            val viewModel = newViewModel()

            val state = viewModel.settled()
            viewModel.type("openai", KEY)
            viewModel.save("openai")

            assertEquals(VaultPhase.Ready, state.phase)
            assertFalse(state.ready)
            assertTrue(backend.requestsTo("PUT", OPENAI).isEmpty())
        }

    @Test
    fun `deleting asks first and then removes both keys`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-mixed-settled"))
            backend.route("DELETE", OPENAI, MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openai", KEY)

            viewModel.askDelete("openai")
            assertEquals("openai", viewModel.state.value.confirming)
            assertTrue(backend.requestsTo("DELETE", OPENAI).isEmpty())
            viewModel.delete("openai")
            viewModel.idle()

            val state = viewModel.state.value
            assertEquals(1, backend.requestsTo("DELETE", OPENAI).size)
            assertFalse(viewModel.entry("openai").hasKey)
            assertNull(state.confirming)
            assertEquals("", state.draft("openai"))
            assertEquals(VaultTexts.deleted("OpenAI"), state.announcement)
        }

    @Test
    fun `cancelling keeps the key, and a delete that fails keeps it with the question open`() =
        runTest {
            backend.route("GET", LIST, fixture("vault-mixed-settled"))
            backend.route("DELETE", OPENAI, status(500))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.askDelete("openai")
            viewModel.cancelDelete()
            assertNull(viewModel.state.value.confirming)
            assertTrue(backend.requestsTo("DELETE", OPENAI).isEmpty())

            viewModel.askDelete("openai")
            viewModel.delete("openai")
            viewModel.idle()

            val state = viewModel.state.value
            assertEquals(VaultTexts.DELETE_FAILURE, state.deleteError)
            assertEquals("openai", state.confirming)
            assertTrue(viewModel.entry("openai").hasKey)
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
    fun `without network a save keeps the typed key and says to check the connection`() =
        runTest {
            backend.route("PUT", OPENROUTER, MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openrouter", KEY)

            viewModel.save("openrouter")
            viewModel.idle()

            assertEquals(VaultTexts.SAVE_FAILURE, viewModel.state.value.formErrors["openrouter"])
            assertEquals(KEY, viewModel.state.value.draft("openrouter"))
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
            assertEquals("z9z9", viewModel.entry("openrouter").candidate?.lastFour)

            viewModel.setVisible(false)
            val before = reads()
            pass(60_000)
            assertEquals(before, reads())
        }

    @Test
    fun `an expired session says so without signing out, and signing in again only reads again`() =
        runTest {
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            backend.route("GET", LIST, fixture("vault-empty"), status(401))
            backend.route("PUT", OPENROUTER, status(401))
            // O Auth fora do ar na primeira renovação; de volta, ele recusa a segunda.
            backend.route("POST", "/auth/token/refresh", status(500), status(401))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openrouter", KEY)

            viewModel.save("openrouter")
            val expired = viewModel.state.first { it.phase == VaultPhase.Expired }

            assertTrue(expired.drafts.isEmpty())
            assertTrue(graph.storage.session != null)

            viewModel.retry()
            graph.sessionRepository.state.first { it == SessionState.SignedOut }

            assertNull(graph.storage.session)
            assertTrue(backend.requestsTo("POST", "/auth/logout").isEmpty())
        }

    @Test
    fun `leaving the screen forgets what was typed`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openai", KEY)

            viewModel.forgetDrafts()

            assertEquals("", viewModel.state.value.draft("openai"))
        }

    @Test
    fun `a refresh keeps what is being typed`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openai", KEY)

            viewModel.refresh()
            viewModel.state.first { !it.refreshing }

            assertEquals(KEY, viewModel.state.value.draft("openai"))
            assertEquals(2, reads())
        }
}
