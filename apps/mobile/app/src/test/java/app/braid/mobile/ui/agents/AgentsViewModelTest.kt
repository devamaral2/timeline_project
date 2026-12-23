package app.braid.mobile.ui.agents

import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.ROUTER_TARGET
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
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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

    private fun newViewModel() = AgentsViewModel(server.store, server.models).also { viewModel = it }

    private suspend fun AgentsViewModel.until(predicate: (AgentsUiState) -> Boolean) = state.first(predicate)

    private suspend fun loaded(): AgentsViewModel = newViewModel().also { model -> model.until { it.data != null && it.picker != null } }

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
}
