package app.braid.mobile.ui.providers

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.machines.DefaultMachinesRepository
import app.braid.mobile.data.machines.MachinesApi
import app.braid.mobile.data.providers.DefaultProvidersRepository
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.runTestMainQueue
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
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
import java.time.Instant

private const val PROVIDERS = "/api/ai/providers"
private const val VAULT = "/api/ai/vault"
private const val OPTIONS = "/api/requests/model/options"
private const val MACHINES = "/api/ai/machines"
private const val GROQ = "/api/ai/vault/groq"
private const val OPENAI = "/api/ai/vault/openai"
private const val OPENROUTER = "/api/ai/vault/openrouter"
private const val GITHUB = "/api/ai/vault/github"
private const val OPENCODE = "/api/ai/vault/opencode"
private const val PLAN_KEY = "go-0123456789abcdefgo09"
private const val KEY = "gsk_0123456789abcdefz9z9"

/** A página "Provedores" pela rede: as respostas são as fixtures geradas do contrato, no `MockWebServer`. */
@OptIn(ExperimentalCoroutinesApi::class)
class ProvidersViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProvidersViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", PROVIDERS, fixture("providers-mixed"))
        backend.route("GET", VAULT, fixture("vault-mixed"))
        backend.route("GET", OPTIONS, fixture("model-picker-options"))
        backend.route("GET", MACHINES, fixture("machines-list-empty"))
        backend.route("PUT", GROQ, fixture("vault-saved", code = 202))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): ProvidersViewModel =
        ProvidersViewModel(
            DefaultProvidersRepository(graph.apis.create(ProvidersApi::class.java)),
            DefaultVaultRepository(graph.apis.create(VaultApi::class.java)),
            ModelSelector(DefaultChatRepository(graph.apis.create(RequestsApi::class.java)), InMemoryModelSelectionStore()),
            DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java)),
            AppClock { Instant.parse("2026-12-24T12:00:00Z") },
        ).also(created::add)

    /** A página montada: o catálogo com as ferramentas e as opções do seletor lidos. */
    private suspend fun ProvidersViewModel.settled() = state.first { it.phase != ProvidersPhase.Loading && it.optionsRead }

    private fun ProvidersViewModel.entry(id: String) = state.value.providers.single { it.id == id }

    private fun ProvidersViewModel.formView(id: String) =
        (state.value.forms[id] ?: KeyForm(id)).view(entry(id), true, sent = state.value.sent == id)

    private fun ProvidersViewModel.draftOf(id: String) =
        state.value.forms[id]
            ?.draft
            ?.value

    private fun reads(path: String = PROVIDERS): Int = backend.requestsTo("GET", path).size

    private suspend fun awaitRequests(
        count: Int,
        method: String = "GET",
        path: String = PROVIDERS,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (backend.requestsTo(method, path).size < count) delay(5) }
    }

    /** Deixa a resposta que vem de uma thread de rede chegar antes de o relógio andar. */
    private suspend fun arrive() = withContext(Dispatchers.Default) { delay(100) }

    private fun TestScope.pass(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    private fun bodyOf(
        method: String,
        path: String,
    ) = Json
        .parseToJsonElement(
            backend
                .requestsTo(method, path)
                .last()
                .body
                .readUtf8(),
        ).jsonObject

    /** Abre a linha do Groq com a chave digitada, pronta para "Ligar". */
    private fun ProvidersViewModel.typeGroqKey(value: String = KEY) {
        toggle("groq")
        type("groq", value)
    }

    @Test
    fun `the page reads the services and the tools of the agents, all in the three sections of the web`() =
        runTest {
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertTrue(state.loaded)
            // Ligados: o que tem chave valendo ou recusada, ferramentas incluídas; Para ligar: os modelos do computador e depois todos os serviços.
            assertEquals(
                listOf("anthropic", "openrouter", "openai", "cerebras", "mistral", "exa", "firecrawl"),
                state.linked.map { it.id },
            )
            assertEquals(listOf("computer-models", "groq"), state.toConnect.map { it.id })
            assertEquals(listOf("github", "ai-memory"), state.tools.map { it.id })
            // O Composio não é um provedor: a chave dele fica em Conexões.
            assertTrue(state.services.none { it.id == "composio" })
            assertTrue(state.tools.all { it.tool })
        }

    @Test
    fun `the Claude Code of the computer that runs the app counts as connected on the Anthropic row`() =
        runTest {
            val viewModel = newViewModel()
            val withHost = viewModel.settled()
            assertTrue(withHost.onHost)
            assertTrue(withHost.services.single { it.id == "anthropic" }.local)

            backend.route("GET", OPTIONS, fixture("chat-model-options"))
            val other = newViewModel().settled()
            assertFalse(other.onHost)
            assertFalse(other.services.single { it.id == "anthropic" }.local)
        }

    @Test
    fun `the key goes only in the body, trimmed, and never shows in the state`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.typeGroqKey("  $KEY\n")
            assertFalse(
                viewModel.state.value
                    .toString()
                    .contains(KEY),
            )
            viewModel.save("groq")
            viewModel.state.first { it.sent == "groq" }

            val request = backend.requestsTo("PUT", GROQ).single()
            assertNull(request.requestUrl?.query)
            val body = bodyOf("PUT", GROQ)
            assertEquals(setOf("value"), body.keys)
            assertEquals(KEY, body.getValue("value").jsonPrimitive.content)
            val state = viewModel.state.value
            assertEquals("", state.forms["groq"]?.draft?.value)
            assertFalse(state.toString().contains(KEY))
            assertEquals("z9z9", viewModel.entry("groq").candidate?.lastFour)
            // Enquanto o serviço confere, o formulário espera e a linha fica onde estava.
            assertEquals(KeyFormView(null, ProvidersTexts.CONFIRMING, false), viewModel.formView("groq"))
            assertFalse(state.linked.any { it.id == "groq" })
        }

    @Test
    fun `when the service accepts the key the row changes section, the news is announced and the choices are read again`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-mixed"), fixture("providers-groq-connected"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()
            viewModel.save("groq")
            viewModel.state.first { it.sent == "groq" }

            viewModel.setVisible(true)
            pass(1_000)
            val done = viewModel.state.first { it.sent == null && it.announcement.isNotEmpty() }

            assertEquals(ProvidersTexts.linked("Groq"), done.announcement)
            assertTrue(done.linked.any { it.id == "groq" })
            awaitRequests(2, path = OPTIONS)
        }

    @Test
    fun `a refused key stays in its place with the answer under the field`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-mixed"), fixture("providers-groq-rejected"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()
            viewModel.save("groq")
            viewModel.state.first { it.sent == "groq" }

            viewModel.setVisible(true)
            pass(1_000)
            val refused = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(ProvidersTexts.refusedNews("Groq"), refused.announcement)
            assertEquals(KeyFormView(ProvidersTexts.REFUSED_NEXT, ProvidersTexts.SAVE, false), viewModel.formView("groq"))
            // A linha aberta fica onde estava enquanto a resposta é lida; fechada, a chave recusada a põe em "Ligados", como no web.
            assertEquals(listOf("computer-models", "groq"), refused.toConnect.map { it.id })
            viewModel.toggle("groq")
            assertTrue(
                viewModel.state.value.linked
                    .any { it.id == "groq" },
            )
        }

    @Test
    fun `a refused replacement says the previous key stays, and the open row keeps its section`() =
        runTest {
            backend.route("PUT", OPENAI, fixture("vault-saved", code = 202))
            backend.route("GET", PROVIDERS, fixture("providers-mixed"), fixture("providers-mixed-swap-rejected"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.toggle("openai")
            viewModel.type("openai", KEY)
            viewModel.save("openai")
            viewModel.state.first { it.sent == "openai" }

            viewModel.setVisible(true)
            pass(1_000)
            val refused = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(KeyFormView(ProvidersTexts.REFUSED_KEEPING_NEXT, ProvidersTexts.SAVE, false), viewModel.formView("openai"))
            assertTrue(refused.linked.any { it.id == "openai" })
        }

    @Test
    fun `a new key the service did not answer about says so under the field`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            val reading = KeyForm("cerebras").view(viewModel.entry("cerebras"), true, sent = true)

            assertEquals(KeyFormView(ProvidersTexts.NO_ANSWER_NEXT, ProvidersTexts.SAVE, false), reading)
        }

    @Test
    fun `a server without the vault pair sends no key, and an unpublished catalog keeps the page`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-not-ready"), fixture("providers-unpublished"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()

            viewModel.save("groq")
            assertTrue(backend.requestsTo("PUT", GROQ).isEmpty())
            viewModel.refresh()
            val unpublished = viewModel.state.first { !it.refreshing }

            assertTrue(unpublished.loaded)
            assertFalse(checkNotNull(unpublished.catalog).published)
            assertTrue(unpublished.linked.none { !it.tool && it.api != null })
        }

    @Test
    fun `while a key is checked the page re-reads every second, only on screen, and stops at the answer`() =
        runTest {
            backend.route(
                "GET",
                PROVIDERS,
                fixture("providers-groq-checking"),
                fixture("providers-groq-checking"),
                fixture("providers-mixed-settled"),
            )
            val viewModel = newViewModel()
            viewModel.settled()

            pass(10_000)
            assertEquals(1, reads())

            viewModel.setVisible(true)
            pass(999)
            assertEquals(1, reads())
            pass(1)
            awaitRequests(2)
            arrive()
            pass(1_000)
            viewModel.state.first { it.announcement.isNotEmpty() }
            arrive()
            val after = reads()
            pass(60_000)
            arrive()
            assertEquals(after, reads())
        }

    @Test
    fun `a read that started before a saved key cannot undo it on the screen`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", PROVIDERS) {
                gate.pass()
                fixture("providers-mixed")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()

            gate.close()
            viewModel.refresh()
            awaitRequests(2)
            viewModel.save("groq")
            viewModel.state.first { it.sent == "groq" }
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals("z9z9", viewModel.entry("groq").candidate?.lastFour)
        }

    @Test
    fun `a refused save keeps what was typed and says why, until typing again`() =
        runTest {
            backend.route(
                "PUT",
                GROQ,
                fixture("vault-refusal-invalid", code = 400),
                fixture("vault-refusal-limit", code = 429),
                status(500),
            )
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()

            val expected =
                listOf(ProvidersTexts.INVALID_KEY, ProvidersTexts.rateLimited("30 minutos"), ProvidersTexts.SAVE_FAILED)
            for (message in expected) {
                viewModel.save("groq")
                val failed = viewModel.state.first { it.forms["groq"]?.problem != null && it.forms["groq"]?.saving == false }
                assertEquals(message, failed.forms["groq"]?.problem)
                assertEquals(KEY, failed.forms["groq"]?.draft?.value)
                viewModel.type("groq", KEY)
                assertNull(
                    viewModel.state.value.forms["groq"]
                        ?.problem,
                )
            }
        }

    @Test
    fun `a save the vault is not ready for says so and stops new saves`() =
        runTest {
            backend.route("PUT", GROQ, fixture("vault-refusal-not-ready", code = 503))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()

            viewModel.save("groq")
            val state = viewModel.state.first { it.forms["groq"]?.problem != null }
            viewModel.save("groq")

            assertEquals(ProvidersTexts.NOT_READY_SAVE, state.forms["groq"]?.problem)
            assertFalse(checkNotNull(state.catalog).ready)
            assertEquals(1, backend.requestsTo("PUT", GROQ).size)
        }

    @Test
    fun `a short key is not sent and the field stops at the contract limit`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.typeGroqKey("  curta  ")
            assertEquals(KeyFormView(null, ProvidersTexts.SAVE, false), viewModel.formView("groq"))
            viewModel.save("groq")
            viewModel.type("groq", "a".repeat(5_000))

            assertTrue(backend.requestsTo("PUT", GROQ).isEmpty())
            assertEquals(4_096, viewModel.draftOf("groq")?.length)
        }

    @Test
    fun `what was typed is forgotten on every way out of the row, but not on a refresh`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.typeGroqKey()
            viewModel.refresh()
            viewModel.state.first { !it.refreshing }
            assertEquals(KEY, viewModel.draftOf("groq"))

            val ways =
                listOf<Pair<String, () -> Unit>>(
                    "fechar a linha" to { viewModel.toggle("groq") },
                    "buscar" to { viewModel.search("open") },
                    "sair da página" to viewModel::leave,
                )
            for ((name, way) in ways) {
                viewModel.search("")
                if (viewModel.state.value.open != null) viewModel.toggle("groq")
                viewModel.typeGroqKey()
                way()
                assertTrue(
                    name,
                    viewModel.state.value.forms
                        .isEmpty(),
                )
            }
        }

    @Test
    fun `removing asks first, takes the key away and reads everything again`() =
        runTest {
            backend.route("DELETE", OPENROUTER, MockResponse().setResponseCode(204))
            backend.route("GET", PROVIDERS, fixture("providers-mixed"), fixture("providers-groq-removed"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.toggle("openrouter")

            viewModel.askRemove("openrouter", KeyWay.Key)
            assertEquals(
                "do OpenRouter",
                viewModel.state.value.removal
                    ?.of,
            )
            assertTrue(backend.requestsTo("DELETE", OPENROUTER).isEmpty())
            viewModel.remove()
            val removed = viewModel.state.first { it.removal == null }

            assertEquals(1, backend.requestsTo("DELETE", OPENROUTER).size)
            assertEquals(ProvidersTexts.removed("do OpenRouter"), removed.announcement)
            assertEquals("openrouter", removed.focusRow)
            assertFalse(removed.providers.single { it.id == "openrouter" }.hasKey)
            awaitRequests(2)
            awaitRequests(2, path = OPTIONS)
        }

    @Test
    fun `cancelling keeps the key, and a removal that fails keeps the question open`() =
        runTest {
            backend.route("DELETE", OPENROUTER, status(500))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.askRemove("openrouter", KeyWay.Key)
            viewModel.cancelRemove()
            assertNull(viewModel.state.value.removal)
            assertTrue(backend.requestsTo("DELETE", OPENROUTER).isEmpty())

            viewModel.askRemove("openrouter", KeyWay.Key)
            viewModel.remove()
            val failed = viewModel.state.first { it.removal?.failed == true }

            assertFalse(checkNotNull(failed.removal).busy)
            assertTrue(viewModel.entry("openrouter").hasKey)
        }

    @Test
    fun `the search opens the only result, and the keyboard action opens the first`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.search("groq")
            assertEquals(
                "groq",
                viewModel.state.value.open
                    ?.id,
            )

            viewModel.search("open")
            assertNull(viewModel.state.value.open)
            val first =
                viewModel.state.value.results
                    .first()
                    .id
            viewModel.openFirstResult()
            assertEquals(
                first,
                viewModel.state.value.open
                    ?.id,
            )

            viewModel.search("nada disso")
            assertTrue(
                viewModel.state.value.results
                    .isEmpty(),
            )
            viewModel.search("")
            assertFalse(viewModel.state.value.searching)
            assertNull(viewModel.state.value.open)
        }

    @Test
    fun `with no connection the computers still come first, and the rows that need a key stay in the list`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            backend.route("GET", MACHINES, fixture("machines-list"))
            val viewModel = newViewModel()

            viewModel.settled()
            val state = viewModel.state.first { it.machines is MachinesState.Ready }

            // Os programas locais prontos seguem ligados; todos os outros serviços ficam em "Para ligar", sem lista curta.
            assertEquals(listOf("anthropic", "opencode", "exa", "firecrawl"), state.linked.map { it.id })
            assertEquals("computer-models", state.toConnect.first().id)
            assertTrue(state.toConnect.map { it.id }.containsAll(listOf("openai", "openrouter", "groq")))
        }

    @Test
    fun `a key of a tool is saved through the page, in the same way`() =
        runTest {
            backend.route("PUT", GITHUB, fixture("vault-saved", code = 202))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.toggle("github")
            viewModel.type("github", KEY)
            viewModel.save("github")
            viewModel.state.first { it.sent == "github" }

            val body = bodyOf("PUT", GITHUB)
            assertEquals(setOf("value"), body.keys)
            assertEquals(KEY, body.getValue("value").jsonPrimitive.content)
            assertEquals("", viewModel.draftOf("github"))
            assertFalse(
                viewModel.state.value
                    .toString()
                    .contains(KEY),
            )
        }

    @Test
    fun `the two ways of OpenCode keep their own draft, and saving one does not touch the other`() =
        runTest {
            // O OpenCode tem a chave (Zen) e o plano (Go) no mesmo serviço, com dois campos à vista ao mesmo tempo.
            val full =
                Fixtures
                    .json("models-rules")
                    .jsonObject
                    .getValue("services")
                    .jsonArray
                    .first {
                        it.jsonObject
                            .getValue("name")
                            .jsonPrimitive.content == "full"
                    }.jsonObject
                    .getValue("providers")
            val body = """{"published":true,"ready":true,"providers":$full}"""
            backend.route(
                "GET",
                PROVIDERS,
            ) { MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").setBody(body) }
            backend.route("PUT", OPENCODE, fixture("vault-saved", code = 202))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.toggle("opencode")

            viewModel.type("opencode", KEY)
            viewModel.type("opencode-go", PLAN_KEY)
            assertEquals(KEY, viewModel.draftOf("opencode"))
            assertEquals(PLAN_KEY, viewModel.draftOf("opencode-go"))
            viewModel.save("opencode")
            viewModel.state.first { it.sent == "opencode" }

            assertEquals("", viewModel.draftOf("opencode"))
            assertEquals(PLAN_KEY, viewModel.draftOf("opencode-go"))
            assertTrue(backend.requestsTo("PUT", "/api/ai/vault/opencode-go").isEmpty())
            assertEquals(KEY, bodyOf("PUT", OPENCODE).getValue("value").jsonPrimitive.content)
        }

    @Test
    fun `coming back to the page reads the services again, and only then`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-mixed-settled"))
            val viewModel = newViewModel()
            viewModel.settled()
            assertEquals(1, reads())

            viewModel.setVisible(true)
            arrive()
            assertEquals(1, reads())

            viewModel.setVisible(false)
            viewModel.setVisible(true)
            awaitRequests(2)
            awaitRequests(2, path = VAULT)
        }

    @Test
    fun `without network the first read fails and trying again works`() =
        runTest {
            var offline = true
            backend.route("GET", PROVIDERS) {
                if (offline) MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) else fixture("providers-mixed")
            }
            val viewModel = newViewModel()

            assertEquals(ProvidersPhase.Failed, viewModel.settled().phase)

            offline = false
            viewModel.retry()

            viewModel.state.first { it.phase == ProvidersPhase.Ready }
        }

    @Test
    fun `an expired session drops what was typed without signing out, and signing in again only reads again`() =
        runTest {
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            backend.route("PUT", GROQ, status(401))
            // O Auth fora do ar na primeira renovação; de volta, ele recusa a segunda.
            backend.route("POST", "/auth/token/refresh", status(500), status(401))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()
            backend.route("GET", PROVIDERS, status(401))

            viewModel.save("groq")
            val expired = viewModel.state.first { it.phase == ProvidersPhase.Expired }

            assertTrue(expired.forms.isEmpty())
            assertTrue(graph.storage.session != null)

            viewModel.retry()
            graph.sessionRepository.state.first { it == SessionState.SignedOut }

            assertNull(graph.storage.session)
            runTestMainQueue()
            assertTrue(backend.requestsTo("POST", "/auth/logout").isEmpty())
        }
}
