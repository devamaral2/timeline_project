package app.braid.mobile.ui.projects

import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.project.CodePlace
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import app.braid.mobile.ui.folders.ChosenFolder
import app.braid.mobile.ui.folders.FolderListing
import app.braid.mobile.ui.folders.PickerPhase
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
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

private const val PROJECTS = "/api/projects"
private const val MACHINES = "/api/ai/machines"
private const val DESK = "00000000-0000-4000-8000-000000000001"
private const val OPEN = "$MACHINES/$DESK/folders/open"
private val FOLDER = ChosenFolder(DESK, "mesa-linux", "projetos/braid")

private fun RecordedRequest.json(): JsonObject = Json.parseToJsonElement(body.clone().readUtf8()).jsonObject

/** O formulário de "Novo projeto" pela rede: o projeto nasce em `POST /api/projects` e a pasta se liga depois, em `folders/open`. */
class NewProjectViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<NewProjectViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", MACHINES, fixture("machine-folders-machines"))
        backend.route("POST", "$MACHINES/$DESK/folders", fixture("machine-folders-home"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(): NewProjectViewModel =
        NewProjectViewModel(
            graph.projects(),
            graph.machineFolders(),
            graph.machines(),
            AppClock { Instant.parse("2026-12-24T12:00:00Z") },
        ).also(created::add)

    private suspend fun NewProjectViewModel.submitAndWait(): NewProjectUiState {
        submit()
        return state.first { !it.busy }
    }

    private fun creates() = backend.requestsTo("POST", PROJECTS)

    private fun opens() = backend.requestsTo("POST", OPEN)

    @Test
    fun `with a github repository it creates the project with the repository as plain data and nothing else`() =
        runTest {
            backend.route("POST", PROJECTS, fixture("projects-created", 201))
            val viewModel = newViewModel()

            viewModel.typeName(" braid ")
            viewModel.typeDescription(" O app. ")
            viewModel.typeRepository("https://github.com/ana/braid.git")
            val state = viewModel.submitAndWait()

            assertEquals("project-new", state.finished)
            assertNull(state.problem)
            assertEquals(
                """{"name":"braid","description":"O app.","repository":"ana/braid"}""",
                creates()
                    .single()
                    .body
                    .clone()
                    .readUtf8(),
            )
            // Ligar o repositório não libera nada ao agente: nenhuma chamada de liberação, nem de pasta.
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.startsWith("/api/ai/repositories") == true })
            assertTrue(opens().isEmpty())
        }

    @Test
    fun `without code it sends only the name and the description, and an empty description is left out`() =
        runTest {
            backend.route("POST", PROJECTS, fixture("projects-created", 201))
            val viewModel = newViewModel()

            viewModel.choosePlace(CodePlace.None)
            viewModel.typeName("braid")
            val state = viewModel.submitAndWait()

            assertEquals("project-new", state.finished)
            assertEquals(
                """{"name":"braid"}""",
                creates()
                    .single()
                    .body
                    .clone()
                    .readUtf8(),
            )
        }

    @Test
    fun `with a folder the project is created first and then the folder is linked to it`() =
        runTest {
            backend.route("POST", PROJECTS, fixture("projects-created", 201))
            backend.route("POST", OPEN, fixture("machine-folder-opened"))
            val viewModel = newViewModel()

            viewModel.choosePlace(CodePlace.Folder)
            viewModel.useFolder(FOLDER)
            // O nome do projeto é o da pasta, enquanto a pessoa não escreve outro.
            assertEquals("braid", viewModel.state.value.name)
            viewModel.typeDescription("O app.")
            val state = viewModel.submitAndWait()

            assertEquals("project-new", state.finished)
            assertEquals(
                """{"name":"braid","description":"O app."}""",
                creates()
                    .single()
                    .body
                    .clone()
                    .readUtf8(),
            )
            val open = opens().single().json()
            assertEquals("projetos/braid", open.getValue("path").toString().trim('"'))
            assertEquals("project-new", open.getValue("projectId").toString().trim('"'))
            assertFalse(open.containsKey("replace"))
            // O pedido de criar vem antes do de ligar.
            val order = backend.requests.map { it.requestUrl?.encodedPath }.filter { it == PROJECTS || it == OPEN }
            assertEquals(listOf(PROJECTS, OPEN), order)
        }

    @Test
    fun `walking into a folder already points at it so creating uses it without the button`() =
        runTest {
            backend.route("POST", PROJECTS, fixture("projects-created", 201))
            backend.route("POST", OPEN, fixture("machine-folder-opened"))
            val viewModel = newViewModel()
            viewModel.typeName("braid")
            viewModel.choosePlace(CodePlace.Folder)
            viewModel.picker.state.first { it.phase == PickerPhase.Ready && it.listing is FolderListing.Ready }
            viewModel.submit()
            assertEquals(NewProjectProblem(NewProjectField.Folder, ProjectsTexts.FOLDER_MISSING), viewModel.state.value.problem)

            // A pasta de outro projeto também serve.
            backend.route("POST", "$MACHINES/$DESK/folders", fixture("machine-folders-linked"))
            viewModel.picker.goTo("projetos/site")
            viewModel.picker.state.first { it.listing is FolderListing.Ready }
            val state = viewModel.submitAndWait()

            assertEquals("project-new", state.finished)
            assertEquals(
                "projetos/site",
                opens()
                    .single()
                    .json()
                    .getValue("path")
                    .toString()
                    .trim('"'),
            )
        }

    @Test
    fun `an invalid name or repository or a missing folder does not leave the phone`() =
        runTest {
            val viewModel = newViewModel()

            viewModel.typeName("   ")
            viewModel.submit()
            assertEquals(NewProjectProblem(NewProjectField.Name, ProjectsTexts.NAME_INVALID), viewModel.state.value.problem)

            viewModel.typeName("braid")
            assertNull(viewModel.state.value.problem)
            viewModel.typeRepository("não é um repositório")
            viewModel.submit()
            assertEquals(NewProjectProblem(NewProjectField.Repository, ProjectsTexts.REPOSITORY_INVALID), viewModel.state.value.problem)

            viewModel.choosePlace(CodePlace.Folder)
            viewModel.submit()
            assertEquals(NewProjectProblem(NewProjectField.Folder, ProjectsTexts.FOLDER_MISSING), viewModel.state.value.problem)

            assertTrue(creates().isEmpty())
        }

    @Test
    fun `a repeated name says so in the name field and nothing is linked`() =
        runTest {
            backend.route("POST", PROJECTS, status(409))
            val viewModel = newViewModel()
            viewModel.typeName("braid")
            viewModel.typeRepository("ana/braid")

            val state = viewModel.submitAndWait()

            assertEquals(NewProjectProblem(NewProjectField.Name, ProjectsTexts.NAME_TAKEN), state.problem)
            assertNull(state.finished)
        }

    @Test
    fun `a refusal of the data or a connection that fell shows the general failure of creating`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.typeName("braid")

            backend.route("POST", PROJECTS, status(400))
            assertEquals(NewProjectProblem(NewProjectField.Form, ProjectsTexts.CREATE_FAILED), viewModel.choosePlaceNoneAndSubmit().problem)

            backend.route("POST", PROJECTS, MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            assertEquals(NewProjectProblem(NewProjectField.Form, ProjectsTexts.CREATE_FAILED), viewModel.submitAndWait().problem)
        }

    private suspend fun NewProjectViewModel.choosePlaceNoneAndSubmit(): NewProjectUiState {
        choosePlace(CodePlace.None)
        return submitAndWait()
    }

    @Test
    fun `a folder that does not link keeps the project and the retry links it again without creating another`() =
        runTest {
            backend.route("POST", PROJECTS, fixture("projects-created", 201))
            backend.route(
                "POST",
                OPEN,
                fixture("machine-folder-refusal-machine-offline", 409),
                fixture("machine-folder-opened"),
            )
            val viewModel = newViewModel()
            viewModel.choosePlace(CodePlace.Folder)
            viewModel.useFolder(FOLDER)

            val failed = viewModel.submitAndWait()

            assertNull(failed.finished)
            assertEquals("project-new", failed.unlinked?.project?.id)
            assertEquals(FolderTexts.ERROR_MESSAGES["machine_offline"], failed.unlinked?.reason)
            assertEquals(1, creates().size)

            viewModel.linkAgain()
            val done = viewModel.state.first { it.finished != null }

            assertEquals("project-new", done.finished)
            assertNull(done.unlinked)
            assertEquals(1, creates().size)
            assertEquals(2, opens().size)
            assertEquals(
                setOf("project-new"),
                opens()
                    .map {
                        it
                            .json()
                            .getValue("projectId")
                            .toString()
                            .trim('"')
                    }.toSet(),
            )
        }

    @Test
    fun `a session that ends while creating asks to sign in, and a session that ends while linking remembers the project`() =
        runTest {
            backend.route("POST", PROJECTS, status(401))
            val viewModel = newViewModel()
            viewModel.typeName("braid")
            viewModel.typeRepository("ana/braid")

            val expired = viewModel.submitAndWait()
            assertTrue(expired.expired)
            assertNull(expired.finished)
            viewModel.dismissExpired()
            assertFalse(viewModel.state.value.expired)

            backend.route("POST", PROJECTS, fixture("projects-created", 201))
            backend.route("POST", OPEN, status(401))
            viewModel.choosePlace(CodePlace.Folder)
            viewModel.useFolder(FOLDER)
            val linking = viewModel.submitAndWait()

            assertTrue(linking.expired)
            assertEquals("project-new", linking.unlinked?.project?.id)
        }

    @Test
    fun `choosing the folder opens the picker and using a folder closes it`() =
        runTest {
            val viewModel = newViewModel()

            viewModel.choosePlace(CodePlace.Folder)
            viewModel.picker.state.first { it.listing is FolderListing.Ready }
            assertEquals(1, backend.requestsTo("GET", MACHINES).size)

            viewModel.useFolder(FOLDER)
            assertEquals(PickerPhase.Closed, viewModel.picker.state.value.phase)
            assertEquals(FOLDER, viewModel.state.value.folder)

            viewModel.chooseAnotherFolder()
            assertNull(viewModel.state.value.folder)
            viewModel.picker.state.first { it.listing is FolderListing.Ready }
        }
}
