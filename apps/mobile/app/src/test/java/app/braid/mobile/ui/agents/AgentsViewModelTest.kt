package app.braid.mobile.ui.agents

import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.ROUTER_TARGET
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.providers.CurrentModel
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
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
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AgentsViewModelTest {
    private lateinit var server: AgentsBackend
    private var viewModel: AgentsViewModel? = null

    @Before
    fun setUp() {
        setTestMain()
        server = AgentsBackend()
    }

    @After
    fun tearDown() {
        viewModel?.stopAndJoin()
        server.close()
        resetTestMain()
    }

    private fun newViewModel() = AgentsViewModel(server.store, server.models, server.providers).also { viewModel = it }

    private suspend fun AgentsViewModel.until(predicate: (AgentsUiState) -> Boolean) = state.first(predicate)

    private suspend fun loaded(): AgentsViewModel =
        newViewModel().also { model ->
            model.until {
                it.data != null &&
                    it.picker != null &&
                    it.chosen != null
            }
        }

    private fun AgentsUiState.labels() = data!!.agents.map { rowLabel(it) }

    @Test
    fun `each row says who the agent is, when it is used and its model`() =
        runTest {
            val state = loaded().state.value

            assertEquals(
                "Roteador. Escolhe quem faz cada pedido. Modelo: Modelo do app. Trocar o modelo",
                state.routerLabel(),
            )
            assertEquals(
                listOf(
                    "Programador. Escrever, corrigir e explicar código. Modelo: Claude Opus 5.6. Editar",
                    "Pesquisador. Buscar e comparar na internet. Modelo: Igual à conversa. Editar",
                    "Revisor. Conferir um trabalho pronto. Modelo: Igual à conversa. Editar",
                    "Nutrição. Refeições, receitas e mercado. Modelo: Igual à conversa. Editar",
                    "Verificador. Confere o que vem da internet. Modelo: Modelo do app. Editar",
                    "Subagente. Ajuda os outros agentes. Modelo: Igual à conversa. Editar",
                ),
                state.labels(),
            )
        }

    @Test
    fun `a list that fails to load can be read again`() =
        runTest {
            server.backend.route("GET", AGENTS_PATH, status(500), fixture("person-agents"))
            val model = newViewModel()

            model.until { it.failed }
            model.retry()

            assertEquals(
                6,
                model
                    .until { it.data != null }
                    .data!!
                    .agents.size,
            )
        }

    @Test
    fun `the router's picker saves on closing`() =
        runTest {
            server.backend.route("PUT", ROUTER_PATH, fixture("router-model-saved"))
            val model = loaded()

            model.openRouterPicker()
            val pick = model.until { it.routerPick != null }.routerPick!!
            model.routerPickChanged(ModelSelection(ModelProvider.Anthropic, "claude-haiku-5-5", ModelEffort.Medium), pick.memory)
            assertEquals(emptyList<String>(), server.writes())
            model.closeRouterPicker()

            assertNull(model.state.value.routerPick)
            withContext(Dispatchers.Default) {
                withTimeout(5_000) {
                    while (server.writes().isEmpty()) delay(5)
                }
            }
            assertEquals("""{"provider":"anthropic","model":"claude-haiku-5-5"}""", server.bodies("PUT", ROUTER_PATH).single())
            assertNull(model.state.value.routerError)
        }

    @Test
    fun `a router choice that does not save says so beside it`() =
        runTest {
            server.backend.route("PUT", ROUTER_PATH, status(500))
            val model = loaded()

            model.openRouterPicker()
            val pick = model.until { it.routerPick != null }.routerPick!!
            model.routerPickChanged(ModelSelection(ModelProvider.Anthropic, "claude-haiku-5-5", ModelEffort.Medium), pick.memory)
            model.closeRouterPicker()

            val state = model.until { it.routerError != null }
            assertEquals("Não deu para guardar o modelo. Tente de novo.", state.routerError)
            assertNull(state.data?.routerModel)
        }

    @Test
    fun `without options the router's picker does not open and says why`() =
        runTest {
            server.backend.route("GET", OPTIONS_PATH, status(404))
            val model = newViewModel()
            model.until { it.data != null }

            model.openRouterPicker()

            val state = model.until { it.routerError != null }
            assertEquals(AgentTexts.MODELS_UNAVAILABLE, state.routerError)
            assertNull(state.routerPick)
        }

    @Test
    fun `saving and removing say so and move the focus`() =
        runTest {
            val model = loaded()
            val revisor: PersonAgent =
                model.state.value.data!!
                    .agents
                    .first { it.id == "ag-reviewer" }

            model.onFormResult(AgentFormResult.Saved(revisor, created = true))
            assertEquals("Revisor criado.", model.state.value.notice)
            assertEquals("ag-reviewer", model.state.value.focusRow)
            assertEquals(
                "ag-reviewer",
                model.state.value.arrival
                    ?.key,
            )
            model.focused()
            assertNull(model.state.value.focusRow)

            model.onFormResult(AgentFormResult.Saved(revisor, created = false))
            assertEquals("Revisor salvo.", model.state.value.notice)
            assertEquals(
                2,
                model.state.value.arrival
                    ?.turn,
            )

            model.onFormResult(AgentFormResult.Removed(revisor))
            assertEquals("Agente removido: Revisor.", model.state.value.notice)
            assertEquals(ROUTER_TARGET, model.state.value.focusRow)
            model.clearNotice()
            assertEquals("", model.state.value.notice)
        }

    @Test
    fun `the default model card says what answers and how many free messages are left`() =
        runTest {
            val state = loaded().state.value

            assertEquals(CurrentModel.Model("DeepSeek Flash", ProvidersTexts.BY_APP), state.card)
            assertTrue(state.pickable)
            assertEquals(ProvidersTexts.freeLeft(7, 10), state.freeLeft)
        }

    @Test
    fun `with the free total spent and no default the card warns and there is no counter`() =
        runTest {
            server.backend.route("GET", FREE_USAGE_PATH, fixture("free-usage-spent"))
            val state = loaded().state.value

            assertEquals(CurrentModel.Warning(ProvidersTexts.freeSpent(10), ProvidersTexts.FREE_SPENT_TEXT), state.card)
            assertNull(state.freeLeft)
        }

    @Test
    fun `a default whose key is gone or whose model left is a warning`() =
        runTest {
            server.backend.route("GET", DEFAULT_MODEL_PATH, fixture("default-model-missing-key"), fixture("default-model-retired"))
            val model = loaded()

            assertTrue(model.state.value.card is CurrentModel.Warning)
            model.setVisible(false)
            model.setVisible(true)
            val retired = model.until { (it.card as? CurrentModel.Warning)?.text == ProvidersTexts.RETIRED_TEXT }

            assertEquals(ProvidersTexts.RETIRED_TEXT, (retired.card as CurrentModel.Warning).text)
        }

    @Test
    fun `without model options the card offers no change, and without the read the card is gone and the rest works`() =
        runTest {
            server.backend.route("GET", OPTIONS_PATH, status(404))
            server.backend.route("GET", FREE_USAGE_PATH, status(500))
            val model = newViewModel()

            val state = model.until { it.data != null && it.chosen != null }

            assertFalse(state.pickable)
            assertNull(state.card)
            assertNull(state.free)
            model.openDefaultPicker()
            assertNull(model.state.value.defaultPick)
        }

    @Test
    fun `a failed read of the default model hides the card without hiding the agents`() =
        runTest {
            server.backend.route("GET", DEFAULT_MODEL_PATH, status(500))
            val model = newViewModel()

            val state = model.until { it.data != null && it.picker != null }

            assertNull(state.chosen)
            assertNull(state.card)
            assertEquals(6, state.data!!.agents.size)
        }

    @Test
    fun `changing saves the default when the picker closes with a choice, and nothing without one`() =
        runTest {
            server.backend.route("PUT", DEFAULT_MODEL_PATH, fixture("default-model-saved"))
            server.backend.route("GET", DEFAULT_MODEL_PATH, fixture("default-model-unset"), fixture("default-model-saved"))
            val model = loaded()

            model.openDefaultPicker()
            model.closeDefaultPicker()
            assertEquals(emptyList<String>(), server.writes())

            model.openDefaultPicker()
            val picking = model.until { it.defaultPick != null }.defaultPick!!
            model.defaultPickChanged(
                ModelSelection(ModelProvider("openrouter"), "anthropic/claude-opus-5.6", ModelEffort.High),
                picking.memory,
            )
            assertEquals(emptyList<String>(), server.writes())
            model.closeDefaultPicker()
            val saved = model.until { !it.savingModel && it.chosen?.choice != null }

            val body = server.bodies("PUT", DEFAULT_MODEL_PATH).single()
            assertEquals("""{"provider":"openrouter","model":"anthropic/claude-opus-5.6","effort":"high"}""", body)
            assertNull(saved.defaultPick)
            assertEquals(ProvidersTexts.modelSaved("Claude Opus 5.6", "OpenRouter"), saved.notice)
        }

    /** As mesmas opções, com o provedor que a pessoa acrescentou no lugar do OpenRouter. */
    private fun ownProviderOptions(): MockResponse {
        val body = fixture("model-picker-options").getBody()!!.readUtf8()
        return MockResponse()
            .setHeader("content-type", "application/json")
            .setBody(body.replace("\"openrouter\"", "\"custom-01a\"").replace("\"OpenRouter\"", "\"Exemplo\""))
    }

    @Test
    fun `the notice names the provider the person added, not its id`() =
        runTest {
            server.backend.route("GET", OPTIONS_PATH, ownProviderOptions())
            server.backend.route("PUT", DEFAULT_MODEL_PATH, fixture("default-model-saved"))
            val model = loaded()

            model.openDefaultPicker()
            model.defaultPickChanged(
                ModelSelection(ModelProvider("custom-01a"), "anthropic/claude-opus-5.6", ModelEffort.High),
                PickerMemory(),
            )
            model.closeDefaultPicker()
            val saved = model.until { !it.savingModel && it.notice.isNotEmpty() }

            assertEquals(ProvidersTexts.modelSaved("Claude Opus 5.6", "Exemplo"), saved.notice)
        }

    @Test
    fun `the missing key of a provider the person added is fixed in Conexões, any other in Provedores`() =
        runTest {
            val choice = """{"default":{"provider":"custom-01a","model":"glimmer","effort":"medium"},"status":"missing_key"}"""
            server.backend.route(
                "GET",
                DEFAULT_MODEL_PATH,
                MockResponse().setHeader("content-type", "application/json").setBody(choice),
                fixture("default-model-missing-key"),
            )
            val model = loaded()
            val own = model.state.value

            assertEquals(ProvidersTexts.NO_CUSTOM_KEY_TEXT, (own.card as CurrentModel.Warning).text)
            assertTrue(own.ownProvider)
            model.setVisible(false)
            model.setVisible(true)
            assertTrue(model.until { !it.ownProvider }.card is CurrentModel.Warning)
        }

    @Test
    fun `a model that cannot be saved says so and keeps the previous one`() =
        runTest {
            server.backend.route("PUT", DEFAULT_MODEL_PATH, status(500))
            val model = loaded()
            model.openDefaultPicker()
            model.defaultPickChanged(ModelSelection(ModelProvider("openrouter"), "google/gemini-4-neon", ModelEffort.High), PickerMemory())

            model.closeDefaultPicker()
            val failed = model.until { it.modelFailed && !it.savingModel }

            assertNull(failed.chosen?.choice)
        }

    @Test
    fun `coming back from Provedores reads the default model, the balance and the options again`() =
        runTest {
            server.backend.route("GET", DEFAULT_MODEL_PATH, fixture("default-model-unset"), fixture("default-model-saved"))
            val model = loaded()
            assertNull(
                model.state.value.chosen
                    ?.choice,
            )

            model.setVisible(true)
            model.setVisible(false)
            model.setVisible(true)

            model.until { it.chosen?.choice != null }
            withContext(Dispatchers.Default) {
                withTimeout(5_000) { while (server.backend.requestsTo("GET", OPTIONS_PATH).size < 2) delay(5) }
            }
        }
}
