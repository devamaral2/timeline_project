package app.braid.mobile.domain.agents

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.ModelOptionsDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Os agentes e o Roteador do seletor pela rede: o repositório real contra o servidor de teste. */
class PersonAgentsStoreTest {
    private val agentsPath = "/api/ai/agents"
    private val programmerPath = "/api/ai/agents/agent-programmer"
    private val routerPath = "/api/ai/router-model"
    private val companies =
        requireNotNull(
            BraidJson.decodeFromJsonElement(ModelOptionsDto.serializer(), Fixtures.json("model-picker-options")).toDomain(),
        ).companies
    private val opus = ModelSelection(ModelProvider.ClaudeCode, "opus", ModelEffort.High)

    private lateinit var backend: TestBackend
    private lateinit var store: PersonAgentsStore

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        val graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        runBlocking { graph.sessionRepository.restore() }
        store = graph.personAgents()
        backend.route("GET", agentsPath, fixture("model-picker-agents"))
        backend.route("PATCH", programmerPath, fixture("person-agent-saved"))
    }

    @After
    fun tearDown() {
        store.forget()
        backend.close()
        resetTestMain()
    }

    private suspend fun loaded(): PersonAgents {
        store.load()
        return requireNotNull(store.state.first { it.data != null }.data)
    }

    private fun model(key: String) =
        store.state.value.data
            ?.targetModel(key)

    /** O pedido chega ao servidor numa thread dele; a gravação que dá certo não muda o estado, então espera-se pelo pedido. */
    private suspend fun awaitRequests(
        method: String,
        path: String,
        count: Int = 1,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) {
            while (backend.requestsTo(method, path).size < count) delay(5)
        }
    }

    private fun bodies(
        method: String,
        path: String,
    ) = backend.requestsTo(method, path).map { it.body.clone().readUtf8() }

    @Test
    fun `the agents, the router and who guarantees privacy come from the server`() =
        runTest {
            val data = loaded()

            assertEquals(listOf("agent-programmer", "agent-nutri", "agent-checker", "agent-helper"), data.agents.map { it.id })
            assertEquals(PersonAgentKind.Checker, data.agents[2].kind)
            assertEquals(opus, data.agents[0].model)
            assertNull(data.routerModel)
            assertEquals(listOf(ModelProvider.Anthropic, ModelProvider.OpenRouter), data.privateProviders)
        }

    @Test
    fun `a choice in an agent shows at once and saves what goes in the request`() =
        runTest {
            loaded()
            val asked = ModelSelection(ModelProvider.Anthropic, "claude-sonnet-5-6", ModelEffort.XHigh)

            store.choose("agent-programmer", asked, PickerMemory(), companies)

            assertEquals(asked.copy(effort = ModelEffort.High), model("agent-programmer"))
            assertEquals(
                ModelEffort.XHigh,
                store.state.value.memory["agent-programmer"]
                    ?.effort,
            )
            awaitRequests("PATCH", programmerPath)
            assertEquals(
                """{"model":{"provider":"anthropic","model":"claude-sonnet-5-6","effort":"high"}}""",
                bodies("PATCH", programmerPath).single(),
            )

            // O que vale não mudou: não grava de novo. Uma leitura nova espera as gravações, então depois dela não há pendente.
            store.choose("agent-programmer", asked, PickerMemory(), companies)
            store.load()
            awaitRequests("GET", agentsPath, count = 2)
            assertEquals(1, bodies("PATCH", programmerPath).size)
        }

    @Test
    fun `taking the agent's own model away sends an explicit null`() =
        runTest {
            loaded()

            store.choose("agent-programmer", null, PickerMemory(), companies)

            assertNull(model("agent-programmer"))
            awaitRequests("PATCH", programmerPath)
            assertEquals("""{"model":null}""", bodies("PATCH", programmerPath).single())
        }

    @Test
    fun `the router saves provider and model, and goes back to the app's model`() =
        runTest {
            backend.route("PUT", routerPath, fixture("router-model-saved"))
            backend.route("DELETE", routerPath, fixture("router-model-saved"))
            loaded()

            val haiku = ModelSelection(ModelProvider.Anthropic, "claude-haiku-5-5", ModelEffort.Medium)
            store.choose(ROUTER_TARGET, haiku, PickerMemory(), companies)
            awaitRequests("PUT", routerPath)
            assertEquals("""{"provider":"anthropic","model":"claude-haiku-5-5"}""", bodies("PUT", routerPath).single())

            store.choose(ROUTER_TARGET, null, PickerMemory(), companies)
            awaitRequests("DELETE", routerPath)
            assertNull(model(ROUTER_TARGET))
        }

    @Test
    fun `a choice the server refuses goes back to what it had, with the warning on that target`() =
        runTest {
            backend.route("PATCH", programmerPath, status(500))
            loaded()

            store.choose("agent-programmer", null, PickerMemory(), companies)
            store.state.first { it.unsaved.isNotEmpty() }

            assertEquals(setOf("agent-programmer"), store.state.value.unsaved)
            assertEquals(opus, model("agent-programmer"))
            // Uma leitura nova tira o aviso.
            store.load()
            assertTrue(
                store.state
                    .first { it.unsaved.isEmpty() }
                    .unsaved
                    .isEmpty(),
            )
        }

    @Test
    fun `a read that fails says so and keeps what was read`() =
        runTest {
            backend.route("GET", agentsPath, status(500), fixture("model-picker-agents"), status(500))

            store.load()
            assertNull(store.state.first { it.failed }.data)
            loaded()
            store.load()

            assertEquals(
                4,
                store.state
                    .first { it.failed }
                    .data
                    ?.agents
                    ?.size,
            )
        }

    @Test
    fun `another account does not inherit the agents nor what was asked in them`() =
        runTest {
            loaded()
            store.choose("agent-nutri", opus, PickerMemory(), companies)

            store.forget()

            assertEquals(PersonAgentsState(), store.state.value)
        }

    @Test
    fun `a new agent shows at once before who works behind, and a read already going does not erase it`() =
        runTest {
            backend.route("POST", agentsPath, fixture("person-agent-saved", 201))
            loaded()
            val gate = RequestGate().apply { close() }
            backend.route("GET", agentsPath) {
                gate.pass()
                fixture("model-picker-agents")
            }
            store.load()
            awaitRequests("GET", agentsPath, count = 2)

            val created = store.create(createInput(NEW_DRAFT.copy(name = "Finanças", whenToUse = "Contas")))
            gate.open()

            assertEquals("ag-financas", created.id)
            // A leitura velha é descartada e outra é feita; o agente novo nunca some.
            awaitRequests("GET", agentsPath, count = 3)
            assertEquals(
                listOf("agent-programmer", "agent-nutri", "ag-financas", "agent-checker", "agent-helper"),
                store.state.value.data!!
                    .agents
                    .map { it.id },
            )
        }
}
