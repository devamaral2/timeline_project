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
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachineProgram
import app.braid.mobile.domain.machines.MachineTexts
import app.braid.mobile.domain.machines.WayState
import app.braid.mobile.domain.machines.machineRow
import app.braid.mobile.domain.time.AppClock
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
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val PROVIDERS = "/api/ai/providers"
private const val MACHINES = "/api/ai/machines"
private const val DESK = "00000000-0000-4000-8000-000000000001"
private const val NOTEBOOK = "00000000-0000-4000-8000-000000000002"
private const val OLD = "00000000-0000-4000-8000-000000000003"

/**
 * Os computadores da pessoa em "Provedores" pela rede (spec #501, ticket #527): as respostas são as fixtures
 * `machines-*` geradas do contrato, no `MockWebServer`. `machines-list` tem o `antigo` (desligado, visto há 2 h 10 min), o
 * `notebook` (Claude sem conta, OpenCode pronto, Codex fora) e o `mesa-linux` (Claude pronto).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ProvidersMachinesViewModelTest {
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
        backend.route("GET", MACHINES, fixture("machines-list"))
        backend.route("DELETE", "$MACHINES/$DESK", status(204))
        backend.route("DELETE", "$MACHINES/$NOTEBOOK", status(204))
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

    private suspend fun ProvidersViewModel.settled() = state.first { it.phase != ProvidersPhase.Loading && it.optionsRead }

    private suspend fun ProvidersViewModel.machinesRead() = state.first { it.machines !is MachinesState.Loading }

    private fun reads(): Int = backend.requestsTo("GET", MACHINES).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) { withTimeout(5_000) { while (reads() < count) delay(5) } }

    private suspend fun arrive() = withContext(Dispatchers.Default) { delay(100) }

    private fun TestScope.pass(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `while the computers load the section says so and the page already works`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            backend.route("GET", MACHINES) {
                gate.pass()
                fixture("machines-list")
            }
            val viewModel = newViewModel()

            val page = viewModel.settled()
            assertEquals(MachinesState.Loading, page.machines)
            assertTrue(page.loaded)
            assertTrue(page.linked.none { it.local })

            gate.open()
            val read = viewModel.machinesRead()
            assertEquals(listOf("antigo", "notebook", "mesa-linux"), read.computers.map { it.name })
        }

    @Test
    fun `a ready program on a computer that is on connects its service, with the name of the computer`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            val state = viewModel.machinesRead()

            assertEquals(listOf("anthropic", "opencode"), state.linked.filter { it.local }.map { it.id })
            val anthropic = state.services.single { it.id == "anthropic" }
            val ways = state.localWaysOf(anthropic)
            // Os ligados vêm na ordem da API (o notebook com o Claude sem conta, a mesa com ele pronto); o desligado, depois.
            assertEquals(listOf("notebook", "mesa-linux", "antigo"), ways.map { it.machineName })
            assertEquals(WayState.SignedOut, ways.single { it.machineName == "notebook" }.state)
            assertEquals(MachineProgram.Claude.loginCommand, ways.single { it.machineName == "notebook" }.command)
            assertEquals(WayState.Ready, ways.single { it.machineName == "mesa-linux" }.state)
            assertEquals(WayState.Off, ways.single { it.machineName == "antigo" }.state)
            assertNull(ways.single { it.machineName == "mesa-linux" }.command)
        }

    @Test
    fun `without a computer no service shows a local program`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            val viewModel = newViewModel()
            viewModel.settled()
            val state = viewModel.machinesRead()

            assertEquals(emptyList<Machine>(), (state.machines as MachinesState.Ready).machines)
            assertTrue(state.services.none { it.local })
            assertTrue(state.services.all { state.localWaysOf(it).isEmpty() })
        }

    @Test
    fun `the Claude Code of the computer that runs the app connects the Anthropic row by itself, with no computer in the list`() =
        runTest {
            backend.route("GET", "/api/requests/model/options", fixture("model-picker-options"))
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            backend.route("GET", PROVIDERS, fixture("providers-none-connected"))
            val viewModel = newViewModel()
            viewModel.settled()

            val state = viewModel.machinesRead()

            assertTrue(state.onHost)
            // Só ela: sem chave nem computador na lista, nenhum outro serviço liga sozinho.
            assertEquals(listOf("anthropic"), state.linked.filter { !it.tool }.map { it.id })
            assertTrue(state.localWaysOf(state.services.single { it.id == "anthropic" }).isEmpty())
        }

    @Test
    fun `a computer that is off connects nothing and says since when it gave no sign`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list"))
            val viewModel = newViewModel()
            viewModel.settled()
            val state = viewModel.machinesRead()
            val off = state.computers.single { it.id == OLD }

            assertFalse(off.online)
            assertEquals(
                WayState.Off,
                state.localWaysOf(state.services.single { it.id == "anthropic" }).single { it.machineId == OLD }.state,
            )
            assertEquals("Desligado, visto há 2 h", machineRow(off, state.now).status)
        }

    @Test
    fun `when the computers cannot be read only the section fails, and trying again reads them`() =
        runTest {
            var offline = true
            backend.route("GET", MACHINES) { if (offline) status(500) else fixture("machines-list") }
            val viewModel = newViewModel()

            val page = viewModel.settled()
            val failed = viewModel.machinesRead()
            assertEquals(MachinesState.Failed, failed.machines)
            assertTrue(page.loaded)
            assertEquals(ProvidersPhase.Ready, failed.phase)

            offline = false
            viewModel.retryMachines()
            assertEquals(MachinesState.Loading, viewModel.state.value.machines)

            assertEquals(
                3,
                viewModel.state
                    .first { it.machines is MachinesState.Ready }
                    .computers.size,
            )
        }

    @Test
    fun `a failed re-read behind the page keeps the list that is on screen`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list"), status(500))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()

            viewModel.refresh()
            viewModel.state.first { !it.refreshing }
            awaitReads(2)

            assertEquals(3, viewModel.state.value.computers.size)
            assertTrue(viewModel.state.value.machines is MachinesState.Ready)
        }

    @Test
    fun `pulling to refresh reads the computers again`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list"), fixture("machines-list-empty"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()

            viewModel.refresh()
            val refreshed = viewModel.state.first { !it.refreshing && it.computers.isEmpty() }

            assertEquals(emptyList<Machine>(), (refreshed.machines as MachinesState.Ready).machines)
            assertEquals(2, reads())
        }

    @Test
    fun `the computers are read every 30 seconds, only while the page is on screen`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"), fixture("machines-list"))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()
            assertEquals(1, reads())

            // Sem a página à vista, nada se relê.
            pass(120_000)
            arrive()
            assertEquals(1, reads())

            viewModel.setVisible(true)
            // Sem esperar de verdade: com o teste parado, o relógio de mentira andaria sozinho até o próximo laço.
            pass(29_999)
            assertEquals(1, reads())
            pass(1)
            awaitReads(2)
            viewModel.state.first { it.computers.isNotEmpty() }

            viewModel.setVisible(false)
            arrive()
            val after = reads()
            pass(120_000)
            arrive()
            assertEquals(after, reads())
        }

    @Test
    fun `removing a computer asks first, and cancelling sends nothing and returns the focus to its button`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()

            viewModel.askRemoveMachine(DESK)
            val asking = viewModel.state.value.machineRemoval
            assertEquals("mesa-linux", asking?.machine?.name)
            assertEquals(MachineTexts.removeQuestion("mesa-linux"), MachineTexts.removeQuestion(asking!!.machine.name))
            assertTrue(backend.requestsTo("DELETE", "$MACHINES/$DESK").isEmpty())

            viewModel.cancelRemoveMachine()

            assertNull(viewModel.state.value.machineRemoval)
            assertEquals(MachineFocus.Remove(DESK), viewModel.state.value.machineFocus)
            assertTrue(backend.requestsTo("DELETE", "$MACHINES/$DESK").isEmpty())
            assertEquals(3, viewModel.state.value.computers.size)
        }

    @Test
    fun `confirming removes the computer, announces it, moves the focus to the title and drops what only it connected`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()
            assertTrue(
                viewModel.state.value.linked
                    .any { it.id == "anthropic" },
            )

            viewModel.askRemoveMachine(DESK)
            viewModel.removeMachine()
            val done = viewModel.state.first { it.machineRemoval == null && it.computers.size == 2 }

            assertEquals(1, backend.requestsTo("DELETE", "$MACHINES/$DESK").size)
            assertEquals(MachineTexts.removed("mesa-linux"), done.announcement)
            assertEquals(MachineFocus.Title, done.machineFocus)
            assertEquals(listOf("antigo", "notebook"), done.computers.map { it.name })
            // A mesa era o único com o Claude pronto: a Anthropic sai de "Ligados" e o OpenCode do notebook fica.
            assertEquals(listOf("opencode"), done.linked.filter { it.local }.map { it.id })
            viewModel.machineFocused()
            assertNull(viewModel.state.value.machineFocus)
        }

    @Test
    fun `while removing, cancelling does nothing and a second confirmation sends nothing more`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            backend.route("DELETE", "$MACHINES/$DESK") {
                gate.pass()
                status(204)
            }
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()

            viewModel.askRemoveMachine(DESK)
            viewModel.removeMachine()
            assertTrue(checkNotNull(viewModel.state.value.machineRemoval).busy)
            viewModel.cancelRemoveMachine()
            viewModel.removeMachine()
            assertTrue(viewModel.state.value.machineRemoval != null)

            gate.open()
            viewModel.state.first { it.machineRemoval == null }
            assertEquals(1, backend.requestsTo("DELETE", "$MACHINES/$DESK").size)
        }

    @Test
    fun `a failed removal keeps the computer in the list and the warning in the confirmation, and trying again works`() =
        runTest {
            backend.route("DELETE", "$MACHINES/$DESK", status(500), status(204))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()
            viewModel.askRemoveMachine(DESK)

            viewModel.removeMachine()
            val failed = viewModel.state.first { it.machineRemoval?.failed == true }

            assertFalse(checkNotNull(failed.machineRemoval).busy)
            assertEquals(3, failed.computers.size)
            assertEquals("", failed.announcement)

            viewModel.removeMachine()
            viewModel.state.first { it.machineRemoval == null }
            assertEquals(2, viewModel.state.value.computers.size)
        }

    @Test
    fun `a computer that was already gone corrects the list without an error`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list"), fixture("machines-list-empty"))
            backend.route("DELETE", "$MACHINES/$DESK", status(404))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()
            viewModel.askRemoveMachine(DESK)

            viewModel.removeMachine()
            val corrected = viewModel.state.first { it.machineRemoval == null && it.computers.isEmpty() }

            assertEquals(emptyList<Machine>(), (corrected.machines as MachinesState.Ready).machines)
            assertEquals("", corrected.announcement)
            assertEquals(2, reads())
        }

    @Test
    fun `a read that started before a removal cannot bring the computer back`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", MACHINES) {
                gate.pass()
                fixture("machines-list")
            }
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()

            gate.close()
            viewModel.refresh()
            awaitReads(2)
            viewModel.askRemoveMachine(DESK)
            viewModel.removeMachine()
            viewModel.state.first { it.computers.size == 2 }
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(
                listOf("antigo", "notebook"),
                viewModel.state.value.computers
                    .map { it.name },
            )
        }

    @Test
    fun `an expired session on the computers sends the page to signing in again, without the confirmation`() =
        runTest {
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()
            viewModel.askRemoveMachine(DESK)
            backend.route("POST", "/auth/token/refresh", status(500))
            backend.route("DELETE", "$MACHINES/$DESK", status(401))

            viewModel.removeMachine()
            val expired = viewModel.state.first { it.phase == ProvidersPhase.Expired }

            assertNull(expired.machineRemoval)
            assertEquals(3, expired.computers.size)
        }

    @Test
    fun `leaving the page closes the confirmation`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.machinesRead()
            viewModel.askRemoveMachine(NOTEBOOK)

            viewModel.leave()

            assertNull(viewModel.state.value.machineRemoval)
        }
}
