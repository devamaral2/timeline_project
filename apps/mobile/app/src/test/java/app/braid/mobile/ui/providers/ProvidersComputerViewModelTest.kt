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
import app.braid.mobile.domain.machines.COMPUTER_MODELS_ID
import app.braid.mobile.domain.machines.ComputerModel
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.FIRST_VERSIONS
import app.braid.mobile.domain.machines.ModelFailure
import app.braid.mobile.domain.machines.ModelRequestAction
import app.braid.mobile.domain.machines.OllamaVersion
import app.braid.mobile.domain.machines.computerGroups
import app.braid.mobile.domain.machines.isCatalogGroup
import app.braid.mobile.domain.machines.listedGroups
import app.braid.mobile.domain.machines.ollamaVersions
import app.braid.mobile.domain.machines.searchCount
import app.braid.mobile.domain.providers.rowBadges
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
import kotlinx.serialization.json.jsonObject
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val PROVIDERS = "/api/ai/providers"
private const val MACHINES = "/api/ai/machines"
private const val STATION = "00000000-0000-4000-8000-000000000004"
private const val ASK = "$MACHINES/$STATION/models"
private const val NOW = "2026-12-24T12:00:00Z"
private const val OFFICE = "00000000-0000-4000-8000-000000000007"
private const val NOTEBOOK = "00000000-0000-4000-8000-000000000008"
private const val OLLAMA = "/api/ai/ollama-models"
private const val OFFICE_ASK = "$MACHINES/$OFFICE/models"

/**
 * Os modelos do computador em "Provedores" pela rede (spec #524, ticket #533): as respostas são as fixtures
 * `machines-models-*` geradas do contrato, no `MockWebServer`. `before` é a "estação" ligada com um modelo de cada estado e sem
 * nenhum pedido de longe; `download` e `stop` são o computador como a API o devolve depois de cada pedido.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ProvidersComputerViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProvidersViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", PROVIDERS, fixture("providers-mixed"))
        backend.route("GET", "/api/ai/vault", fixture("vault-mixed"))
        // Sem o Claude Code do computador que roda o app: a Anthropic só fica ligada por um computador da pessoa.
        backend.route("GET", "/api/requests/model/options", fixture("chat-model-options"))
        backend.route("GET", MACHINES, answer("machines-models-asked", "before"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    /** Um pedaço de uma fixture (`before`, `download`, `stop`, `notOnMachine`...) como resposta da API. */
    private fun answer(
        name: String,
        part: String,
        code: Int = 200,
    ): MockResponse =
        MockResponse()
            .setResponseCode(code)
            .setHeader("Content-Type", "application/json")
            .setBody(
                Fixtures
                    .json(name)
                    .jsonObject
                    .getValue(part)
                    .toString(),
            )

    private fun newViewModel(): ProvidersViewModel =
        ProvidersViewModel(
            DefaultProvidersRepository(graph.apis.create(ProvidersApi::class.java)),
            DefaultVaultRepository(graph.apis.create(VaultApi::class.java)),
            ModelSelector(DefaultChatRepository(graph.apis.create(RequestsApi::class.java)), InMemoryModelSelectionStore()),
            DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java)),
            AppClock { Instant.parse(NOW) },
        ).also(created::add)

    private suspend fun ProvidersViewModel.read(): ProvidersUiState {
        state.first { it.phase != ProvidersPhase.Loading && it.optionsRead }
        return state.first { it.machines !is MachinesState.Loading }
    }

    private fun ProvidersUiState.model(id: String): ComputerModel =
        computerGroups(computers, Instant.parse(NOW)).flatMap { it.models }.single { it.id == id }

    private fun reads(): Int = backend.requestsTo("GET", MACHINES).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) { withTimeout(5_000) { while (reads() < count) delay(5) } }

    private suspend fun arrive() = withContext(Dispatchers.Default) { delay(100) }

    private fun TestScope.pass(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `the row of the models is the last service and goes to Ligados with a ready model on a computer that is on`() =
        runTest {
            val viewModel = newViewModel()
            val state = viewModel.read()

            val row = state.services.last()
            assertEquals(COMPUTER_MODELS_ID, row.id)
            assertEquals(ComputerModelTexts.TITLE, row.name)
            assertTrue(row.connected)
            assertEquals(COMPUTER_MODELS_ID, state.linked.last().id)
            assertEquals(listOf("Gemma 4 E2B", "Baixando 2 modelos"), rowBadges(row).map { it.text })
            assertTrue(state.computersBusy)
        }

    @Test
    fun `without a computer the row invites to download, and it is the first row of Para ligar`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            val viewModel = newViewModel()
            val state = viewModel.read()

            val row = state.services.last()
            assertFalse(row.connected)
            assertEquals(listOf(ComputerModelTexts.BADGE_IDLE), rowBadges(row).map { it.text })
            // A linha dos modelos do computador abre a seção, e depois dela vêm todos os serviços, sem lista curta.
            assertEquals(COMPUTER_MODELS_ID, state.toConnect.first().id)
            assertTrue(state.toConnect.map { it.id }.containsAll(listOf("anthropic", "openai", "openrouter", "groq")))
            assertFalse(state.computersBusy)
        }

    @Test
    fun `asking to download sends the request, swaps the button, announces it and moves the focus to the model`() =
        runTest {
            backend.route("PUT", "$ASK/para-baixar/request", answer("machines-models-asked", "download"))
            val viewModel = newViewModel()
            val model = viewModel.read().model("para-baixar")
            assertEquals(ModelRequestAction.Download, model.action?.kind)

            viewModel.requestModel(model)
            val done = viewModel.state.first { it.modelFocus != null }

            val sent = backend.requestsTo("PUT", "$ASK/para-baixar/request").single()
            assertEquals("""{"action":"download"}""", sent.body.readUtf8())
            assertEquals(ComputerModelTexts.requested("Qwen 3 4B"), done.announcement)
            assertEquals(model.key, done.modelFocus)
            assertTrue(done.sending.isEmpty())
            val after = done.model("para-baixar")
            assertEquals(ComputerModelTexts.REQUEST_DOWNLOAD_ON, after.pending)
            assertEquals(ModelRequestAction.Stop, after.action?.kind)
            assertEquals("Cancelar o pedido de baixar o Qwen 3 4B", after.action?.label)
            viewModel.modelFocused()
            assertNull(viewModel.state.value.modelFocus)
        }

    @Test
    fun `stopping a download asks the computer to stop and takes the button away until it reads the request`() =
        runTest {
            backend.route("PUT", "$ASK/baixando/request", answer("machines-models-asked", "stop"))
            val viewModel = newViewModel()
            val model = viewModel.read().model("baixando")
            assertEquals("Parar de baixar o Gemma 4 E4B", model.action?.label)

            viewModel.requestModel(model)
            val done = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(
                """{"action":"stop"}""",
                backend
                    .requestsTo("PUT", "$ASK/baixando/request")
                    .single()
                    .body
                    .readUtf8(),
            )
            assertEquals(ComputerModelTexts.stopRequested("Gemma 4 E4B"), done.announcement)
            val after = done.model("baixando")
            assertEquals(ComputerModelTexts.REQUEST_STOP_ON, after.pending)
            assertNull(after.action)
        }

    @Test
    fun `a model with no button sends nothing, and a second tap while the request goes sends nothing more`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            backend.route("PUT", "$ASK/para-baixar/request") {
                gate.pass()
                answer("machines-models-asked", "download")
            }
            val viewModel = newViewModel()
            val state = viewModel.read()

            viewModel.requestModel(state.model("pronto"))
            viewModel.requestModel(state.model("nao-cabe"))
            assertTrue(backend.requests.none { it.method == "PUT" })

            val model = state.model("para-baixar")
            viewModel.requestModel(model)
            assertEquals(setOf(model.key), viewModel.state.value.sending)
            viewModel.requestModel(model)
            gate.open()
            viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(1, backend.requestsTo("PUT", "$ASK/para-baixar/request").size)
            assertTrue(
                viewModel.state.value.sending
                    .isEmpty(),
            )
        }

    @Test
    fun `a model the computer no longer has says so, and the list is read again`() =
        runTest {
            backend.route("PUT", "$ASK/para-baixar/request", answer("machines-models-errors", "notOnMachine", code = 404))
            val viewModel = newViewModel()
            val model = viewModel.read().model("para-baixar")

            viewModel.requestModel(model)
            val failed = viewModel.state.first { model.key in it.modelErrors }

            assertEquals(ComputerModelTexts.REQUEST_GONE, failed.modelErrors[model.key])
            assertEquals("", failed.announcement)
            awaitReads(2)
        }

    @Test
    fun `a model that does not fit says so and the list is read again`() =
        runTest {
            backend.route("PUT", "$ASK/para-baixar/request", answer("machines-models-errors", "doesNotFit", code = 409))
            val viewModel = newViewModel()
            val model = viewModel.read().model("para-baixar")

            viewModel.requestModel(model)
            val failed = viewModel.state.first { model.key in it.modelErrors }

            assertEquals(ComputerModelTexts.REQUEST_DOES_NOT_FIT, failed.modelErrors[model.key])
            awaitReads(2)
        }

    @Test
    fun `any other failure says it could not send, keeps the button and lets the person ask again, clearing the error`() =
        runTest {
            backend.route("PUT", "$ASK/para-baixar/request", status(500), answer("machines-models-asked", "download"))
            val viewModel = newViewModel()
            val model = viewModel.read().model("para-baixar")

            viewModel.requestModel(model)
            val failed = viewModel.state.first { model.key in it.modelErrors }

            assertEquals(ComputerModelTexts.REQUEST_FAILED, failed.modelErrors[model.key])
            assertEquals(ModelRequestAction.Download, failed.model("para-baixar").action?.kind)
            assertEquals(1, reads())

            viewModel.requestModel(model)
            val done = viewModel.state.first { it.announcement.isNotEmpty() }
            assertTrue(done.modelErrors.isEmpty())
        }

    @Test
    fun `an expired session on a request sends the page to signing in again`() =
        runTest {
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            val viewModel = newViewModel()
            val model = viewModel.read().model("para-baixar")
            backend.route("POST", "/auth/token/refresh", status(500))
            backend.route("PUT", "$ASK/para-baixar/request", status(401))

            viewModel.requestModel(model)
            val expired = viewModel.state.first { it.phase == ProvidersPhase.Expired }

            assertTrue(expired.modelErrors.isEmpty())
            assertTrue(expired.sending.isEmpty())
        }

    @Test
    fun `a read that started before a request cannot take the answer away`() =
        runTest {
            val gate = RequestGate()
            backend.route("PUT", "$ASK/para-baixar/request", answer("machines-models-asked", "download"))
            val viewModel = newViewModel()
            val model = viewModel.read().model("para-baixar")

            backend.route("GET", MACHINES) {
                gate.pass()
                answer("machines-models-asked", "before")
            }
            gate.close()
            viewModel.refresh()
            awaitReads(2)
            viewModel.requestModel(model)
            viewModel.state.first { it.announcement.isNotEmpty() }
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(
                ComputerModelTexts.REQUEST_DOWNLOAD_ON,
                viewModel.state.value
                    .model("para-baixar")
                    .pending,
            )
        }

    @Test
    fun `searching a model lists only the ones that match, opens the row and counts the models, not the row`() =
        runTest {
            val viewModel = newViewModel()
            val state = viewModel.read()
            val groups = computerGroups(state.computers, Instant.parse(NOW))

            viewModel.search("gemma")
            val searched = viewModel.state.value

            assertEquals(listOf(COMPUTER_MODELS_ID), searched.results.map { it.id })
            assertEquals(COMPUTER_MODELS_ID, searched.open?.id)
            assertEquals(3, searched.resultCount)
            assertEquals(searchCount(groups, "gemma"), searched.resultCount)

            viewModel.search("baixar")
            // "local baixar" acha a linha, e nenhum nome casa: a linha lista todos e a contagem soma todos.
            assertEquals(8, viewModel.state.value.resultCount)

            viewModel.search("anthropic")
            assertEquals(1, viewModel.state.value.resultCount)
        }

    /**
     * Quando cada leitura dos computadores chegou, no relógio de mentira do teste: com o teste esperando a rede, o relógio anda
     * até o próximo laço, então o intervalo entre as leituras é o que diz qual ritmo valeu.
     */
    private fun TestScope.stamp(replies: List<String>): List<Long> {
        val stamps = java.util.concurrent.CopyOnWriteArrayList<Long>()
        backend.route("GET", MACHINES) {
            val at = stamps.size
            stamps += testScheduler.currentTime
            if (replies[minOf(at, replies.size - 1)] ==
                "busy"
            ) {
                answer("machines-models-asked", "before")
            } else {
                fixture("machines-list-empty")
            }
        }
        return stamps
    }

    @Test
    fun `the computers are read every 10 seconds while a model downloads, then every 30, only with the page on screen`() =
        runTest {
            val stamps = stamp(listOf("busy", "idle"))
            val viewModel = newViewModel()
            viewModel.read()
            assertEquals(1, stamps.size)

            // Sem a página à vista, nada se relê.
            pass(120_000)
            arrive()
            assertEquals(1, stamps.size)

            val shown = testScheduler.currentTime
            viewModel.setVisible(true)
            awaitReads(3)
            viewModel.setVisible(false)

            // Baixando: 10 s. Sem o que baixar nem pedido: o ritmo de sempre, 30 s (a rede real atrasa o relógio de mentira em
            // alguns instantes, então se confere a faixa depois da primeira releitura).
            val gaps = listOf(shown, stamps[1], stamps[2]).zipWithNext { before, after -> after - before }
            assertEquals(10_000L, gaps[0])
            assertTrue("o ritmo volta a 30 s sem o que baixar: $gaps", gaps[1] in 30_000L..35_000L)

            arrive()
            val after = reads()
            pass(120_000)
            arrive()
            assertEquals(after, reads())
        }

    @Test
    fun `an idle list that gets a download to follow speeds the reading up`() =
        runTest {
            val stamps = stamp(listOf("idle", "busy", "busy"))
            val viewModel = newViewModel()
            viewModel.read()
            viewModel.setVisible(true)
            assertFalse(viewModel.state.value.computersBusy)

            awaitReads(3)
            viewModel.setVisible(false)

            // A primeira releitura, no ritmo de 30 s, acha o que baixa; a seguinte vem no de 10 s (a rede real
            // atrasa o relógio de mentira em alguns instantes, então se confere a faixa, não o valor exato).
            val gaps = stamps.take(3).zipWithNext { before, after -> after - before }
            assertEquals(30_000L, gaps[0])
            assertTrue("o ritmo de 10 s vale depois de achar o download: $gaps", gaps[1] in 10_000L..15_000L)
        }

    @Test
    fun `without a computer the row lists the catalog, and asking to download only says to open the app, with no request`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            val viewModel = newViewModel()
            val state = viewModel.read()

            val listed = state.services.first { it.id == COMPUTER_MODELS_ID }
            assertTrue(state.computers.isEmpty())
            assertEquals(2, state.computerCatalog.size)
            val groups = listedGroups(computerGroups(state.computers, Instant.parse(NOW)), state.computerCatalog)
            assertTrue(groups.all(::isCatalogGroup))
            val model = groups.single().models.first()
            assertEquals(ModelRequestAction.Download, model.action?.kind)
            assertNotNull(listed)

            viewModel.requestModel(model)
            val done = viewModel.state.first { it.modelErrors.isNotEmpty() }

            assertEquals(ComputerModelTexts.INSTALL_ELSEWHERE, done.modelErrors[model.key])
            assertTrue(done.sending.isEmpty())
            assertTrue(backend.requests.none { it.method == "PUT" })
        }

    // ---------------------------------------------------------------------------------------------------------------
    // Excluir, tirar da lista e a busca no Ollama (ADR 0100/0100): as fixtures `machines-ollama` são o computador "oficina".
    // ---------------------------------------------------------------------------------------------------------------

    private fun ollamaPage(
        part: String = "before",
        code: Int = 200,
    ) = answer("machines-ollama", part, code)

    private fun routeOffice(part: String = "before") = backend.route("GET", MACHINES, ollamaPage(part))

    @Test
    fun `a model with no measure yet shows no status, and the models are ordered ready, then the Ollama ones, then the suggestions`() =
        runTest {
            routeOffice()
            val state = newViewModel().read()
            val models = computerGroups(state.computers, Instant.parse(NOW)).single().models

            assertEquals(
                listOf("bonsai-2-9b", "ollama~qwen3~1.7b", "ollama~llama3.2~3b", "ollama~gemma3~1b", "ollama~qwen3~4b", "ollama~qwen3~8b"),
                models.map { it.id },
            )
            assertNull(state.model("ollama~qwen3~4b").status)
            assertEquals("Conversa e tarefas gerais.", state.model("bonsai-2-9b").description)
            assertEquals(ComputerModelTexts.STATUS_READY, state.model("bonsai-2-9b").status)
            assertEquals(ComputerModelTexts.failure(ModelFailure.InUse), state.model("ollama~llama3.2~3b").failure)
        }

    @Test
    fun `deleting a ready model asks first, sends nothing on cancel and puts the focus back on the trash`() =
        runTest {
            routeOffice()
            val viewModel = newViewModel()
            val model = viewModel.read().model("bonsai-2-9b")
            assertEquals(ModelRequestAction.Delete, model.discard?.kind)

            viewModel.discardModel(model)
            val asking = viewModel.state.value
            assertEquals(model, asking.modelRemoval?.model)
            assertTrue(backend.requests.none { it.method == "PUT" })

            viewModel.cancelRemoveModel()
            val cancelled = viewModel.state.value
            assertNull(cancelled.modelRemoval)
            assertEquals(model.key, cancelled.discardFocus)
            assertTrue(backend.requests.none { it.method == "PUT" })
            viewModel.discardFocused()
            assertNull(viewModel.state.value.discardFocus)
        }

    @Test
    fun `confirming the delete sends the action, announces it and the model waits for the computer`() =
        runTest {
            routeOffice()
            backend.route("PUT", "$OFFICE_ASK/bonsai-2-9b/request", ollamaPage("deleted"))
            val viewModel = newViewModel()
            val model = viewModel.read().model("bonsai-2-9b")

            viewModel.discardModel(model)
            viewModel.confirmRemoveModel()
            val done = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(
                """{"action":"delete"}""",
                backend
                    .requestsTo("PUT", "$OFFICE_ASK/bonsai-2-9b/request")
                    .single()
                    .body
                    .readUtf8(),
            )
            assertEquals(ComputerModelTexts.deleteRequested(model.name), done.announcement)
            viewModel.state.first { it.modelRemoval == null }
            assertEquals(model.key, viewModel.state.value.modelFocus)
            assertEquals(
                ComputerModelTexts.REQUEST_DELETE_ON,
                viewModel.state.value
                    .model("bonsai-2-9b")
                    .pending,
            )
        }

    @Test
    fun `a delete that fails keeps the confirmation open saying it failed`() =
        runTest {
            routeOffice()
            backend.route("PUT", "$OFFICE_ASK/bonsai-2-9b/request", status(500))
            val viewModel = newViewModel()
            val model = viewModel.read().model("bonsai-2-9b")

            viewModel.discardModel(model)
            viewModel.confirmRemoveModel()
            val failed = viewModel.state.first { it.modelRemoval?.failed == true }

            assertFalse(failed.modelRemoval?.busy ?: true)
            assertEquals(ComputerModelTexts.REQUEST_FAILED, failed.modelErrors[model.key])
        }

    @Test
    fun `a model in use shows why it could not be deleted, and one the list only drops is dropped with no confirmation`() =
        runTest {
            routeOffice()
            backend.route("PUT", "$OFFICE_ASK/ollama~qwen3~4b/request", ollamaPage("dropped"))
            val viewModel = newViewModel()
            val state = viewModel.read()

            assertEquals(ComputerModelTexts.failure(ModelFailure.InUse), state.model("ollama~llama3.2~3b").failure)

            val offered = state.model("ollama~qwen3~4b")
            assertEquals(ModelRequestAction.Delete, offered.discard?.kind)
            assertEquals(ComputerModelTexts.dropLabel(offered.name, null), offered.discard?.label)
            viewModel.discardModel(offered)
            viewModel.state.first { it.announcement.isNotEmpty() }

            assertNull(viewModel.state.value.modelRemoval)
            assertEquals(
                """{"action":"delete"}""",
                backend
                    .requestsTo("PUT", "$OFFICE_ASK/ollama~qwen3~4b/request")
                    .single()
                    .body
                    .readUtf8(),
            )
        }

    @Test
    fun `a model the Ollama no longer has says so and the list is read again`() =
        runTest {
            routeOffice()
            backend.route("PUT", "$OFFICE_ASK/ollama~qwen3~4b/request", answer("machines-models-errors", "ollamaNotFound", code = 404))
            val viewModel = newViewModel()
            val model = viewModel.read().model("ollama~qwen3~4b")

            viewModel.discardModel(model)
            val failed = viewModel.state.first { model.key in it.modelErrors }

            assertEquals(ComputerModelTexts.ollamaError("ollama_model_not_found"), failed.modelErrors[model.key])
            awaitReads(2)
        }

    @Test
    fun `a limit of models on the computer says so`() =
        runTest {
            routeOffice()
            backend.route("PUT", "$OFFICE_ASK/ollama~qwen3~4b/request", answer("machines-models-errors", "limitReached", code = 409))
            val viewModel = newViewModel()
            val model = viewModel.read().model("ollama~qwen3~4b")

            assertEquals(ModelRequestAction.Download, model.action?.kind)
            viewModel.requestModel(model)
            val failed = viewModel.state.first { model.key in it.modelErrors }

            assertEquals(ComputerModelTexts.REQUEST_LIMIT, failed.modelErrors[model.key])
            assertEquals(1, reads())
        }

    private fun routeSearch(
        found: String = "search",
        tags: String = "tags",
    ) {
        backend.route("GET", OLLAMA, ollamaPage(found))
        backend.route("GET", "$OLLAMA/tags", ollamaPage(tags))
    }

    private fun searches(): List<String?> = backend.requestsTo("GET", OLLAMA).map { it.requestUrl?.queryParameter("q") }

    @Test
    fun `the search waits for the person to stop typing, asks once and lists what the Ollama found`() =
        runTest {
            routeOffice()
            routeSearch()
            val viewModel = newViewModel()
            viewModel.read()

            viewModel.searchOllama("q")
            assertNull(viewModel.state.value.ollama.found)
            viewModel.searchOllama("qw")
            viewModel.searchOllama("qwe")
            viewModel.searchOllama("qwen")
            assertEquals(OllamaRead.Loading, viewModel.state.value.ollama.found)
            val found = viewModel.state.first { it.ollama.found is OllamaRead.Ready }

            assertEquals(listOf<String?>("qwen"), searches())
            val models = (found.ollama.found as OllamaRead.Ready).value
            assertEquals(listOf("qwen3", "ana/qwen-pt", "tiny", "mini"), models.map { it.name })

            viewModel.searchOllama("")
            assertNull(viewModel.state.value.ollama.found)
            assertEquals(1, searches().size)
        }

    @Test
    fun `a search with no result and a search that fails say so`() =
        runTest {
            routeOffice()
            routeSearch(found = "searchEmpty")
            val viewModel = newViewModel()
            viewModel.read()

            viewModel.searchOllama("zzzz")
            val empty = viewModel.state.first { it.ollama.found is OllamaRead.Ready }
            assertTrue((empty.ollama.found as OllamaRead.Ready).value.isEmpty())

            backend.route("GET", OLLAMA, answer("machines-models-errors", "ollamaUnavailable", code = 502))
            viewModel.searchOllama("zzzzz")
            val failed = viewModel.state.first { it.ollama.found is OllamaRead.Failed }
            assertEquals(ComputerModelTexts.ollamaReadError("ollama_unavailable"), (failed.ollama.found as OllamaRead.Failed).text)
        }

    @Test
    fun `opening a family reads its versions, shows the known ones with their state, and the others on request`() =
        runTest {
            routeOffice()
            routeSearch()
            val viewModel = newViewModel()
            viewModel.read()
            viewModel.searchOllama("qwen")
            viewModel.state.first { it.ollama.found is OllamaRead.Ready }

            viewModel.toggleOllamaFamily("qwen3")
            val open = viewModel.state.first { it.ollama.open?.versions is OllamaRead.Ready }
            assertEquals(listOf("qwen3"), backend.requestsTo("GET", "$OLLAMA/tags").map { it.requestUrl?.queryParameter("name") })

            val versions = ollamaVersions((open.ollama.open?.versions as OllamaRead.Ready).value, open.ollamaTarget)
            assertEquals(8, versions.size)
            assertEquals(ComputerModelTexts.ollamaMore(2), ComputerModelTexts.ollamaMore(versions.size - FIRST_VERSIONS))
            // O 1.7b já está pronto e o 8b já tem pedido: a versão diz isso no lugar do botão.
            assertNotNull(versions.single { it.tag == "1.7b" }.known)
            assertNotNull(versions.single { it.tag == "8b" }.known)
            assertNull(versions.single { it.tag == "14b" }.known)

            viewModel.showAllOllamaVersions()
            assertTrue(
                viewModel.state.value.ollama.open
                    ?.all == true,
            )
            viewModel.toggleOllamaFamily("qwen3")
            assertNull(viewModel.state.value.ollama.open)
        }

    @Test
    fun `downloading a version sends its id to the computer, and the answer is the list of the computer`() =
        runTest {
            routeOffice()
            routeSearch()
            backend.route("PUT", "$OFFICE_ASK/ollama~qwen3~8b-q8_0/request", ollamaPage("downloaded"))
            val viewModel = newViewModel()
            viewModel.read()
            viewModel.searchOllama("qwen")
            viewModel.state.first { it.ollama.found is OllamaRead.Ready }
            viewModel.toggleOllamaFamily("qwen3")
            val open = viewModel.state.first { it.ollama.open?.versions is OllamaRead.Ready }
            val version =
                ollamaVersions((open.ollama.open?.versions as OllamaRead.Ready).value, open.ollamaTarget).single {
                    it.tag ==
                        "8b-q8_0"
                }

            viewModel.downloadOllama(version)
            val done = viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(
                """{"action":"download"}""",
                backend
                    .requestsTo("PUT", "$OFFICE_ASK/ollama~qwen3~8b-q8_0/request")
                    .single()
                    .body
                    .readUtf8(),
            )
            assertEquals(ComputerModelTexts.requested(version.name), done.announcement)
        }

    @Test
    fun `with two computers on the person chooses where to download, and the first one is the default`() =
        runTest {
            backend.route("GET", MACHINES, ollamaPage("beforeTwo"))
            routeSearch()
            backend.route("PUT", "$MACHINES/$NOTEBOOK/models/ollama~qwen3~14b/request", ollamaPage("downloadedOnSecond"))
            val viewModel = newViewModel()
            val state = viewModel.read()
            assertEquals(2, state.targets.size)
            assertEquals(state.targets.first().machineId, state.ollamaTarget?.machineId)

            viewModel.chooseOllamaTarget(NOTEBOOK)
            assertEquals(
                NOTEBOOK,
                viewModel.state.value.ollamaTarget
                    ?.machineId,
            )
            viewModel.searchOllama("qwen")
            viewModel.state.first { it.ollama.found is OllamaRead.Ready }
            viewModel.toggleOllamaFamily("qwen3")
            val open = viewModel.state.first { it.ollama.open?.versions is OllamaRead.Ready }
            val version =
                ollamaVersions(
                    (open.ollama.open?.versions as OllamaRead.Ready).value,
                    open.ollamaTarget,
                ).single { it.tag == "14b" }

            viewModel.downloadOllama(version)
            viewModel.state.first { it.announcement.isNotEmpty() }

            assertEquals(1, backend.requestsTo("PUT", "$MACHINES/$NOTEBOOK/models/ollama~qwen3~14b/request").size)
            assertTrue(backend.requestsTo("PUT", "$OFFICE_ASK/ollama~qwen3~14b/request").isEmpty())
        }

    @Test
    fun `the refusals of the Ollama on a download are the texts of the web`() =
        runTest {
            routeOffice()
            routeSearch()
            val viewModel = newViewModel()
            viewModel.read()
            val version = OllamaVersion("ollama~qwen3~14b", "14b", "qwen3 14b", "", null, "Baixar")

            for (
            (part, code, text) in
            listOf(
                Triple("ollamaNotSupported", 422, ComputerModelTexts.ollamaError("ollama_model_not_supported")),
                Triple("ollamaUnavailable", 502, ComputerModelTexts.ollamaError("ollama_unavailable")),
            )
            ) {
                backend.route("PUT", "$OFFICE_ASK/ollama~qwen3~14b/request", answer("machines-models-errors", part, code = code))
                viewModel.downloadOllama(version)
                val failed = viewModel.state.first { it.modelErrors["$OFFICE|ollama~qwen3~14b"] == text }
                assertEquals(text, failed.modelErrors["$OFFICE|ollama~qwen3~14b"])
            }
        }

    @Test
    fun `without a computer a download from the Ollama only says where to install the program`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            routeSearch()
            val viewModel = newViewModel()
            assertTrue(viewModel.read().targets.isEmpty())
            val version = OllamaVersion("ollama~qwen3~14b", "14b", "qwen3 14b", "", null, "Baixar")

            viewModel.downloadOllama(version)

            assertEquals(ComputerModelTexts.INSTALL_ELSEWHERE, viewModel.state.value.modelErrors["|ollama~qwen3~14b"])
            assertTrue(backend.requests.none { it.method == "PUT" })
        }
}
