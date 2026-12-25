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
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.providers.CurrentModel
import app.braid.mobile.domain.providers.KeyWay
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.time.AppClock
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
private const val DEFAULT_MODEL = "/api/ai/default-model"
private const val FREE_USAGE = "/api/ai/free-usage"
private const val OPTIONS = "/api/requests/model/options"
private const val AGENTS = "/api/ai/agents"
private const val MACHINES = "/api/ai/machines"
private const val GROQ = "/api/ai/vault/groq"
private const val OPENAI = "/api/ai/vault/openai"
private const val OPENROUTER = "/api/ai/vault/openrouter"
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
        backend.route("GET", DEFAULT_MODEL, fixture("default-model-unset"))
        backend.route("GET", FREE_USAGE, fixture("free-usage-some"))
        backend.route("GET", OPTIONS, fixture("model-picker-options"))
        backend.route("GET", AGENTS, fixture("model-picker-agents"))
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
            graph.personAgents(),
            DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java)),
            AppClock { Instant.parse("2026-12-24T12:00:00Z") },
        ).also(created::add)

    /** A página montada: o catálogo, as opções do seletor e os agentes lidos. */
    private suspend fun ProvidersViewModel.settled() =
        state.first { it.phase != ProvidersPhase.Loading && it.optionsRead && (it.agents.data != null || it.agents.failed) }

    private fun ProvidersViewModel.entry(id: String) = state.value.providers.single { it.id == id }

    private fun ProvidersViewModel.formView(id: String) = checkNotNull(state.value.form).view(entry(id), true)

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
        openForm("groq")
        type(value)
    }

    @Test
    fun `the page reads the services, the free balance, the model in use and the agents`() =
        runTest {
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertTrue(state.loaded)
            assertEquals(listOf("anthropic", "openrouter", "openai", "cerebras", "mistral"), state.linked.map { it.id })
            assertEquals(listOf("groq", "computer-models"), state.suggested.map { it.id })
            assertNull(state.nextHidden)
            assertEquals(CurrentModel.Model(ProvidersTexts.FREE_MODEL, ProvidersTexts.BY_APP), state.card)
            assertTrue(state.pickable)
            assertEquals("Programador e mais 3", state.agentsSummary)
            assertEquals(listOf("Programador", "Nutricionista"), state.receivers.map { it.name })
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
            viewModel.save()
            viewModel.state.first { it.form?.sent == true }

            val request = backend.requestsTo("PUT", GROQ).single()
            assertNull(request.requestUrl?.query)
            val body = bodyOf("PUT", GROQ)
            assertEquals(setOf("value"), body.keys)
            assertEquals(KEY, body.getValue("value").jsonPrimitive.content)
            val state = viewModel.state.value
            assertEquals("", state.form?.draft?.value)
            assertFalse(state.toString().contains(KEY))
            assertEquals("z9z9", viewModel.entry("groq").candidate?.lastFour)
            // Enquanto o serviço confere, o formulário espera e a linha fica onde estava.
            assertEquals(KeyFormView(null, ProvidersTexts.CONFIRMING, false), viewModel.formView("groq"))
            assertFalse(state.linked.any { it.id == "groq" })
        }

    @Test
    fun `when the service accepts the key the form closes, the news is announced and the choices are read again`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-mixed"), fixture("providers-groq-connected"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()
            viewModel.save()
            viewModel.state.first { it.form?.sent == true }

            viewModel.setVisible(true)
            pass(1_000)
            val done = viewModel.state.first { it.form == null }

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
            viewModel.save()
            viewModel.state.first { it.form?.sent == true }

            viewModel.setVisible(true)
            pass(1_000)
            val refused = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(ProvidersTexts.refusedNews("Groq"), refused.announcement)
            assertEquals(KeyFormView(ProvidersTexts.REFUSED_NEXT, ProvidersTexts.CONNECT, false), viewModel.formView("groq"))
            assertEquals(listOf("groq", "computer-models"), refused.suggested.map { it.id })
            viewModel.closeForm()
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
            viewModel.openForm("openai")
            viewModel.type(KEY)
            viewModel.save()
            viewModel.state.first { it.form?.sent == true }

            viewModel.setVisible(true)
            pass(1_000)
            val refused = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(KeyFormView(ProvidersTexts.REFUSED_KEEPING_NEXT, ProvidersTexts.CONNECT, false), viewModel.formView("openai"))
            assertTrue(refused.linked.any { it.id == "openai" })
        }

    @Test
    fun `a new key the service did not answer about says so under the field`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            val reading = KeyForm("cerebras", sent = true).view(viewModel.entry("cerebras"), true)

            assertEquals(KeyFormView(ProvidersTexts.NO_ANSWER_NEXT, ProvidersTexts.CONNECT, false), reading)
        }

    @Test
    fun `a server without the vault pair sends no key, and an unpublished catalog keeps the page`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-not-ready"), fixture("providers-unpublished"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.typeGroqKey()

            viewModel.save()
            assertTrue(backend.requestsTo("PUT", GROQ).isEmpty())
            viewModel.refresh()
            val unpublished = viewModel.state.first { !it.refreshing }

            assertTrue(unpublished.loaded)
            assertFalse(checkNotNull(unpublished.catalog).published)
            assertTrue(unpublished.linked.none { it.api != null })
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
            viewModel.save()
            viewModel.state.first { it.form?.sent == true }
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
                viewModel.save()
                val failed = viewModel.state.first { it.form?.problem != null && it.form.saving.not() }
                assertEquals(message, failed.form?.problem)
                assertEquals(KEY, failed.form?.draft?.value)
                viewModel.type(KEY)
                assertNull(
                    viewModel.state.value.form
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

            viewModel.save()
            val state = viewModel.state.first { it.form?.problem != null }
            viewModel.save()

            assertEquals(ProvidersTexts.NOT_READY_SAVE, state.form?.problem)
            assertFalse(checkNotNull(state.catalog).ready)
            assertEquals(1, backend.requestsTo("PUT", GROQ).size)
        }

    @Test
    fun `a short key is not sent and the field stops at the contract limit`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.typeGroqKey("  curta  ")
            assertEquals(KeyFormView(null, ProvidersTexts.CONNECT, false), viewModel.formView("groq"))
            viewModel.save()
            viewModel.type("a".repeat(5_000))

            assertTrue(backend.requestsTo("PUT", GROQ).isEmpty())
            assertEquals(
                4_096,
                viewModel.state.value.form
                    ?.draft
                    ?.value
                    ?.length,
            )
        }

    @Test
    fun `what was typed is forgotten on every way out of the form, but not on a refresh`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.typeGroqKey()
            viewModel.refresh()
            viewModel.state.first { !it.refreshing }
            assertEquals(
                KEY,
                viewModel.state.value.form
                    ?.draft
                    ?.value,
            )

            val ways =
                listOf<Pair<String, () -> Unit>>(
                    "cancelar" to viewModel::closeForm,
                    "fechar a linha" to { viewModel.toggle("groq") },
                    "buscar" to { viewModel.search("open") },
                    "sair da página" to viewModel::leave,
                )
            for ((name, way) in ways) {
                viewModel.search("")
                if (viewModel.state.value.open != null) viewModel.toggle("groq")
                viewModel.typeGroqKey()
                way()
                assertNull(name, viewModel.state.value.form)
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
    fun `with the free total spent and no default the card warns and there is no counter`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            backend.route("GET", FREE_USAGE, fixture("free-usage-spent"))
            backend.route("GET", MACHINES, fixture("machines-list"))
            val viewModel = newViewModel()

            viewModel.settled()
            val state = viewModel.state.first { it.machines is MachinesState.Ready }

            assertEquals(CurrentModel.Warning(ProvidersTexts.freeSpent(10), ProvidersTexts.FREE_SPENT_TEXT), state.card)
            // Os programas locais prontos seguem ligados; o resto é oferecido com os de quem acabou o grátis na frente.
            assertEquals(listOf("anthropic", "opencode"), state.linked.map { it.id })
            assertEquals(listOf("openai", "openrouter"), state.suggested.take(2).map { it.id })
            assertEquals(4, state.suggested.size)
        }

    @Test
    fun `a default whose key is gone or whose model left is a warning`() =
        runTest {
            backend.route("GET", DEFAULT_MODEL, fixture("default-model-missing-key"), fixture("default-model-retired"))
            val viewModel = newViewModel()

            assertTrue(viewModel.settled().card is CurrentModel.Warning)
            viewModel.refresh()
            val retired = viewModel.state.first { !it.refreshing }

            assertEquals(ProvidersTexts.RETIRED_TEXT, (retired.card as CurrentModel.Warning).text)
        }

    @Test
    fun `without model options the page still works and offers no change`() =
        runTest {
            backend.route("GET", OPTIONS, status(404))
            backend.route("GET", FREE_USAGE, status(500))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertTrue(state.loaded)
            assertFalse(state.pickable)
            assertNull(state.card)
            assertNull(state.free)
            viewModel.openPicker()
            assertNull(viewModel.state.value.picking)
        }

    @Test
    fun `changing saves the default when the picker closes with a choice, and nothing without one`() =
        runTest {
            backend.route("PUT", DEFAULT_MODEL, fixture("default-model-saved"))
            backend.route("GET", DEFAULT_MODEL, fixture("default-model-unset"), fixture("default-model-saved"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.openPicker()
            viewModel.closePicker()
            assertTrue(backend.requestsTo("PUT", DEFAULT_MODEL).isEmpty())

            viewModel.openPicker()
            val picking = checkNotNull(viewModel.state.value.picking)
            val asked =
                ModelSelection(
                    ModelProvider("openrouter"),
                    "anthropic/claude-opus-5.6",
                    ModelEffort.High,
                )
            viewModel.pick(asked, picking.memory)
            assertTrue(backend.requestsTo("PUT", DEFAULT_MODEL).isEmpty())
            viewModel.closePicker()
            val saved = viewModel.state.first { !it.savingModel && it.chosen?.choice != null }

            val body = bodyOf("PUT", DEFAULT_MODEL)
            assertEquals("openrouter", body.getValue("provider").jsonPrimitive.content)
            assertEquals("anthropic/claude-opus-5.6", body.getValue("model").jsonPrimitive.content)
            assertEquals("high", body.getValue("effort").jsonPrimitive.content)
            assertNull(saved.picking)
            assertEquals(ProvidersTexts.modelSaved("Claude Opus 5.6", "OpenRouter"), saved.announcement)
        }

    @Test
    fun `a model that cannot be saved says so and keeps the previous one`() =
        runTest {
            backend.route("PUT", DEFAULT_MODEL, status(500))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.openPicker()
            viewModel.pick(
                ModelSelection(
                    ModelProvider("openrouter"),
                    "google/gemini-4-neon",
                    ModelEffort.High,
                ),
                PickerMemory(),
            )

            viewModel.closePicker()
            val failed = viewModel.state.first { it.modelFailed && !it.savingModel }

            assertNull(failed.chosen?.choice)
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

            viewModel.save()
            val expired = viewModel.state.first { it.phase == ProvidersPhase.Expired }

            assertNull(expired.form)
            assertTrue(graph.storage.session != null)

            viewModel.retry()
            graph.sessionRepository.state.first { it == SessionState.SignedOut }

            assertNull(graph.storage.session)
            runTestMainQueue()
            assertTrue(backend.requestsTo("POST", "/auth/logout").isEmpty())
        }
}
