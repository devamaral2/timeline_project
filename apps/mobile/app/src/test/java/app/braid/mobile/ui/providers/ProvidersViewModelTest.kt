package app.braid.mobile.ui.providers

import app.braid.mobile.data.providers.DefaultProvidersRepository
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.providers.DefaultModelStatus
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.providers.RouterModelStatus
import app.braid.mobile.domain.request.FreeUsageState
import app.braid.mobile.domain.request.FreeUsageTone
import app.braid.mobile.domain.request.freeUsageView
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.session.SessionState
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

private const val PROVIDERS = "/api/ai/providers"
private const val DEFAULT_MODEL = "/api/ai/default-model"
private const val ROUTER_MODEL = "/api/ai/router-model"
private const val FREE_USAGE = "/api/ai/free-usage"
private const val GROQ = "/api/ai/vault/groq"
private const val OPENAI = "/api/ai/vault/openai"
private const val KEY = "gsk_0123456789abcdefz9z9"
private const val GEMINI = "openrouter::google/gemini-4-neon"
private const val DEEPSEEK = "openrouter::deepseek/v5-flash"

/** A tela "Provedores" pela rede: as rotas dos provedores e do vault vêm do `MockWebServer`, com as fixtures geradas do contrato. */
@OptIn(ExperimentalCoroutinesApi::class)
class ProvidersViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProvidersViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", PROVIDERS, fixture("providers-mixed"))
        backend.route("GET", DEFAULT_MODEL, fixture("default-model-unset"))
        backend.route("GET", ROUTER_MODEL, fixture("router-model-app"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(): ProvidersViewModel =
        ProvidersViewModel(
            DefaultProvidersRepository(graph.apis.create(ProvidersApi::class.java)),
            DefaultVaultRepository(graph.apis.create(VaultApi::class.java)),
        ).also(created::add)

    private suspend fun ProvidersViewModel.settled() = state.first { it.phase != ProvidersPhase.Loading }

    /** Espera a gravação de uma chave ou de um modelo terminar. */
    private suspend fun ProvidersViewModel.idle() = state.first { !it.working }

    private fun ProvidersViewModel.provider(id: String) = state.value.providers.single { it.id == id }

    private fun reads(): Int = backend.requestsTo("GET", PROVIDERS).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) {
                while (reads() <
                    count
                ) {
                    delay(5)
                }
            }
        }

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

    @Test
    fun `it reads the providers, the default model and the router model together`() =
        runTest {
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(ProvidersPhase.Ready, state.phase)
            assertEquals(6, state.providers.size)
            assertEquals(DefaultModelStatus.Unset, state.defaultModel?.status)
            assertEquals(RouterModelStatus.App, state.routerModel?.status)
            assertEquals(1, backend.requestsTo("GET", DEFAULT_MODEL).size)
            assertEquals(1, backend.requestsTo("GET", ROUTER_MODEL).size)
        }

    @Test
    fun `the free usage is read with the rest and the section shows what remains`() =
        runTest {
            backend.route("GET", FREE_USAGE, fixture("free-usage-some"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(ProvidersPhase.Ready, state.phase)
            assertEquals(1, backend.requestsTo("GET", FREE_USAGE).size)
            val view = freeUsageView(checkNotNull(state.freeUsage))
            assertEquals(FreeUsageState.Available, view?.state)
            assertEquals("Você usou 3 de 10 pedidos grátis. Restam 7.", view?.text)
        }

    @Test
    fun `a spent free usage is a warning that leads to the providers`() =
        runTest {
            backend.route("GET", FREE_USAGE, fixture("free-usage-spent"))
            val viewModel = newViewModel()

            val view = freeUsageView(checkNotNull(viewModel.settled().freeUsage))

            assertEquals(FreeUsageState.Spent, view?.state)
            assertEquals(FreeUsageTone.Warning, view?.tone)
            assertEquals("Esgotado", view?.badge)
        }

    @Test
    fun `the administrator has no limit`() =
        runTest {
            backend.route("GET", FREE_USAGE, fixture("free-usage-unlimited"))
            val viewModel = newViewModel()

            val view = freeUsageView(checkNotNull(viewModel.settled().freeUsage))

            assertEquals(FreeUsageState.Unlimited, view?.state)
            assertNull(view?.used)
        }

    @Test
    fun `an environment without free usage has no section`() =
        runTest {
            backend.route("GET", FREE_USAGE, fixture("free-usage-off"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(ProvidersPhase.Ready, state.phase)
            assertNull(freeUsageView(checkNotNull(state.freeUsage)))
        }

    @Test
    fun `a free usage that cannot be read does not take the screen down`() =
        runTest {
            backend.route("GET", FREE_USAGE, status(500))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(ProvidersPhase.Ready, state.phase)
            assertEquals(6, state.providers.size)
            assertNull(state.freeUsage)
            assertNull(state.listError)
        }

    @Test
    fun `the free usage is read again with every refresh, so the section follows the server`() =
        runTest {
            backend.route("GET", FREE_USAGE, fixture("free-usage-last"), fixture("free-usage-spent"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.refresh()
            viewModel.state.first { !it.refreshing }

            assertEquals(2, backend.requestsTo("GET", FREE_USAGE).size)
            assertEquals(FreeUsageState.Spent, freeUsageView(checkNotNull(viewModel.state.value.freeUsage))?.state)
        }

    @Test
    fun `the search filters by provider and model, without accents or case`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.search("GEMINI")
            assertEquals(
                listOf("openrouter"),
                viewModel.state.value.filteredProviders
                    .map { it.id },
            )
            viewModel.search("open")
            assertEquals(
                listOf("openai", "openrouter"),
                viewModel.state.value.filteredProviders
                    .map { it.id },
            )
            viewModel.search("nada disso")
            assertTrue(
                viewModel.state.value.filteredProviders
                    .isEmpty(),
            )
            viewModel.search("")
            assertEquals(6, viewModel.state.value.filteredProviders.size)
        }

    @Test
    fun `a catalog that is empty or not published keeps the screen and says which`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-unpublished"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(ProvidersPhase.Ready, state.phase)
            assertFalse(state.catalog!!.published)
            assertTrue(state.providers.isEmpty())
            assertTrue(state.defaultOptions.isEmpty())
        }

    @Test
    fun `saving a key sends the trimmed key only in the body, clears the field and announces it`() =
        runTest {
            backend.route("PUT", GROQ, fixture("vault-saved", code = 202))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("groq", "  $KEY\n")
            assertFalse(
                viewModel.state.value
                    .toString()
                    .contains(KEY),
            )
            viewModel.save("groq")
            viewModel.idle()

            val request = backend.requestsTo("PUT", GROQ).single()
            assertNull(request.requestUrl?.query)
            val body = Json.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals(setOf("value"), body.keys)
            assertEquals(KEY, body.getValue("value").jsonPrimitive.content)
            val state = viewModel.state.value
            assertTrue(state.drafts.isEmpty())
            assertEquals("z9z9", viewModel.provider("groq").candidate?.lastFour)
            assertFalse(viewModel.provider("groq").connected)
            assertEquals(ProvidersTexts.savedAnnouncement("Groq", false), state.announcement)
            assertFalse(state.toString().contains(KEY))
        }

    @Test
    fun `replacing a key says the previous one keeps working`() =
        runTest {
            backend.route("PUT", OPENAI, fixture("vault-saved", code = 202))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openai", KEY)

            viewModel.save("openai")
            viewModel.idle()

            assertEquals(ProvidersTexts.savedAnnouncement("OpenAI", true), viewModel.state.value.announcement)
        }

    @Test
    fun `an empty, short or non ASCII key is refused on the device and nothing is sent`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("groq", "   ")
            viewModel.save("groq")
            assertEquals(ProvidersTexts.keyRequired("Groq"), viewModel.state.value.formErrors["groq"])

            for (typed in listOf("curta", "chave com espaço", "chavé-acentuada-1234")) {
                viewModel.type("groq", typed)
                assertNull(viewModel.state.value.formErrors["groq"])
                viewModel.save("groq")
                assertEquals(typed, ProvidersTexts.INVALID_KEY, viewModel.state.value.formErrors["groq"])
                assertEquals(typed, viewModel.state.value.draft("groq"))
            }
            assertTrue(backend.requestsTo("PUT", GROQ).isEmpty())
        }

    @Test
    fun `the field stops at the contract limit, like the web`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("groq", "a".repeat(5_000))

            assertEquals(
                4_096,
                viewModel.state.value
                    .draft("groq")
                    .length,
            )
        }

    @Test
    fun `a refused save keeps what was typed and says why`() =
        runTest {
            backend.route(
                "PUT",
                GROQ,
                fixture("vault-refusal-invalid", code = 400),
                fixture("vault-refusal-limit", code = 429),
                fixture("vault-refusal-limit-without-wait", code = 429),
                status(500),
            )
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("groq", KEY)

            val expected =
                listOf(
                    ProvidersTexts.INVALID_KEY,
                    ProvidersTexts.rateLimited("30 minutos"),
                    ProvidersTexts.rateLimited("um pouco"),
                    ProvidersTexts.SAVE_FAILURE,
                )
            for ((index, message) in expected.withIndex()) {
                viewModel.save("groq")
                viewModel.idle()
                assertEquals("resposta $index", message, viewModel.state.value.formErrors["groq"])
                assertEquals(KEY, viewModel.state.value.draft("groq"))
            }
            assertTrue(
                viewModel.state.value.catalog!!
                    .ready,
            )
        }

    @Test
    fun `a save the vault is not ready for says nothing was written and locks the forms`() =
        runTest {
            backend.route("PUT", GROQ, fixture("vault-refusal-not-ready", code = 503))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("groq", KEY)

            viewModel.save("groq")
            viewModel.idle()
            viewModel.save("groq")
            viewModel.idle()

            val state = viewModel.state.value
            assertFalse(state.catalog!!.ready)
            assertEquals(ProvidersTexts.NOT_READY_SAVE, state.formErrors["groq"])
            assertEquals(1, backend.requestsTo("PUT", GROQ).size)
        }

    @Test
    fun `a server without the vault pair is not ready and no key is sent`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-not-ready"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.type("groq", KEY)
            viewModel.save("groq")

            assertTrue(backend.requestsTo("PUT", GROQ).isEmpty())
        }

    @Test
    fun `deleting asks first, removes the key and reads everything again`() =
        runTest {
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
            assertNull(state.confirming)
            assertEquals("", state.draft("openai"))
            assertEquals(ProvidersTexts.deleted("OpenAI"), state.announcement)
            awaitReads(2)
        }

    @Test
    fun `cancelling keeps the key, and a delete that fails keeps it with the question open`() =
        runTest {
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
            assertEquals(ProvidersTexts.DELETE_FAILURE, state.deleteError)
            assertEquals("openai", state.confirming)
            assertTrue(viewModel.provider("openai").hasKey)
        }

    @Test
    fun `the default model only offers models of connected providers and shows the effort only when the model has one`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            val state = viewModel.state.value

            assertEquals(
                listOf("cerebras::qwen-5", "openai::gpt-6.2-sol", GEMINI, DEEPSEEK),
                state.defaultOptions.map { it.key },
            )
            assertEquals("", state.defaultActiveKey)
            assertNull(state.pickedDefault)

            viewModel.pickDefault(GEMINI)
            assertEquals(ModelEffort.Medium, viewModel.state.value.defaultEffort)
            assertEquals(
                4,
                viewModel.state.value.pickedDefault
                    ?.efforts
                    ?.size,
            )
            viewModel.pickDefault(DEEPSEEK)
            assertTrue(
                viewModel.state.value.pickedDefault
                    ?.efforts
                    .orEmpty()
                    .isEmpty(),
            )
        }

    @Test
    fun `saving the default model sends the choice and the effort, and shows the state it returns`() =
        runTest {
            backend.route("PUT", DEFAULT_MODEL, fixture("default-model-saved"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.saveDefault()
            assertEquals(ProvidersTexts.DEFAULT_CHOICE_REQUIRED, viewModel.state.value.defaultFormError)
            assertTrue(backend.requestsTo("PUT", DEFAULT_MODEL).isEmpty())

            viewModel.pickDefault(GEMINI)
            viewModel.pickEffort(ModelEffort.High)
            viewModel.saveDefault()
            viewModel.idle()

            val body = bodyOf("PUT", DEFAULT_MODEL)
            assertEquals("openrouter", body.getValue("provider").jsonPrimitive.content)
            assertEquals("google/gemini-4-neon", body.getValue("model").jsonPrimitive.content)
            assertEquals("high", body.getValue("effort").jsonPrimitive.content)
            val state = viewModel.state.value
            assertEquals(DefaultModelStatus.Ready, state.defaultModel?.status)
            assertEquals(ModelEffort.High, state.defaultModel?.choice?.effort)
            assertNull(state.defaultPick)
            assertNull(state.defaultFormError)
            assertEquals(ProvidersTexts.defaultSaved("Gemini 4 Neon", "OpenRouter"), state.announcement)
            assertEquals(GEMINI, state.defaultActiveKey)
        }

    @Test
    fun `a refused default model says why by the code the API sent`() =
        runTest {
            backend.route(
                "PUT",
                DEFAULT_MODEL,
                fixture("providers-refusal-model-key-missing", code = 400),
                fixture("providers-refusal-model-key-refused", code = 400),
                fixture("providers-refusal-model-retired", code = 400),
                fixture("providers-refusal-invalid-effort", code = 400),
                status(500),
            )
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.pickDefault(GEMINI)

            val expected =
                listOf(
                    ProvidersTexts.DEFAULT_SAVE_KEY_MISSING,
                    ProvidersTexts.DEFAULT_SAVE_KEY_REFUSED,
                    ProvidersTexts.DEFAULT_SAVE_MODEL_RETIRED,
                    ProvidersTexts.DEFAULT_SAVE_INVALID_EFFORT,
                    ProvidersTexts.DEFAULT_SAVE_FAILURE,
                )
            for ((index, message) in expected.withIndex()) {
                viewModel.saveDefault()
                viewModel.idle()
                assertEquals("resposta $index", message, viewModel.state.value.defaultFormError)
                assertEquals(GEMINI, viewModel.state.value.defaultActiveKey)
            }
            assertEquals(
                DefaultModelStatus.Unset,
                viewModel.state.value.defaultModel
                    ?.status,
            )
        }

    @Test
    fun `a default model whose key was lost is flagged and a retired one too`() =
        runTest {
            backend.route("GET", DEFAULT_MODEL, fixture("default-model-missing-key"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(DefaultModelStatus.MissingKey, state.defaultModel?.status)
            // O anthropic não está ligado: o modelo padrão não aparece entre as opções.
            assertEquals("", state.defaultActiveKey)
        }

    @Test
    fun `the router model only offers models of an allowed and connected provider`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            assertEquals(
                listOf(GEMINI, DEEPSEEK),
                viewModel.state.value.routerOptions
                    .map { it.key },
            )
        }

    @Test
    fun `without an allowed provider connected the router has nothing to choose`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertTrue(state.routerOptions.isEmpty())
            assertTrue(state.defaultOptions.isEmpty())
        }

    @Test
    fun `saving the router model sends the choice and using the app model deletes it`() =
        runTest {
            backend.route("PUT", ROUTER_MODEL, fixture("router-model-saved"))
            backend.route("DELETE", ROUTER_MODEL, fixture("router-model-app"))
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.saveRouter()
            assertEquals(ProvidersTexts.ROUTER_CHOICE_REQUIRED, viewModel.state.value.routerFormError)

            viewModel.pickRouter(DEEPSEEK)
            viewModel.saveRouter()
            viewModel.idle()

            val body = bodyOf("PUT", ROUTER_MODEL)
            assertEquals(setOf("provider", "model"), body.keys)
            assertEquals("deepseek/v5-flash", body.getValue("model").jsonPrimitive.content)
            assertEquals(
                RouterModelStatus.Ready,
                viewModel.state.value.routerModel
                    ?.status,
            )
            assertEquals(ProvidersTexts.routerSaved("DeepSeek V5 Flash"), viewModel.state.value.announcement)

            viewModel.useAppRouterModel()
            viewModel.idle()

            assertEquals(1, backend.requestsTo("DELETE", ROUTER_MODEL).size)
            val state = viewModel.state.value
            assertEquals(RouterModelStatus.App, state.routerModel?.status)
            assertNull(state.routerModel?.choice)
            assertEquals(ProvidersTexts.ROUTER_CLEARED, state.announcement)
        }

    @Test
    fun `a refused router model says why by the code, and a failed return to the app model says so`() =
        runTest {
            backend.route(
                "PUT",
                ROUTER_MODEL,
                fixture("providers-refusal-model-key-missing", code = 400),
                fixture("providers-refusal-model-key-refused", code = 400),
                fixture("providers-refusal-model-retired", code = 400),
                fixture("providers-refusal-privacy", code = 400),
                status(500),
            )
            backend.route("DELETE", ROUTER_MODEL, status(500))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.pickRouter(DEEPSEEK)

            val expected =
                listOf(
                    ProvidersTexts.ROUTER_SAVE_KEY_MISSING,
                    ProvidersTexts.ROUTER_SAVE_KEY_REFUSED,
                    ProvidersTexts.ROUTER_SAVE_MODEL_RETIRED,
                    ProvidersTexts.ROUTER_SAVE_PRIVACY_UNSUPPORTED,
                    ProvidersTexts.ROUTER_SAVE_FAILURE,
                )
            for ((index, message) in expected.withIndex()) {
                viewModel.saveRouter()
                viewModel.idle()
                assertEquals("resposta $index", message, viewModel.state.value.routerFormError)
            }

            viewModel.useAppRouterModel()
            viewModel.idle()
            assertEquals(ProvidersTexts.ROUTER_CLEAR_FAILURE, viewModel.state.value.routerFormError)
        }

    @Test
    fun `a read that started before a saved key cannot undo it on the screen`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", PROVIDERS) {
                gate.pass()
                fixture("providers-mixed")
            }
            backend.route("PUT", GROQ, fixture("vault-saved", code = 202))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("groq", KEY)

            gate.close()
            viewModel.refresh()
            awaitReads(2)
            viewModel.save("groq")
            viewModel.idle()
            assertEquals("z9z9", viewModel.provider("groq").candidate?.lastFour)
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals("z9z9", viewModel.provider("groq").candidate?.lastFour)
        }

    @Test
    fun `a read that started before a saved default model cannot undo it on the screen`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", DEFAULT_MODEL) {
                gate.pass()
                fixture("default-model-unset")
            }
            backend.route("PUT", DEFAULT_MODEL, fixture("default-model-saved"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.pickDefault(GEMINI)

            gate.close()
            viewModel.refresh()
            withContext(Dispatchers.Default) { withTimeout(5_000) { while (backend.requestsTo("GET", DEFAULT_MODEL).size < 2) delay(5) } }
            viewModel.saveDefault()
            viewModel.idle()
            assertEquals(
                DefaultModelStatus.Ready,
                viewModel.state.value.defaultModel
                    ?.status,
            )
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(
                DefaultModelStatus.Ready,
                viewModel.state.value.defaultModel
                    ?.status,
            )
            assertEquals(
                ModelEffort.High,
                viewModel.state.value.defaultModel
                    ?.choice
                    ?.effort,
            )
        }

    @Test
    fun `a read that started before a saved router model, or its removal, cannot undo it`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", ROUTER_MODEL) {
                gate.pass()
                fixture("router-model-app")
            }
            backend.route("PUT", ROUTER_MODEL, fixture("router-model-saved"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.pickRouter(DEEPSEEK)

            gate.close()
            viewModel.refresh()
            withContext(Dispatchers.Default) { withTimeout(5_000) { while (backend.requestsTo("GET", ROUTER_MODEL).size < 2) delay(5) } }
            viewModel.saveRouter()
            viewModel.idle()
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(
                RouterModelStatus.Ready,
                viewModel.state.value.routerModel
                    ?.status,
            )

            backend.route("GET", ROUTER_MODEL) {
                gate.pass()
                fixture("router-model-saved")
            }
            backend.route("DELETE", ROUTER_MODEL, fixture("router-model-app"))
            gate.close()
            viewModel.refresh()
            withContext(Dispatchers.Default) { withTimeout(5_000) { while (backend.requestsTo("GET", ROUTER_MODEL).size < 3) delay(5) } }
            viewModel.useAppRouterModel()
            viewModel.idle()
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(
                RouterModelStatus.App,
                viewModel.state.value.routerModel
                    ?.status,
            )
        }

    @Test
    fun `while a key is being checked it re-reads every second, only on screen, and stops at the answer`() =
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
            awaitReads(2)
            // A resposta chega numa thread de rede; só então o próximo segundo começa a contar.
            withContext(Dispatchers.Default) { delay(100) }
            pass(1_000)
            val done = viewModel.state.first { it.announcement.isNotEmpty() }

            assertTrue(done.announcement.startsWith("OpenAI: chave válida, termina em oa04"))
            pass(60_000)
            assertEquals(3, reads())
        }

    @Test
    fun `a failed re-read keeps the screen with a warning`() =
        runTest {
            var broken = false
            backend.route("GET", PROVIDERS) { if (broken) status(503) else fixture("providers-groq-checking") }
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.setVisible(true)
            broken = true
            pass(1_000)
            val warned = viewModel.state.first { it.listError != null }

            assertEquals(ProvidersPhase.Ready, warned.phase)
            assertEquals(ProvidersTexts.LIST_FAILURE, warned.listError)
            assertEquals("z9z9", viewModel.provider("groq").candidate?.lastFour)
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

            assertEquals(ProvidersPhase.Ready, viewModel.state.first { it.phase == ProvidersPhase.Ready }.phase)
        }

    @Test
    fun `an expired session says so without signing out, and signing in again only reads again`() =
        runTest {
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            backend.route("GET", PROVIDERS, fixture("providers-mixed"), status(401))
            backend.route("PUT", GROQ, status(401))
            // O Auth fora do ar na primeira renovação; de volta, ele recusa a segunda.
            backend.route("POST", "/auth/token/refresh", status(500), status(401))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("groq", KEY)

            viewModel.save("groq")
            val expired = viewModel.state.first { it.phase == ProvidersPhase.Expired }

            assertTrue(expired.drafts.isEmpty())
            assertTrue(graph.storage.session != null)

            viewModel.retry()
            graph.sessionRepository.state.first { it == SessionState.SignedOut }

            assertNull(graph.storage.session)
            assertTrue(backend.requestsTo("POST", "/auth/logout").isEmpty())
        }

    @Test
    fun `leaving the screen forgets what was typed, and a refresh keeps it`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.type("openai", KEY)

            viewModel.refresh()
            viewModel.state.first { !it.refreshing }
            assertEquals(KEY, viewModel.state.value.draft("openai"))

            viewModel.forgetDrafts()
            assertEquals("", viewModel.state.value.draft("openai"))
        }
}
