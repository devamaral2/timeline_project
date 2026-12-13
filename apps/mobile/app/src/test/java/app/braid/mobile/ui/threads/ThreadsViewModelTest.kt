package app.braid.mobile.ui.threads

import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.threads.DefaultThreadRepository
import app.braid.mobile.data.threads.ThreadsApi
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.SituationChoice
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.groupThreads
import app.braid.mobile.domain.thread.rowConversation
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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

    private val put = "/api/threads/thread-conversa/situation"

    private fun sentBodies() = backend.requestsTo("PUT", put).map { Json.parseToJsonElement(it.body.readUtf8()) }

    private fun ThreadsUiState.Content.group(group: ThreadGroup) = groupThreads(threads)[group].orEmpty().map { it.id }

    @Test
    fun `switching the situation by the icon moves the row to another group and writes it on the thread`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            assertEquals(listOf("thread-conversa"), viewModel.content().group(ThreadGroup.AwaitingReview))

            viewModel.choose("thread-conversa", SituationChoice.Reserved)
            val moved =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "thread-conversa" in it.group(ThreadGroup.Reserved)
                } as ThreadsUiState.Content

            assertEquals(emptyList<String>(), moved.group(ThreadGroup.AwaitingReview))
            assertEquals(listOf("thread-conversa", "thread-guardada"), moved.group(ThreadGroup.Reserved))
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("reserved")))), sentBodies())
        }

    @Test
    fun `Sem marcacao clears the situation with a null and the thread goes back to Recentes`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-cleared"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose("thread-conversa", SituationChoice.None)
            val cleared =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "thread-conversa" in it.group(ThreadGroup.Recent)
                } as ThreadsUiState.Content

            assertEquals(listOf("thread-conversa", "run-deploy", "thread-recente").toSet(), cleared.group(ThreadGroup.Recent).toSet())
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonNull))), sentBodies())
        }

    @Test
    fun `choosing the situation the row already has writes nothing`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose("thread-conversa", SituationChoice.AwaitingReview)
            viewModel.choose("routine-1", SituationChoice.None)
            viewModel.choose("run-deploy", SituationChoice.None)

            assertEquals(0, backend.requestsTo("PUT", put).size)
            assertEquals(0, backend.requestsTo("PUT", "/api/threads/routine-1/situation").size)
            assertEquals(0, backend.requestsTo("PUT", "/api/threads/run-deploy/situation").size)
        }

    @Test
    fun `a situation the server refuses goes back to what it was, with a warning, and a routine goes back to Rotinas`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose("thread-conversa", SituationChoice.Finished)
            val failed = viewModel.state.first { it is ThreadsUiState.Content && it.notice != null } as ThreadsUiState.Content

            assertEquals(THREADS_SITUATION_FAILED_TEXT, failed.notice)
            assertEquals(listOf("thread-conversa"), failed.group(ThreadGroup.AwaitingReview))
            assertEquals(listOf("thread-pronta"), failed.group(ThreadGroup.Finished))
        }

    @Test
    fun `a refused situation on a routine leaves it in Rotinas`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", "/api/threads/routine-1/situation", status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose("routine-1", SituationChoice.Reserved)
            val failed = viewModel.state.first { it is ThreadsUiState.Content && it.notice != null } as ThreadsUiState.Content

            assertEquals(listOf("routine-1", "routine-vazia"), failed.group(ThreadGroup.Routines))
            assertEquals(emptyList<String>(), failed.group(ThreadGroup.Reserved).filter { it == "routine-1" })
        }

    @Test
    fun `Em andamento is only there with an active thread, of any kind, by the status of the last run`() =
        runTest {
            backend.route("GET", path, fixture("threads-status-list"))
            val active = newViewModel().content().inProgress

            // Na fila, trabalhando e aguardando resposta; concluída, falha e cancelada não contam.
            assertEquals(listOf("thread-queued", "thread-running", "thread-awaiting_user"), active.map { it.id })
        }

    @Test
    fun `without an active thread there is no Em andamento`() =
        runTest {
            backend.route("GET", path, fixture("threads-page-2"))

            assertEquals(emptyList<String>(), newViewModel().content().inProgress.map { it.id })
        }

    @Test
    fun `the balloon of a row leads to the conversation at the last run, the chat for a chat thread and the reading for the others`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            val threads = newViewModel().content().threads.associateBy { it.id }

            assertEquals(
                ConversationTarget.Chat("thread-conversa", "run-chat-2", focus = false),
                rowConversation(threads.getValue("thread-conversa"), forReply = true),
            )
            assertEquals(
                ConversationTarget.Reading("run-deploy", "run-deploy"),
                rowConversation(threads.getValue("run-deploy"), forReply = true),
            )
            assertEquals(
                ConversationTarget.Reading("routine-1", "run-routine-1"),
                rowConversation(threads.getValue("routine-1"), forReply = true),
            )
            // A rotina que ainda não disparou não tem conversa.
            assertNull(rowConversation(threads.getValue("routine-vazia"), forReply = true))
        }

    @Test
    fun `a chat thread waiting for the answer replies with the focus on the field, but the arrow of the strip only opens it`() =
        runTest {
            backend.route("GET", path, fixture("threads-status-list"))
            val waiting = newViewModel().content().threads.single { it.id == "thread-awaiting_user" }

            assertEquals(
                ConversationTarget.Chat("thread-awaiting_user", "run-awaiting_user", focus = true),
                rowConversation(waiting, forReply = true),
            )
            assertEquals(
                ConversationTarget.Chat("thread-awaiting_user", "run-awaiting_user", focus = false),
                rowConversation(waiting, forReply = false),
            )
        }
}
