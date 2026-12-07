package app.braid.mobile.data.projects

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.closeAndJoin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

private const val PATH = "/api/projects/mark-catalog"

/** O catálogo da marca no aparelho: baixado da API, guardado no DataStore de verdade e relido ao abrir o app. */
class ProjectMarkCatalogRepositoryTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val backend = TestBackend()
    private val graph = TestGraph(backend)
    private val scopes = mutableListOf<CoroutineScope>()
    private val file by lazy { File(folder.root, "marcas.preferences_pb") }

    @After
    fun tearDown() {
        runBlocking { scopes.closeAndJoin() }
        backend.close()
    }

    /** Abrir de novo no mesmo arquivo é fechar e reabrir o app. */
    private suspend fun openApp(wrap: (DataStore<Preferences>) -> DataStore<Preferences> = { it }): DefaultProjectMarkCatalogRepository {
        scopes.closeAndJoin()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        scopes += scope
        val store = wrap(PreferenceDataStoreFactory.create(scope = scope) { file })
        return DefaultProjectMarkCatalogRepository(graph.apis.create(ProjectsApi::class.java), store)
    }

    /** O armazenamento que recusa gravar enquanto [failing]. */
    private class FlakyStore(
        private val delegate: DataStore<Preferences>,
    ) : DataStore<Preferences> by delegate {
        var failing = true

        override suspend fun updateData(transform: suspend (t: Preferences) -> Preferences): Preferences {
            if (failing) throw IOException("sem espaço")
            return delegate.updateData(transform)
        }
    }

    private fun requests() = backend.requestsTo("GET", PATH)

    /** O catálogo que o servidor dos testes manda. Quantos glifos ele tem não é assunto do app. */
    private val served = BraidJson.decodeFromString<ProjectMarkCatalogDto>(Fixtures.text("project-mark-catalog")).toDomain()

    @Test
    fun `the first open downloads the catalog`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog"))
            val marks = openApp()

            marks.refresh()

            assertEquals(served, marks.catalog.value)
            assertNull(requests().single().getHeader("If-None-Match"))
        }

    @Test
    fun `the next open revalidates the stored copy, and a 304 keeps it`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog"), status(304))
            openApp().refresh()
            val reopened = openApp()

            reopened.refresh()

            assertEquals(served, reopened.catalog.value)
            assertEquals("\"${served.version}\"", requests().last().getHeader("If-None-Match"))
        }

    @Test
    fun `a newer catalog replaces the stored one`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog-older"), fixture("project-mark-catalog"), status(500))
            openApp().refresh()
            openApp().refresh()
            val offline = openApp()

            offline.refresh()

            assertNotNull(offline.catalog.value?.glyph("sun"))
        }

    @Test
    fun `a catalog that could not be stored is written again on the next answer`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog"), status(304), status(500))
            lateinit var store: FlakyStore
            val marks = openApp { FlakyStore(it).also { flaky -> store = flaky } }

            marks.refresh()
            assertEquals(served, marks.catalog.value)
            store.failing = false
            marks.refresh()

            val offline = openApp()
            offline.refresh()
            assertEquals(served, offline.catalog.value)
        }

    @Test
    fun `without network the stored copy serves`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog"))
            openApp().refresh()
            val offline = openApp()
            backend.close()

            offline.refresh()

            assertEquals(served, offline.catalog.value)
        }

    @Test
    fun `without a copy and without network there is no catalog and nothing breaks`() =
        runBlocking {
            backend.route("GET", PATH, status(500))
            val marks = openApp()

            marks.refresh()
            marks.lookUp("sun")

            assertNull(marks.catalog.value)
        }

    @Test
    fun `a glyph the catalog does not know makes the app fetch it again`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog-older"), fixture("project-mark-catalog"))
            val marks = openApp()
            marks.refresh()

            marks.lookUp("sun")

            assertNotNull(marks.catalog.value?.glyph("sun"))
            assertEquals(2, requests().size)
        }

    @Test
    fun `a search that fails is made once for all who waited, and the next reference tries again`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog-older"), status(500), fixture("project-mark-catalog"))
            val marks = openApp()
            marks.refresh()

            coroutineScope { List(5) { async { marks.lookUp("sun") } }.awaitAll() }

            assertEquals(2, requests().size)

            marks.lookUp("sun")

            assertNotNull(marks.catalog.value?.glyph("sun"))
            assertEquals(3, requests().size)
        }

    @Test
    fun `a known glyph asks nothing, and an unknown one asks once until the next open`() =
        runBlocking {
            backend.route("GET", PATH, fixture("project-mark-catalog-older"), status(304))
            val marks = openApp()
            marks.refresh()

            marks.lookUp("wave")
            coroutineScope { List(5) { async { marks.lookUp("sun") } }.awaitAll() }
            marks.lookUp("sun")

            assertEquals(2, requests().size)

            marks.refresh()
            marks.lookUp("sun")

            assertEquals(4, requests().size)
        }
}
