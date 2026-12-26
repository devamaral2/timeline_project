package app.braid.mobile.ui.picker

import app.braid.mobile.data.machines.DefaultMachinesRepository
import app.braid.mobile.data.machines.MachinesApi
import app.braid.mobile.domain.machines.ComputerModelTexts
import app.braid.mobile.domain.machines.computerPickerGroup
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val MACHINES = "/api/ai/machines"

/**
 * O grupo "No seu computador" do seletor pela rede (ticket #533): as respostas são as fixtures `machines-*` geradas do contrato.
 * `machines-models-list` tem a "estação" ligada e o "notebook-velho" desligado, cada um com o Gemma 4 E2B pronto.
 */
class ComputerPickerViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ComputerPickerViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel() =
        ComputerPickerViewModel(DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java))).also(created::add)

    private fun group(viewModel: ComputerPickerViewModel) = viewModel.read.value?.let { computerPickerGroup(it.machines, it.catalog) }

    private fun reads(): Int = backend.requestsTo("GET", MACHINES).size

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) { withTimeout(5_000) { while (reads() < count) delay(5) } }

    private suspend fun arrive() = withContext(Dispatchers.Default) { delay(100) }

    @Test
    fun `opening the picker reads the computers and lists the installed models first, then what can be installed`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-models-list"))
            val viewModel = newViewModel()
            assertNull(group(viewModel))

            viewModel.load()
            viewModel.read.first { it != null }
            val group = checkNotNull(group(viewModel))

            assertEquals(ComputerModelTexts.PICKER_TITLE, group.title)
            assertEquals("${ComputerModelTexts.PICKER_EXPLANATION} ${ComputerModelTexts.PICKER_INSTALL}", group.explanation)
            assertEquals(
                listOf("Gemma 4 E2B, 2,6 GB, no estação", "Gemma 4 E2B, 2,6 GB, no notebook-velho, desligado"),
                group.rows.take(2).map { "${it.name}, ${it.detail}" },
            )
            assertTrue(group.rows.drop(2).isNotEmpty())
            assertTrue(group.rows.drop(2).none { it.selectable })
            assertEquals(1, reads())
        }

    @Test
    fun `without a computer with models the group is the catalog, to install`() =
        runTest {
            val viewModel = newViewModel()
            for (name in listOf("machines-list-empty", "machines-list")) {
                backend.route("GET", MACHINES, fixture(name))
                val before = reads()
                viewModel.load()
                awaitReads(before + 1)
                arrive()
                assertEquals(name, ComputerModelTexts.PICKER_NEEDS_APP, group(viewModel)?.explanation)
            }
        }

    @Test
    fun `when the computers cannot be read there is no group and nothing else breaks`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-models-list"), status(500))
            val viewModel = newViewModel()
            viewModel.load()
            viewModel.read.first { it != null }

            // A abertura seguinte não leva o grupo da anterior: sem a leitura, o seletor segue sem ele.
            viewModel.load()
            awaitReads(2)
            arrive()
            assertNull(group(viewModel))
        }

    @Test
    fun `a read that was still going when the picker opened again cannot bring its group back`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            backend.route("GET", MACHINES) {
                gate.pass()
                fixture("machines-models-list")
            }
            val viewModel = newViewModel()
            viewModel.load()
            awaitReads(1)
            backend.route("GET", MACHINES, status(500))
            viewModel.load()
            awaitReads(2)
            gate.open()
            arrive()

            assertNull(group(viewModel))
        }
}
