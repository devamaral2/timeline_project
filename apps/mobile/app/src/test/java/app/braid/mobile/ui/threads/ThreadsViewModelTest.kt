package app.braid.mobile.ui.threads

import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.threads.DefaultThreadRepository
import app.braid.mobile.data.threads.ThreadsApi
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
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
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.time.Instant

/** A lista de threads (`GET /api/threads`): a leitura, a falha, o puxar, a página seguinte e a releitura enquanto alguma anda. */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadsViewModelTest {
    private val path = "/api/threads"
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ThreadsViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", "/api/projects", fixture("projects-list"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel() =
        ThreadsViewModel(
            DefaultThreadRepository(graph.apis.create(ThreadsApi::class.java)),
            DefaultProjectRepository(graph.apis.create(ProjectsApi::class.java)),
            AppClock { now },
        ).also(created::add)

    private suspend fun ThreadsViewModel.content() = state.first { it is ThreadsUiState.Content } as ThreadsUiState.Content

    private fun reads() = backend.requestsTo("GET", path).size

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
    fun `it lists the threads, asking for the 50 most recently active, with the name of each project`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))

            val content = newViewModel().content()

            assertEquals(
                listOf("thread-conversa", "run-deploy", "routine-1", "routine-vazia", "thread-guardada", "thread-pronta", "thread-recente"),
                content.threads.map { it.id },
            )
            assertEquals("diario", content.projectNames["project-personal"])
            assertEquals(
                "50",
                backend
                    .requestsTo("GET", path)
                    .single()
                    .requestUrl!!
                    .queryParameter("limit"),
            )
        }

    @Test
    fun `without the projects the list still shows, just without their names`() =
        runTest {
            backend.route("GET", "/api/projects", status(500))
            backend.route("GET", path, fixture("threads-list"))

            val content = newViewModel().content()

            assertEquals(7, content.threads.size)
            assertEquals(emptyMap<String, String>(), content.projectNames)
        }

    @Test
    fun `a first read that fails is a failure of the screen, and trying again reads`() =
        runTest {
            backend.route("GET", path, status(500), fixture("threads-list"))
            val viewModel = newViewModel()
            viewModel.state.first { it == ThreadsUiState.Failed }

            viewModel.retry()

            assertEquals(7, viewModel.content().threads.size)
        }

    @Test
    fun `the next page is asked with the cursor and joins the list without repeating a thread`() =
        runTest {
            backend.route("GET", path) { request ->
                if (request.requestUrl?.queryParameter("cursor") == "cursor-2") fixture("threads-page-2") else fixture("threads-page-1")
            }
            val viewModel = newViewModel()
            assertEquals("cursor-2", viewModel.content().nextCursor)

            viewModel.loadMore()
            val all = viewModel.state.first { it is ThreadsUiState.Content && it.nextCursor == null } as ThreadsUiState.Content

            assertEquals(7, all.threads.size)
            assertEquals(all.threads.map { it.id }.distinct(), all.threads.map { it.id })
            assertNull(all.nextCursor)
        }

    @Test
    fun `with a thread running it re-reads every 3 seconds, only while visible, and stops when none is left`() =
        runTest {
            var finished = false
            backend.route("GET", path) { if (finished) fixture("threads-empty") else fixture("threads-list") }
            val viewModel = newViewModel()
            viewModel.content()
            val before = reads()

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals("not visible, no polling", before, reads())

            viewModel.setVisible(true)
            finished = true
            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(before + 1)
            viewModel.state.first { it is ThreadsUiState.Content && it.threads.isEmpty() }
            val after = reads()
            advanceTimeBy(60_000)
            runCurrent()

            assertEquals(after, reads())
        }

    @Test
    fun `a pull that fails keeps the list and warns`() =
        runTest {
            var broken = false
            backend.route("GET", path) { if (broken) status(503) else fixture("threads-list") }
            val viewModel = newViewModel()
            viewModel.content()

            broken = true
            viewModel.pull()
            val failed = viewModel.state.first { it is ThreadsUiState.Content && !it.refreshing && it.notice != null }

            assertEquals(THREADS_PULL_FAILED_TEXT, (failed as ThreadsUiState.Content).notice)
            assertEquals(7, failed.threads.size)
        }
}
