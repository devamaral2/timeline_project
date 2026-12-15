package app.braid.mobile.ui.documents

import app.braid.mobile.data.artifacts.ArtifactsApi
import app.braid.mobile.data.artifacts.DefaultArtifactRepository
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.artifactTypeLabel
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.TestViewModes
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
class DocumentsViewModelTest {
    private val path = "/api/artifacts"

    /** 14 de setembro de 2026, 12:00 em São Paulo: o dia dos artefatos da fixture. */
    private val now = Instant.parse("2026-09-14T15:00:00.000Z")

    @get:Rule
    val folder = TemporaryFolder()

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private lateinit var viewModes: TestViewModes
    private val created = mutableListOf<DocumentsViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        viewModes = TestViewModes(folder.root.resolve("settings.preferences_pb"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        viewModes.close()
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(): DocumentsViewModel =
        DocumentsViewModel(DefaultArtifactRepository(graph.apis.create(ArtifactsApi::class.java)), viewModes.repository, AppClock { now })
            .also(created::add)

    private suspend fun DocumentsViewModel.loaded(): DocumentsUiState = state.first { it.artifacts != null || it.failed }

    private fun reads(): Int = backend.requestsTo("GET", path).size

    /** Espera o servidor de teste receber [count] leituras, em tempo real: a rede não anda no relógio virtual. */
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

    @Test
    fun `it reads the documents without any filter and counts them`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()

            assertNull(viewModel.state.value.artifacts)
            assertEquals("Artefatos", viewModel.state.value.caption)
            val state = viewModel.loaded()

            assertEquals(ArtifactType.known, state.shown!!.map { it.type })
            assertEquals("${ArtifactType.known.size} artefatos", state.caption)
            assertTrue(state.hasArtifacts)
            assertFalse(state.failed)
            assertNull(
                backend
                    .requestsTo("GET", path)
                    .single()
                    .requestUrl!!
                    .query,
            )
        }

    @Test
    fun `the executor list separates the person's documents from the agents' files without reading again`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            viewModel.loaded()

            chooseMode(viewModel, ViewMode.Human)
            assertEquals(
                listOf(
                    ArtifactType.Text,
                    ArtifactType.News,
                    ArtifactType.EmailSummary,
                    ArtifactType.WhatsAppSummary,
                    ArtifactType.YoutubeTranscript,
                    ArtifactType.Food,
                    ArtifactType.Sleep,
                    ArtifactType.Training,
                    ArtifactType.WalkingRunning,
                    ArtifactType.Treadmill,
                    ArtifactType.FreeTraining,
                    ArtifactType.Workout,
                ),
                viewModel.state.value.shown!!
                    .map { it.type },
            )
            assertEquals("12 artefatos", viewModel.state.value.caption)

            chooseMode(viewModel, ViewMode.Agent)
            assertEquals(
                listOf(ArtifactType.Skill, ArtifactType.Agent, ArtifactType.Router),
                viewModel.state.value.shown!!
                    .map { it.type },
            )

            chooseMode(viewModel, ViewMode.All)
            assertEquals(
                ArtifactType.known.size,
                viewModel.state.value.shown!!
                    .size,
            )
            assertEquals(1, reads())
        }

    @Test
    fun `one section per type, in the order of the types, named in the singular`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            val groups = viewModel.loaded().groups

            assertEquals(ArtifactType.known.map { it.code }, groups.map { it.typeCode })
            assertEquals("Nota", groups.first().title)
            assertEquals(viewModel.state.value.shown, groups.flatMap { it.artifacts })
        }

    @Test
    fun `a type the app does not know gets its own section, at the end, named Artefato`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-unknown"))
            val viewModel = newViewModel()
            val groups = viewModel.loaded().groups

            // A faixa leva todos os tipos do contrato (também os sem artefato) e o tipo desconhecido no fim.
            assertEquals(ArtifactType.known.map { it.code } + "hologram", groups.map { it.typeCode })
            assertEquals(listOf("text", "news", "hologram"), groups.filter { it.artifacts.isNotEmpty() }.map { it.typeCode })
            assertEquals("Artefato", groups.last().title)
            assertEquals(2, groups.last().artifacts.size)
        }

    private val newTypes = listOf(ArtifactType.News, ArtifactType.EmailSummary, ArtifactType.YoutubeTranscript)

    @Test
    fun `the list shows the three new types with their own label and icon, the person's own`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            val shown = viewModel.loaded().shown!!.filter { it.type in newTypes }

            assertEquals(
                listOf("Notícias da manhã", "Resumo da caixa de entrada", "Aula de jardinagem"),
                shown.map { it.name },
            )
            assertEquals(listOf("Notícias", "Resumo de e-mail", "Transcrição"), shown.map { artifactTypeLabel(it.type) })
            assertEquals(
                listOf(DocumentIcons.newspaper, DocumentIcons.letter, DocumentIcons.youtube),
                shown.map { DocumentIcons.glyph(it.type) },
            )
            // Nenhum cai na letra da nota de texto, e os três são diferentes entre si.
            assertEquals(3, shown.map { DocumentIcons.glyph(it.type) }.distinct().size)
            assertTrue(shown.none { DocumentIcons.glyph(it.type) == DocumentIcons.letterA })

            chooseMode(viewModel, ViewMode.Human)
            assertTrue(
                viewModel.state.value.shown!!
                    .map { it.type }
                    .containsAll(newTypes),
            )
            chooseMode(viewModel, ViewMode.Agent)
            assertTrue(
                viewModel.state.value.shown!!
                    .none { it.type in newTypes },
            )
        }

    @Test
    fun `searching the artifacts finds the new types and shows them the same way`() =
        runTest {
            backend.route("GET", path) { request ->
                if (request.requestUrl!!.queryParameter("q") == null) fixture("documents-list") else fixture("documents-list-unknown")
            }
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.search("manhã")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(2)
            val state = viewModel.state.first { it.shown?.size == 4 }

            assertEquals(
                "manhã",
                backend
                    .requestsTo("GET", path)
                    .last()
                    .requestUrl!!
                    .queryParameter("q"),
            )
            assertTrue(state.filtered)
            assertEquals(ArtifactType.News, state.shown!!.last().type)
            assertEquals(DocumentIcons.newspaper, DocumentIcons.glyph(state.shown!!.last().type))
        }

    @Test
    fun `an unknown type stays on the list with the generic label and the text sheet icon`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-unknown"))
            val viewModel = newViewModel()

            val state = viewModel.loaded()
            val unknown = state.shown!!.filter { it.type == ArtifactType.Unknown }

            assertEquals(4, state.shown!!.size)
            assertEquals(listOf("Mapa do futuro", "Projeção sem texto"), unknown.map { it.name })
            assertEquals(listOf("Artefato", "Artefato"), unknown.map { artifactTypeLabel(it.type) })
            assertEquals(listOf(DocumentIcons.letterA, DocumentIcons.letterA), unknown.map { DocumentIcons.glyph(it.type) })
            // O desconhecido é da pessoa: aparece em "Você", nunca em "Agentes".
            chooseMode(viewModel, ViewMode.Human)
            assertEquals(
                4,
                viewModel.state.value.shown!!
                    .size,
            )
            chooseMode(viewModel, ViewMode.Agent)
            assertTrue(
                viewModel.state.value.shown!!
                    .isEmpty(),
            )
        }

    @Test
    fun `a chip narrows the executor's documents on the device, with the total, and clearing brings them back`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            val loaded = viewModel.loaded()
            val all = loaded.shown!!.size
            assertFalse(loaded.facetsOn)
            // O tipo não é ficha: a faixa de glifos é o seletor.
            assertEquals(listOf("tag", "updated", "other"), loaded.facetRows.map { it.id })

            viewModel.toggleFacet("tag", "ideias")
            viewModel.toggleFacet("tag", "leitura")
            val narrowed = viewModel.state.value

            assertEquals(listOf(ArtifactType.Text, ArtifactType.News), narrowed.shown!!.map { it.type })
            assertEquals(all, narrowed.owned!!.size)
            assertTrue(narrowed.filtered)
            assertEquals(1, narrowed.activeFilters)
            // Nada foi lido de novo; os tipos que sobraram têm artefato e os outros ficam na faixa, com zero.
            assertEquals(1, reads())
            assertEquals(ArtifactType.known.map { it.code }, narrowed.groups.map { it.typeCode })
            assertEquals(listOf("text", "news"), narrowed.groups.filter { it.artifacts.isNotEmpty() }.map { it.typeCode })
            assertEquals(
                0,
                narrowed.groups
                    .first { it.typeCode == "food" }
                    .artifacts.size,
            )

            viewModel.clearFilters()
            val cleared = viewModel.state.value
            assertEquals(all, cleared.shown!!.size)
            assertFalse(cleared.filtered)
            assertEquals(1, reads())
        }

    @Test
    fun `the executor and the chips add up, and the total is what the executor leaves`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            viewModel.loaded()
            chooseMode(viewModel, ViewMode.Human)

            viewModel.toggleFacet("tag", "casa")
            val state = viewModel.state.value

            assertEquals(listOf(ArtifactType.Food), state.shown!!.map { it.type })
            assertEquals(12, state.owned!!.size)
            // Com "Você" escolhido, só os tipos da pessoa têm artefato: a das refeições; as outras colunas ficam com zero.
            assertEquals(listOf("food"), state.groups.filter { it.artifacts.isNotEmpty() }.map { it.typeCode })
            assertEquals(ArtifactType.known.map { it.code }, state.groups.map { it.typeCode })
        }

    private suspend fun chooseMode(
        viewModel: DocumentsViewModel,
        mode: ViewMode,
    ) {
        viewModes.repository.select(mode)
        viewModel.state.first { it.viewMode == mode }
    }

    @Test
    fun `typing waits 250 ms, trims, and reads with the text`() =
        runTest {
            backend.route("GET", path) { request ->
                if (request.requestUrl!!.queryParameter("q") == null) fixture("documents-list") else fixture("documents-list-filtered")
            }
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.search("  ideias ")
            assertEquals("  ideias ", viewModel.state.value.query)
            advanceTimeBy(249)
            runCurrent()
            assertEquals(1, reads())

            advanceTimeBy(1)
            runCurrent()
            awaitReads(2)
            val state = viewModel.state.first { it.shown?.size == 1 }

            assertEquals(
                "ideias",
                backend
                    .requestsTo("GET", path)
                    .last()
                    .requestUrl!!
                    .queryParameter("q"),
            )
            assertTrue(state.filtered)
            assertEquals("1 artefato", state.caption)
            // As opções não somem quando a busca estreita o resultado.
            assertTrue(state.hasArtifacts)
        }

    @Test
    fun `typing again restarts the wait, so only the last text is read`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.search("i")
            advanceTimeBy(200)
            viewModel.search("id")
            advanceTimeBy(200)
            runCurrent()
            assertEquals(1, reads())
            advanceTimeBy(50)
            runCurrent()
            awaitReads(2)

            assertEquals(
                "id",
                backend
                    .requestsTo("GET", path)
                    .last()
                    .requestUrl!!
                    .queryParameter("q"),
            )
            assertEquals(2, reads())
        }

    @Test
    fun `a search with no match says nothing was found, and clearing it reads everything again`() =
        runTest {
            backend.route("GET", path) { request ->
                if (request.requestUrl!!.queryParameter("q") == null) fixture("documents-list") else fixture("documents-list-empty")
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            viewModel.search("zzz")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(2)

            val empty = viewModel.state.first { it.shown?.isEmpty() == true }
            assertEquals(EmptyKind.NothingFound, empty.empty)
            assertEquals("0 artefatos", empty.caption)
            assertTrue(empty.hasArtifacts)

            viewModel.clearFilters()
            awaitReads(3)
            val back = viewModel.state.first { it.shown?.isNotEmpty() == true }

            assertEquals("", back.query)
            assertFalse(back.filtered)
            assertNull(
                backend
                    .requestsTo("GET", path)
                    .last()
                    .requestUrl!!
                    .queryParameter("q"),
            )
            assertNull(back.empty)
        }

    @Test
    fun `with no documents at all it says there are none yet`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-empty"))
            val viewModel = newViewModel()

            val state = viewModel.loaded()

            assertEquals(EmptyKind.NoneYet, state.empty)
            assertFalse(state.hasArtifacts)
        }

    @Test
    fun `an executor list that hides every document says nothing was found`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-filtered"))
            val viewModel = newViewModel()
            viewModel.loaded()

            chooseMode(viewModel, ViewMode.Agent)

            assertEquals(EmptyKind.NothingFound, viewModel.state.value.empty)
            assertEquals("0 artefatos", viewModel.state.value.caption)
        }

    @Test
    fun `a failed read shows the error and trying again reads once more`() =
        runTest {
            var broken = true
            backend.route("GET", path) { if (broken) status(503) else fixture("documents-list") }
            val viewModel = newViewModel()

            val failed = viewModel.loaded()
            assertTrue(failed.failed)
            assertNull(failed.artifacts)

            broken = false
            viewModel.retry()
            val state = viewModel.state.first { it.artifacts != null }

            assertFalse(state.failed)
            assertEquals(2, reads())
        }

    @Test
    fun `coming back to the screen reads again without the skeleton`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.onResume()
            awaitReads(2)

            assertEquals(
                ArtifactType.known.size,
                viewModel.state.value.shown!!
                    .size,
            )
        }

    @Test
    fun `a pull reads the list again, keeps it on screen and turns the flag on and off`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", path) {
                gate.pass()
                fixture("documents-list")
            }
            val viewModel = newViewModel()
            val before = viewModel.loaded()
            gate.close()

            viewModel.pull()

            assertTrue(viewModel.state.value.refreshing)
            awaitReads(2)
            assertEquals(before.artifacts, viewModel.state.value.artifacts)
            assertNull(viewModel.state.value.notice)
            gate.open()
            val after = viewModel.state.first { !it.refreshing }
            assertEquals(2, reads())
            assertEquals(before.artifacts, after.artifacts)
            assertFalse(after.failed)
            assertNull(after.notice)
        }

    @Test
    fun `a pull keeps the search that is applied`() =
        runTest {
            backend.route("GET", path) { request ->
                if (request.requestUrl!!.queryParameter("q") == null) fixture("documents-list") else fixture("documents-list-empty")
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            viewModel.search("zzz")
            advanceTimeBy(250)
            runCurrent()
            awaitReads(2)
            viewModel.state.first { it.shown?.isEmpty() == true }

            viewModel.pull()
            viewModel.state.first { !it.refreshing }

            assertEquals(3, reads())
            assertEquals(
                "zzz",
                backend
                    .requestsTo("GET", path)
                    .last()
                    .requestUrl!!
                    .queryParameter("q"),
            )
        }

    @Test
    fun `a second pull while one is in flight does nothing`() =
        runTest {
            val gate = RequestGate()
            backend.route("GET", path) {
                gate.pass()
                fixture("documents-list")
            }
            val viewModel = newViewModel()
            viewModel.loaded()
            gate.close()

            viewModel.pull()
            viewModel.pull()
            awaitReads(2)
            gate.open()
            viewModel.state.first { !it.refreshing }

            assertEquals(2, reads())
        }

    @Test
    fun `a failed pull keeps the list and says so, and the next read that works takes the notice away`() =
        runTest {
            var broken = false
            backend.route("GET", path) { if (broken) status(503) else fixture("documents-list") }
            val viewModel = newViewModel()
            val before = viewModel.loaded()
            broken = true

            viewModel.pull()
            val failed = viewModel.state.first { !it.refreshing }

            assertEquals(before.artifacts, failed.artifacts)
            assertFalse(failed.failed)
            assertEquals("Não foi possível atualizar os artefatos. Tente novamente.", failed.notice)

            broken = false
            viewModel.pull()
            val recovered = viewModel.state.first { !it.refreshing }

            assertNull(recovered.notice)
            assertEquals(before.artifacts, recovered.artifacts)
        }

    @Test
    fun `a pull does nothing during the first read, and on the first read's error it tries again`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            var broken = true
            backend.route("GET", path) {
                gate.pass()
                if (broken) status(500) else fixture("documents-list")
            }
            val viewModel = newViewModel()

            viewModel.pull()
            assertFalse(viewModel.state.value.refreshing)
            gate.open()
            assertTrue(viewModel.loaded().failed)

            broken = false
            gate.close()
            viewModel.pull()
            // O erro fica na tela até a leitura voltar.
            assertTrue(viewModel.state.value.failed)
            assertTrue(viewModel.state.value.refreshing)
            gate.open()
            val recovered = viewModel.state.first { !it.refreshing }

            assertFalse(recovered.failed)
            assertTrue(recovered.artifacts!!.isNotEmpty())
        }

    private val bookmarkPath = "/api/artifacts/doc-news/bookmark"

    /** Espera o servidor de teste receber a gravação, em tempo real: a rede não anda no relógio virtual. */
    private suspend fun awaitBookmarkWrites(
        count: Int,
        route: String = bookmarkPath,
    ) = withContext(Dispatchers.Default) {
        withTimeout(5_000) {
            while (backend.requestsTo("PUT", route).size <
                count
            ) {
                delay(5)
            }
        }
    }

    @Test
    fun `the screen opens on Salvos when something is saved, and Salvos lists them with the latest first`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-saved"))
            val viewModel = newViewModel()

            val state = viewModel.loaded()

            assertEquals("saved", state.initialPanel)
            assertEquals(listOf("doc-food", "doc-text", "doc-sleep"), state.saved.map { it.id })
            assertEquals(3, state.savedCount)
            // O artefato salvo continua na seção do tipo dele.
            assertEquals(listOf("text", "news", "food", "sleep"), state.groups.filter { it.artifacts.isNotEmpty() }.map { it.typeCode })
            assertEquals(
                listOf("doc-food"),
                state.groups
                    .first { it.typeCode == "food" }
                    .artifacts
                    .map { it.id },
            )
        }

    @Test
    fun `with nothing saved the screen opens on the first type and Salvos is empty`() =
        runTest {
            backend.route("GET", path, fixture("documents-list"))
            val viewModel = newViewModel()

            val state = viewModel.loaded()

            assertEquals("text", state.initialPanel)
            assertTrue(state.saved.isEmpty())
            assertEquals(0, state.savedCount)
        }

    @Test
    fun `a swipe writes at once but the row stays where it was until it shows the new state, then leaves`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-saved"))
            backend.route("PUT", bookmarkPath, MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.bookmarkCommit("doc-news", true)
            awaitBookmarkWrites(1)

            assertEquals(
                """{"bookmarked":true}""",
                backend
                    .requestsTo("PUT", bookmarkPath)
                    .single()
                    .body
                    .readUtf8(),
            )
            val committed = viewModel.state.value
            assertEquals(setOf("doc-news"), committed.leaving.keys)
            assertEquals(3, committed.savedCount)
            assertEquals(listOf("doc-food", "doc-text", "doc-sleep"), committed.saved.map { it.id })
            assertNull(committed.notice)

            viewModel.bookmarkChange("doc-news", true, "saved")
            val shown = viewModel.state.value
            // A linha já mostra e conta o estado novo, e a coluna de destino toma a cor da ação; ela ainda não mudou de lugar.
            assertEquals(4, shown.savedCount)
            assertEquals(
                app.braid.mobile.domain.swipe
                    .SwipeLanding("saved", app.braid.mobile.domain.swipe.SwipeTone.Accent),
                shown.landing,
            )
            assertEquals(listOf("doc-food", "doc-text", "doc-sleep"), shown.saved.map { it.id })
            assertTrue(shown.latest.getValue("doc-news").bookmarkedAt != null)

            viewModel.bookmarkLeave("doc-news")
            val left = viewModel.state.value
            assertTrue(left.leaving.isEmpty())
            assertNull(left.landing)
            // O recém salvo vem primeiro: o instante dele é o do gesto, o mais novo.
            assertEquals(listOf("doc-news", "doc-food", "doc-text", "doc-sleep"), left.saved.map { it.id })
            assertEquals(0, left.epoch)
        }

    @Test
    fun `unsaving leaves Salvos and the artifact stays in its type`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-saved"))
            backend.route("PUT", "/api/artifacts/doc-food/bookmark", MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.bookmarkCommit("doc-food", false)
            awaitBookmarkWrites(1, "/api/artifacts/doc-food/bookmark")
            viewModel.bookmarkChange("doc-food", false, "food")
            assertEquals(2, viewModel.state.value.savedCount)
            assertEquals(
                app.braid.mobile.domain.swipe.SwipeTone.Muted,
                viewModel.state.value.landing!!
                    .tone,
            )
            viewModel.bookmarkLeave("doc-food")

            val state = viewModel.state.value
            assertEquals(listOf("doc-text", "doc-sleep"), state.saved.map { it.id })
            assertEquals(
                listOf("doc-food"),
                state.groups
                    .first { it.typeCode == "food" }
                    .artifacts
                    .map { it.id },
            )
            assertEquals(
                """{"bookmarked":false}""",
                backend
                    .requestsTo("PUT", "/api/artifacts/doc-food/bookmark")
                    .single()
                    .body
                    .readUtf8(),
            )
        }

    @Test
    fun `a refused write brings the artifact back, bumps the round and says so`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-saved"))
            backend.route("PUT", bookmarkPath, status(500))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.bookmarkCommit("doc-news", true)
            val failed = viewModel.state.first { it.notice != null }

            assertEquals("Não foi possível guardar a mudança em Salvos. Tente novamente.", failed.notice)
            assertEquals(1, failed.epoch)
            assertTrue(failed.leaving.isEmpty())
            assertNull(failed.landing)
            assertNull(failed.artifacts!!.first { it.id == "doc-news" }.bookmarkedAt)
            assertEquals(3, failed.savedCount)
        }

    @Test
    fun `a refused write after the row already showed the new state rolls it back`() =
        runTest {
            val gate = RequestGate()
            gate.close()
            backend.route("GET", path, fixture("documents-list-saved"))
            backend.route("PUT", bookmarkPath) {
                gate.pass()
                status(500)
            }
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.bookmarkCommit("doc-news", true)
            viewModel.bookmarkChange("doc-news", true, "saved")
            viewModel.bookmarkLeave("doc-news")
            assertEquals(4, viewModel.state.value.savedCount)
            gate.open()
            val failed = viewModel.state.first { it.notice != null }

            assertEquals(3, failed.savedCount)
            assertNull(failed.artifacts!!.first { it.id == "doc-news" }.bookmarkedAt)
        }

    @Test
    fun `leaving the panel in the middle of a swipe settles the new state at once`() =
        runTest {
            backend.route("GET", path, fixture("documents-list-saved"))
            backend.route("PUT", bookmarkPath, MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            viewModel.loaded()

            viewModel.bookmarkCommit("doc-news", true)
            viewModel.settleBookmarks()

            val state = viewModel.state.value
            assertTrue(state.leaving.isEmpty())
            assertEquals(listOf("doc-news", "doc-food", "doc-text", "doc-sleep"), state.saved.map { it.id })
            assertEquals(4, state.savedCount)
        }
}
