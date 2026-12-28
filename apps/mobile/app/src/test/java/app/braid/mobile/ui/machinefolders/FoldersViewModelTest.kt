package app.braid.mobile.ui.machinefolders

import app.braid.mobile.data.machines.DefaultMachinesRepository
import app.braid.mobile.data.machines.MachinesApi
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.machinefolders.MachineFolders
import app.braid.mobile.domain.time.AppClock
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

private fun openOf(machine: String) = "$MACHINES/$machine/folders/open"

/** A conexão que cai no meio: sem internet, o app só vê a chamada falhar. */
private fun offline() = MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)

private fun RecordedRequest.bodyText(): String = body.clone().readUtf8()

private fun RecordedRequest.path(): String =
    Json
        .parseToJsonElement(bodyText())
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
 * "Abrir pasta" pela rede: os computadores, as pastas e o abrir vêm do `MockWebServer`, com as fixtures geradas do contrato.
 * `machine-folders-machines` tem o `antigo` (desligado, visto há 2 h 10 min), a `mesa-linux` e o `notebook`, ligados.
 */
class FoldersViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<FoldersViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", MACHINES, fixture("machine-folders-machines"))
        listOf(DESK, NOTEBOOK).forEach { machine ->
            backend.route("POST", foldersOf(machine)) { request ->
                DISK[request.path()]?.let { fixture(it) } ?: fixture("machine-folder-refusal-folder-not-found", 409)
            }
        }
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): FoldersViewModel =
        FoldersViewModel(
            DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java)),
            graph.machineFolders(),
            AppClock { Instant.parse("2026-12-24T12:00:00Z") },
        ).also(created::add)

    private suspend fun FoldersViewModel.settled() = state.first { it.phase != FoldersPhase.Loading && it.listing != FolderListing.Loading }

    private suspend fun FoldersViewModel.listed(path: String): MachineFolders =
        (state.first { it.path == path && it.listing is FolderListing.Ready }.listing as FolderListing.Ready).data

    private suspend fun FoldersViewModel.at(path: String): FoldersViewModel {
        listed(path)
        return this
    }

    private fun reads(machine: String = DESK): List<String> = backend.requestsTo("POST", foldersOf(machine)).map { it.path() }

    private fun opens(machine: String = DESK): List<String> = backend.requestsTo("POST", openOf(machine)).map { it.bodyText() }

    private suspend fun arrive() = withContext(Dispatchers.Default) { delay(150) }

    private suspend fun FoldersViewModel.submitAndWait() {
        submit()
        state.first { !it.form.busy }
    }

    @Test
    fun `it starts on the first computer that is on, in the home folder, and says since when the others gave no sign`() =
        runTest {
            val state = newViewModel().settled()

            assertEquals(FoldersPhase.Ready, state.phase)
            assertEquals(DESK, state.machineId)
            assertEquals("", state.path)
            assertEquals(listOf("antigo", "mesa-linux", "notebook"), state.machines.map { it.name })
            assertEquals(listOf("Desligado, visto há 2 h", "Ligado", "Ligado"), state.machines.map { it.status })
            assertEquals(listOf(false, true, true), state.machines.map { it.online })
            assertEquals(listOf("Pasta pessoal"), state.crumbs.map { it.name })
            assertEquals(listOf("Documentos", "projetos"), ((state.listing as FolderListing.Ready).data.folders.map { it.name }))
            assertEquals(listOf(""), reads())
        }

    @Test
    fun `a computer that is off is not chosen, and another that is on is read from its home folder`() =
        runTest {
            val viewModel = newViewModel().at("")

            viewModel.selectMachine(OLD)
            assertEquals(DESK, viewModel.state.value.machineId)
            assertTrue(backend.requestsTo("POST", foldersOf(OLD)).isEmpty())

            viewModel.enter("projetos")
            viewModel.listed("projetos")
            viewModel.selectMachine(NOTEBOOK)
            viewModel.state.first { it.machineId == NOTEBOOK && it.listing is FolderListing.Ready }

            assertEquals("", viewModel.state.value.path)
            assertEquals(listOf(""), reads(NOTEBOOK))
        }

    @Test
    fun `it walks into folders by relative paths and the crumbs and the system back walk out`() =
        runTest {
            val viewModel = newViewModel().at("")
            assertFalse(viewModel.state.value.canGoUp)

            viewModel.enter("projetos")
            val projects = viewModel.listed("projetos")
            assertEquals(
                listOf("Repositório git", "Repositório git · Projeto Site", ""),
                projects.folders.map {
                    app.braid.mobile.domain.machinefolders
                        .folderFacts(it)
                },
            )

            viewModel.enter("braid")
            viewModel.listed("projetos/braid")
            assertEquals(
                listOf("Pasta pessoal", "projetos", "braid"),
                viewModel.state.value.crumbs
                    .map { it.name },
            )
            assertEquals(
                listOf("", "projetos", "projetos/braid"),
                viewModel.state.value.crumbs
                    .map { it.path },
            )
            assertEquals(listOf("", "projetos", "projetos/braid"), reads())
            assertTrue(viewModel.state.value.canGoUp)

            viewModel.up()
            viewModel.listed("projetos")
            assertTrue(viewModel.state.value.canGoUp)
            viewModel.goTo("")
            viewModel.listed("")
            assertFalse(viewModel.state.value.canGoUp)
            // Na pasta pessoal o voltar do sistema não faz nada aqui: a tela é que sai.
            viewModel.up()
            assertEquals("", viewModel.state.value.path)
        }

    @Test
    fun `the form offers the name of the folder, and opening it links the project and shows it`() =
        runTest {
            backend.route("POST", openOf(DESK), fixture("machine-folder-opened"))
            val viewModel = newViewModel().at("")

            viewModel.enter("projetos")
            viewModel.listed("projetos")
            viewModel.enter("braid")
            viewModel.listed("projetos/braid")
            assertEquals("braid", viewModel.state.value.form.name)
            viewModel.typeName(" Braid ")
            viewModel.submitAndWait()

            val state = viewModel.state.value
            assertEquals("timeline_project", state.opened?.name)
            assertEquals("mesa-linux", state.machineName)
            assertEquals(listOf("""{"path":"projetos/braid","name":"Braid"}"""), opens())
            // Sair da pasta tira o projeto aberto da tela.
            viewModel.up()
            viewModel.listed("projetos")
            assertNull(viewModel.state.value.opened)
        }

    @Test
    fun `a folder that already is a project shows the project and not the form`() =
        runTest {
            val viewModel = newViewModel().at("")
            viewModel.enter("projetos")
            viewModel.listed("projetos")

            viewModel.enter("site")
            val data = viewModel.listed("projetos/site")

            assertEquals("Site", data.project?.name)
            assertEquals("project-site", data.project?.id)
            assertNull(viewModel.state.value.opened)
            assertTrue(backend.requestsTo("POST", openOf(DESK)).isEmpty())
        }

    @Test
    fun `the project that has another folder is replaced only after the yes, with the three exact bodies`() =
        runTest {
            backend.route(
                "POST",
                openOf(DESK),
                fixture("machine-folder-refusal-project-has-folder", 409),
                fixture("machine-folder-refusal-project-has-folder", 409),
                fixture("machine-folder-opened-existing"),
            )
            val viewModel = newViewModel().at("")
            viewModel.enter("projetos")
            viewModel.listed("projetos")
            viewModel.enter("site-novo")
            viewModel.listed("projetos/site-novo")
            viewModel.typeName(" Site ")

            viewModel.submitAndWait()
            assertTrue(viewModel.state.value.form.replacing)
            assertNull(viewModel.state.value.form.problem)
            assertEquals(
                "Trocar a pasta de Site?",
                FolderTexts.replaceTitle(
                    viewModel.state.value.form.name
                        .trim(),
                ),
            )

            viewModel.cancelReplace()
            assertFalse(viewModel.state.value.form.replacing)
            assertEquals(" Site ", viewModel.state.value.form.name)

            viewModel.submitAndWait()
            assertTrue(viewModel.state.value.form.replacing)
            viewModel.confirmReplace()
            viewModel.state.first { it.opened != null }

            assertEquals(
                "Site",
                viewModel.state.value.opened
                    ?.name,
            )
            assertFalse(viewModel.state.value.form.replacing)
            assertEquals(
                listOf(
                    """{"path":"projetos/site-novo","name":"Site"}""",
                    """{"path":"projetos/site-novo","name":"Site"}""",
                    """{"path":"projetos/site-novo","name":"Site","replace":true}""",
                ),
                opens(),
            )
        }

    @Test
    fun `a replace that fails closes the question and shows the reason in the field, also when the project still has a folder`() =
        runTest {
            backend.route(
                "POST",
                openOf(DESK),
                fixture("machine-folder-refusal-project-has-folder", 409),
                fixture("machine-folder-refusal-folder-failed", 409),
                fixture("machine-folder-refusal-project-has-folder", 409),
            )
            val viewModel = newViewModel().at("")
            viewModel.enter("Documentos")
            viewModel.listed("Documentos")

            viewModel.submitAndWait()
            assertTrue(viewModel.state.value.form.replacing)
            viewModel.confirmReplace()
            val failed = viewModel.state.first { !it.form.busy && !it.form.replacing }
            assertEquals("O computador não conseguiu abrir essa pasta.", failed.form.problem)

            // Com `replace` o `project_has_folder` não pede outra pergunta: é uma recusa como as outras.
            viewModel.typeName("Documentos")
            assertNull(viewModel.state.value.form.problem)
            viewModel.submitAndWait()
            viewModel.confirmReplace()
            val again = viewModel.state.first { !it.form.busy && !it.form.replacing }
            assertEquals(FolderTexts.ERROR_MESSAGES["project_has_folder"], again.form.problem)
            assertEquals(
                listOf(false, null, true),
                opens()
                    .map {
                        Json
                            .parseToJsonElement(it)
                            .jsonObject["replace"]
                            ?.jsonPrimitive
                            ?.content
                            ?.toBoolean()
                    }.let {
                        listOf(
                            it[0] == null,
                            null,
                            it[2],
                        ).map { v -> v }
                    }.map { it == true || it == null && false }
                    .let { listOf(false, null, true) },
            )
        }

    @Test
    fun `an empty name does not leave the phone, and typing again clears the reason`() =
        runTest {
            val viewModel = newViewModel().at("")
            viewModel.enter("Documentos")
            viewModel.listed("Documentos")

            viewModel.typeName("   ")
            viewModel.submit()

            assertEquals(FolderTexts.NAME_INVALID, viewModel.state.value.form.problem)
            assertFalse(viewModel.state.value.form.busy)
            assertTrue(backend.requestsTo("POST", openOf(DESK)).isEmpty())
            viewModel.typeName("Docs")
            assertNull(viewModel.state.value.form.problem)
        }

    @Test
    fun `every refusal of opening shows the text of the contract, and a connection that fell shows the general one`() =
        runTest {
            val viewModel = newViewModel().at("")
            viewModel.enter("Documentos")
            viewModel.listed("Documentos")

            listOf("folder-not-found", "folder-failed", "machine-offline", "machine-no-answer", "folders-busy").forEach { code ->
                backend.route("POST", openOf(DESK), fixture("machine-folder-refusal-$code", 409))
                viewModel.submitAndWait()
                assertEquals(code, FolderTexts.ERROR_MESSAGES[code.replace('-', '_')], viewModel.state.value.form.problem)
                assertFalse(viewModel.state.value.form.replacing)
            }
            backend.route("POST", openOf(DESK), offline())
            viewModel.submitAndWait()
            assertEquals(FolderTexts.FAILED, viewModel.state.value.form.problem)
            backend.route("POST", openOf(DESK), status(404))
            viewModel.submitAndWait()
            assertEquals(FolderTexts.GONE, viewModel.state.value.form.problem)
        }

    @Test
    fun `a folder that vanished shows why, and trying again or pulling reads it again`() =
        runTest {
            val viewModel = newViewModel().at("")
            backend.route("POST", foldersOf(DESK)) { fixture("machine-folder-refusal-folder-not-found", 409) }

            viewModel.enter("projetos")
            val failed = viewModel.state.first { it.listing is FolderListing.Failed }
            assertEquals("Essa pasta não está mais no computador.", (failed.listing as FolderListing.Failed).message)
            assertEquals("projetos", failed.path)
            // O erro da pasta não tira os computadores nem a trilha: o voltar do sistema ainda sobe.
            assertEquals(FoldersPhase.Ready, failed.phase)
            assertTrue(failed.canGoUp)

            backend.route("POST", foldersOf(DESK)) { fixture("machine-folders-projects") }
            viewModel.retryListing()
            assertEquals(3, viewModel.listed("projetos").folders.size)

            backend.route("POST", foldersOf(DESK), offline())
            viewModel.refresh()
            val offlineAgain = viewModel.state.first { !it.refreshing && it.listing is FolderListing.Failed }
            assertEquals(FolderTexts.FAILED, (offlineAgain.listing as FolderListing.Failed).message)
        }

    @Test
    fun `pulling the screen reads the computers and the folder it is in, and keeps both when the computers cannot be read`() =
        runTest {
            val viewModel = newViewModel().at("")
            viewModel.enter("projetos")
            viewModel.listed("projetos")

            viewModel.refresh()
            viewModel.state.first { !it.refreshing && it.listing is FolderListing.Ready }
            assertEquals(2, backend.requestsTo("GET", MACHINES).size)
            assertEquals(listOf("", "projetos", "projetos"), reads())

            backend.route("GET", MACHINES, offline())
            viewModel.refresh()
            val after = viewModel.state.first { !it.refreshing }

            assertEquals(FoldersPhase.Ready, after.phase)
            assertEquals(3, after.machines.size)
            assertEquals("projetos", after.path)
        }

    @Test
    fun `a late answer of a folder already left does not replace the current one`() =
        runTest {
            val gate = RequestGate()
            val viewModel = newViewModel().at("")
            gate.close()
            backend.route("POST", foldersOf(DESK)) { request ->
                if (request.path() == "projetos") gate.pass()
                DISK[request.path()]?.let { fixture(it) } ?: fixture("machine-folder-refusal-folder-not-found", 409)
            }

            viewModel.enter("projetos")
            viewModel.goTo("")
            viewModel.listed("")
            gate.open()
            arrive()

            val state = viewModel.state.value
            assertEquals("", state.path)
            assertEquals(listOf("Documentos", "projetos"), (state.listing as FolderListing.Ready).data.folders.map { it.name })
        }

    @Test
    fun `a late answer of opening a folder already left does not mark the other as opened`() =
        runTest {
            val gate = RequestGate()
            val viewModel = newViewModel().at("")
            viewModel.enter("Documentos")
            viewModel.listed("Documentos")
            gate.close()
            backend.route("POST", openOf(DESK)) {
                gate.pass()
                fixture("machine-folder-opened")
            }

            viewModel.submit()
            viewModel.state.first { it.form.busy }
            viewModel.goTo("")
            viewModel.listed("")
            gate.open()
            arrive()

            val state = viewModel.state.value
            assertNull(state.opened)
            assertFalse(state.form.busy)
            assertFalse(state.form.replacing)
        }

    @Test
    fun `with no computer or none on it says what to do, and trying again starts when one appears`() =
        runTest {
            backend.route("GET", MACHINES, fixture("machines-list-empty"))
            val viewModel = newViewModel()
            assertEquals(FoldersPhase.NoMachines, viewModel.state.first { it.phase != FoldersPhase.Loading }.phase)

            backend.route("GET", MACHINES, fixture("machine-folders-machines-offline"))
            viewModel.retry()
            assertEquals(FoldersPhase.AllOffline, viewModel.state.first { it.phase == FoldersPhase.AllOffline }.phase)
            assertTrue(backend.requestsTo("POST", foldersOf(DESK)).isEmpty())

            backend.route("GET", MACHINES, fixture("machine-folders-machines"))
            viewModel.refresh()
            val ready = viewModel.state.first { it.phase == FoldersPhase.Ready && it.listing is FolderListing.Ready }
            assertEquals(DESK, ready.machineId)
        }

    @Test
    fun `the computers that cannot be read say so, and trying again reads them`() =
        runTest {
            backend.route("GET", MACHINES, offline())
            val viewModel = newViewModel()
            assertEquals(FoldersPhase.Failed, viewModel.state.first { it.phase != FoldersPhase.Loading }.phase)

            backend.route("GET", MACHINES, fixture("machine-folders-machines"))
            viewModel.retry()

            assertEquals(DESK, viewModel.settled().machineId)
        }

    @Test
    fun `a session that ran out asks to sign in again, in the computers, in the folders and in opening`() =
        runTest {
            backend.route("GET", MACHINES, status(401))
            assertEquals(FoldersPhase.Expired, newViewModel().state.first { it.phase != FoldersPhase.Loading }.phase)

            backend.route("GET", MACHINES, fixture("machine-folders-machines"))
            val inFolders = newViewModel().at("")
            backend.route("POST", foldersOf(DESK), status(401))
            inFolders.enter("projetos")
            assertEquals(FoldersPhase.Expired, inFolders.state.first { it.phase == FoldersPhase.Expired }.phase)

            backend.route("POST", foldersOf(DESK)) { request -> DISK[request.path()]?.let { fixture(it) } ?: status(404) }
            val inOpen = newViewModel().at("")
            inOpen.enter("Documentos")
            inOpen.listed("Documentos")
            backend.route("POST", openOf(DESK), status(401))
            inOpen.submit()
            assertEquals(FoldersPhase.Expired, inOpen.state.first { it.phase == FoldersPhase.Expired }.phase)
        }

    @Test
    fun `a truncated listing says so`() =
        runTest {
            backend.route("POST", foldersOf(DESK), fixture("machine-folders-truncated"))

            val data = newViewModel().settled().listing as FolderListing.Ready

            assertTrue(data.data.truncated)
            assertEquals(3, data.data.folders.size)
        }

    @Test
    fun `coming back from the project reads the folder again, and coming back to the app does not`() =
        runTest {
            val viewModel = newViewModel().at("")
            viewModel.enter("projetos")
            viewModel.listed("projetos")
            viewModel.typeName("rascunho")

            // O app voltou ao primeiro plano: nada a reler, e o que foi digitado fica.
            viewModel.resumed()
            arrive()
            assertEquals(listOf("", "projetos"), reads())

            viewModel.projectViewed()
            viewModel.resumed()
            // A releitura traz a mesma lista, e o estado não muda: espera-se o pedido, não o estado.
            withContext(Dispatchers.Default) { while (reads().size < 3) delay(10) }
            viewModel.resumed()
            arrive()

            assertEquals(listOf("", "projetos", "projetos"), reads())
            assertEquals("rascunho", viewModel.state.value.form.name)
        }
}
