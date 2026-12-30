package app.braid.mobile.ui.folders

import app.braid.mobile.data.machines.DefaultMachinesRepository
import app.braid.mobile.data.machines.MachinesApi
import app.braid.mobile.domain.machinefolders.MachineFolders
import app.braid.mobile.domain.machinefolders.folderFacts
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.runTestMainQueue
import app.braid.mobile.support.setTestMain
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val MACHINES = "/api/ai/machines"
private const val DESK = "00000000-0000-4000-8000-000000000001"
private const val NOTEBOOK = "00000000-0000-4000-8000-000000000002"
private const val OLD = "00000000-0000-4000-8000-000000000003"

private fun foldersOf(machine: String) = "$MACHINES/$machine/folders"

private fun RecordedRequest.path(): String =
    Json
        .parseToJsonElement(body.clone().readUtf8())
        .jsonObject
        .getValue("path")
        .jsonPrimitive.content

/** O disco do computador falso: a fixture de cada pasta, e o 409 de quem não existe mais. */
private val DISK =
    mapOf(
        "" to "machine-folders-home",
        "projetos" to "machine-folders-projects",
        "projetos/braid" to "machine-folders-repository",
        "projetos/site" to "machine-folders-linked",
        "projetos/site-novo" to "machine-folders-leaf",
        "Documentos" to "machine-folders-documents",
    )

/**
 * A escolha da pasta pela rede: os computadores e as pastas vêm do `MockWebServer`, com as fixtures geradas do contrato.
 * `machine-folders-machines` tem o `antigo` (desligado, visto há 2 h 10 min), a `mesa-linux` e o `notebook`, ligados.
 */
class FolderPickerControllerTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private lateinit var scope: CoroutineScope
    private var expired = 0

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        expired = 0
        backend.route("GET", MACHINES, fixture("machine-folders-machines"))
        listOf(DESK, NOTEBOOK).forEach { machine ->
            backend.route("POST", foldersOf(machine)) { request ->
                DISK[request.path()]?.let { fixture(it) } ?: fixture("machine-folder-refusal-folder-not-found", 409)
            }
        }
    }

    @After
    fun tearDown() {
        scope.cancel()
        backend.close()
        resetTestMain()
    }

    private fun newController() =
        FolderPickerController(
            DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java)),
            graph.machineFolders(),
            AppClock { Instant.parse("2026-12-24T12:00:00Z") },
            scope,
        ) { expired++ }

    private suspend fun FolderPickerController.opened(): FolderPickerState {
        open()
        return state.first { it.phase != PickerPhase.Loading && it.phase != PickerPhase.Closed && it.listing != FolderListing.Loading }
    }

    private suspend fun FolderPickerController.listed(path: String): MachineFolders =
        (state.first { it.path == path && it.listing is FolderListing.Ready }.listing as FolderListing.Ready).data

    private fun reads(machine: String = DESK): List<String> = backend.requestsTo("POST", foldersOf(machine)).map { it.path() }

    @Test
    fun `it reads nothing until it is opened`() =
        runTest {
            val controller = newController()

            assertEquals(PickerPhase.Closed, controller.state.value.phase)
            withContext(Dispatchers.Default) { delay(100) }
            assertTrue(backend.requests.isEmpty())
        }

    @Test
    fun `it starts on the first computer that is on, in the home folder, and says since when the others gave no sign`() =
        runTest {
            val state = newController().opened()

            assertEquals(PickerPhase.Ready, state.phase)
            assertEquals(DESK, state.machineId)
            assertEquals("", state.path)
            assertEquals(listOf("antigo", "mesa-linux", "notebook"), state.machines.map { it.name })
            assertEquals(listOf("Desligado, visto há 2 h", "Ligado", "Ligado"), state.machines.map { it.status })
            assertEquals(listOf("Pasta pessoal"), state.crumbs.map { it.name })
            assertEquals(listOf("Documentos", "projetos"), (state.listing as FolderListing.Ready).data.folders.map { it.name })
            assertEquals(listOf(""), reads())
            assertNull("a pasta pessoal nunca se usa", state.here())
        }

    @Test
    fun `a computer that is off is not chosen, and another that is on is read from its home folder`() =
        runTest {
            val controller = newController()
            controller.opened()

            controller.selectMachine(OLD)
            assertEquals(DESK, controller.state.value.machineId)
            assertTrue(backend.requestsTo("POST", foldersOf(OLD)).isEmpty())

            controller.enter("projetos")
            controller.listed("projetos")
            controller.selectMachine(NOTEBOOK)
            controller.state.first { it.machineId == NOTEBOOK && it.listing is FolderListing.Ready }

            assertEquals("", controller.state.value.path)
            assertEquals(listOf(""), reads(NOTEBOOK))
        }

    @Test
    fun `it walks into folders by relative paths, and the crumbs and the back walk out`() =
        runTest {
            val controller = newController()
            controller.opened()
            assertFalse(controller.state.value.canGoUp)

            controller.enter("projetos")
            val projects = controller.listed("projetos")
            assertEquals(listOf("Repositório git", "Repositório git · Projeto Site", ""), projects.folders.map { folderFacts(it) })

            controller.enter("braid")
            controller.listed("projetos/braid")
            assertEquals(
                listOf("Pasta pessoal", "projetos", "braid"),
                controller.state.value.crumbs
                    .map { it.name },
            )
            assertEquals(
                listOf("", "projetos", "projetos/braid"),
                controller.state.value.crumbs
                    .map { it.path },
            )
            assertTrue(controller.state.value.canGoUp)

            controller.up()
            controller.listed("projetos")
            controller.goTo("")
            controller.listed("")
            assertFalse(controller.state.value.canGoUp)
            // Na pasta pessoal o voltar do sistema não faz nada aqui: a tela é que sai.
            controller.up()
            assertEquals("", controller.state.value.path)
            assertEquals(listOf("", "projetos", "projetos/braid", "projetos", ""), reads())
        }

    @Test
    fun `any folder but the home one is pointed at by walking into it, also the one of another project`() =
        runTest {
            val controller = newController()
            controller.opened()
            controller.enter("projetos")
            controller.listed("projetos")

            controller.enter("site")
            val linked = controller.listed("projetos/site")
            assertEquals("Site", linked.project?.name)
            assertEquals(ChosenFolder(DESK, "mesa-linux", "projetos/site"), controller.state.value.here())

            controller.goTo("projetos")
            controller.listed("projetos")
            controller.enter("braid")
            controller.listed("projetos/braid")
            assertEquals(ChosenFolder(DESK, "mesa-linux", "projetos/braid"), controller.state.value.here())
        }

    @Test
    fun `closing stops everything and an answer that arrives late does not come back to the screen`() =
        runTest {
            val controller = newController()
            controller.opened()

            controller.close()

            assertEquals(FolderPickerState(), controller.state.value)
            withContext(Dispatchers.Default) { delay(150) }
            runTestMainQueue()
            assertEquals(PickerPhase.Closed, controller.state.value.phase)
        }

    @Test
    fun `a folder that vanished shows why and keeps the crumbs, and trying again reads it again`() =
        runTest {
            val controller = newController()
            controller.opened()
            backend.route("POST", foldersOf(DESK)) { fixture("machine-folder-refusal-folder-not-found", 409) }

            controller.enter("projetos")
            val failed = controller.state.first { it.listing is FolderListing.Failed }
            assertEquals("Essa pasta não está mais no computador.", (failed.listing as FolderListing.Failed).message)
            assertEquals("projetos", failed.path)
            assertEquals(PickerPhase.Ready, failed.phase)
            assertTrue(failed.canGoUp)
            assertNull("a pasta que não abriu não se usa", failed.here())

            backend.route("POST", foldersOf(DESK)) { fixture("machine-folders-projects") }
            controller.retryListing()
            assertEquals(3, controller.listed("projetos").folders.size)
        }

    @Test
    fun `a connection that fell shows the general failure of the folder, and a failure to read the computers can be tried again`() =
        runTest {
            backend.route(
                "GET",
                MACHINES,
                MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST),
                fixture("machine-folders-machines"),
            )
            val controller = newController()
            controller.open()
            controller.state.first { it.phase == PickerPhase.Failed }

            controller.open()
            val state = controller.state.first { it.phase == PickerPhase.Ready && it.listing is FolderListing.Ready }
            assertNotNull(state.machineId)
        }

    @Test
    fun `a late answer of a folder already left does not replace the current one`() =
        runTest {
            val gate = RequestGate()
            val controller = newController()
            controller.opened()
            gate.close()
            backend.route("POST", foldersOf(DESK)) { request ->
                if (request.path() == "projetos") gate.pass()
                DISK[request.path()]?.let { fixture(it) } ?: fixture("machine-folder-refusal-folder-not-found", 409)
            }

            controller.enter("projetos")
            controller.goTo("")
            controller.listed("")
            gate.open()
            withContext(Dispatchers.Default) { delay(150) }
            runTestMainQueue()

            val state = controller.state.value
            assertEquals("", state.path)
            assertEquals(listOf("Documentos", "projetos"), (state.listing as FolderListing.Ready).data.folders.map { it.name })
        }

    @Test
    fun `with no computer or none on it says what to do, and trying again starts when one appears`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            val controller = newController()
            controller.open()
            assertEquals(PickerPhase.NoMachines, controller.state.first { it.phase != PickerPhase.Loading }.phase)

            backend.route("GET", MACHINES, fixture("machine-folders-machines-offline"))
            controller.open()
            assertEquals(PickerPhase.AllOffline, controller.state.first { it.phase == PickerPhase.AllOffline }.phase)
            assertTrue(backend.requestsTo("POST", foldersOf(DESK)).isEmpty())

            backend.route("GET", MACHINES, fixture("machine-folders-machines"))
            controller.open()
            assertEquals(DESK, controller.state.first { it.phase == PickerPhase.Ready && it.listing is FolderListing.Ready }.machineId)
        }

    @Test
    fun `a session that ends while reading tells the owner and closes`() =
        runTest {
            val controller = newController()
            controller.opened()
            backend.route("POST", foldersOf(DESK), status(401))

            controller.enter("projetos")
            controller.state.first { it.phase == PickerPhase.Closed }

            assertEquals(1, expired)
        }
}
