package app.braid.mobile.ui.threads

import app.braid.mobile.data.externalwrite.DefaultExternalWriteRepository
import app.braid.mobile.data.externalwrite.ExternalWritesApi
import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.threads.DefaultThreadRepository
import app.braid.mobile.data.threads.ThreadsApi
import app.braid.mobile.domain.swipe.SwipeTone
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.domain.thread.SITUATION_FAILED_TEXT
import app.braid.mobile.domain.thread.ThreadGroup
import app.braid.mobile.domain.thread.ThreadSituation
import app.braid.mobile.domain.thread.groupThreads
import app.braid.mobile.domain.thread.rowConversation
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
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", "/api/projects", fixture("projects-list"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel() =
        ThreadsViewModel(
            DefaultThreadRepository(graph.apis.create(ThreadsApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            DefaultProjectRepository(graph.apis.create(ProjectsApi::class.java)),
            AppClock { now },
            DefaultExternalWriteRepository(graph.apis.create(ExternalWritesApi::class.java)),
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

    private val writes = "/api/external-writes"

    private suspend fun ThreadsViewModel.approvals(expected: Map<String, Int>) =
        state.first { it is ThreadsUiState.Content && it.approvals == expected }

    @Test
    fun `it says which threads have requests waiting for approval, and reads them again when the screen comes back`() =
        runTest {
            backend.route("GET", path, fixture("threads-empty"))
            backend.route("GET", writes, fixture("external-writes-waiting"), fixture("external-writes-empty"))
            val viewModel = newViewModel()

            viewModel.approvals(mapOf("thread-comum" to 1, "routine-diaria" to 2))
            assertEquals(
                "true",
                backend
                    .requestsTo("GET", writes)
                    .single()
                    .requestUrl!!
                    .queryParameter("pending"),
            )

            viewModel.setVisible(false)
            viewModel.setVisible(true)

            viewModel.approvals(emptyMap())
        }

    @Test
    fun `the requests that could not be read leave the list as it is, and are read again on pull`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("GET", writes, status(500), fixture("external-writes-waiting"))
            val viewModel = newViewModel()
            assertEquals(7, viewModel.content().threads.size)

            viewModel.pull()

            viewModel.approvals(mapOf("thread-comum" to 1, "routine-diaria" to 2))
        }

    @Test
    fun `while a thread runs, the requests are read again only when the list changes`() =
        runTest {
            var finished = false
            backend.route("GET", path) { if (finished) fixture("threads-empty") else fixture("threads-list") }
            backend.route("GET", writes, fixture("external-writes-waiting"), fixture("external-writes-empty"))
            val viewModel = newViewModel()
            viewModel.approvals(mapOf("thread-comum" to 1, "routine-diaria" to 2))
            val before = reads()

            viewModel.setVisible(true)
            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(before + 1)
            finished = true
            advanceTimeBy(3_000)
            runCurrent()
            awaitReads(before + 2)
            viewModel.approvals(emptyMap())

            assertEquals(2, backend.requestsTo("GET", writes).size)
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

    /** O corpo do PUT: a linha muda na hora, e a gravação sai logo depois, por outra thread; espera ela chegar ao servidor. */
    private suspend fun sentBodies(id: String = "thread-conversa"): List<Any> {
        withContext(Dispatchers.Default) {
            withTimeout(5_000) {
                while (putsTo(id).isEmpty()) delay(5)
            }
        }
        return putsTo(id).map { Json.parseToJsonElement(it.body.readUtf8()) }
    }

    /**
     * A resposta do servidor já foi aplicada: o PUT chegou e deu tempo de a resposta voltar e de o ViewModel a usar. A resposta
     * que não bate com o pedido troca a situação da linha depois da escolha na hora, e é isso que a conferência final pega.
     */
    private suspend fun ThreadsViewModel.responseApplied(id: String = "thread-conversa"): ThreadsUiState.Content {
        withContext(Dispatchers.Default) {
            withTimeout(5_000) {
                while (putsTo(id).isEmpty()) delay(5)
            }
            delay(300)
        }
        return state.value as ThreadsUiState.Content
    }

    private fun ThreadsUiState.Content.group(group: ThreadGroup) = groupThreads(threads)[group].orEmpty().map { it.id }

    private fun putsTo(id: String) = backend.requestsTo("PUT", "/api/threads/$id/situation")

    @Test
    fun `choosing another situation moves the row to its group and writes it on the thread`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            assertEquals(
                listOf("thread-conversa", "run-deploy", "thread-recente"),
                viewModel.content().group(ThreadGroup.AwaitingReview),
            )

            viewModel.choose("thread-conversa", ThreadSituation.Reserved)
            val moved =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "thread-conversa" in it.group(ThreadGroup.Reserved)
                } as ThreadsUiState.Content

            assertEquals(listOf("run-deploy", "thread-recente"), moved.group(ThreadGroup.AwaitingReview))
            assertEquals(listOf("thread-conversa", "thread-guardada"), moved.group(ThreadGroup.Reserved))
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("reserved")))), sentBodies())
            assertEquals(listOf("thread-conversa", "thread-guardada"), viewModel.responseApplied().group(ThreadGroup.Reserved))
        }

    @Test
    fun `letting go on the right stop finishes the thread, and in Finalizadas takes it back to Aguardando revisao`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-finished"))
            backend.route("PUT", "/api/threads/thread-pronta/situation", fixture("thread-detail-pronta-review"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-conversa", ThreadSituation.Finished)
            viewModel.swipeChange("thread-conversa", ThreadSituation.Finished)
            val finished =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "thread-conversa" in it.group(ThreadGroup.Finished)
                } as ThreadsUiState.Content
            assertEquals(setOf("thread-conversa", "thread-pronta"), finished.group(ThreadGroup.Finished).toSet())
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("finished")))), sentBodies())
            // Com a resposta do servidor aplicada a linha continua em Finalizadas.
            assertEquals(setOf("thread-conversa", "thread-pronta"), viewModel.responseApplied().group(ThreadGroup.Finished).toSet())

            viewModel.swipeCommit("thread-pronta", ThreadSituation.AwaitingReview)
            viewModel.swipeChange("thread-pronta", ThreadSituation.AwaitingReview)
            val back =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "thread-pronta" in it.group(ThreadGroup.AwaitingReview)
                } as ThreadsUiState.Content
            assertEquals(false, "thread-pronta" in back.group(ThreadGroup.Finished))
            assertEquals(
                listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("awaiting_review")))),
                sentBodies("thread-pronta"),
            )
            val applied = viewModel.responseApplied("thread-pronta")
            assertEquals(true, "thread-pronta" in applied.group(ThreadGroup.AwaitingReview))
            assertEquals(false, "thread-pronta" in applied.group(ThreadGroup.Finished))
        }

    @Test
    fun `letting go on the left stop reserves the thread, and in Reservadas takes it back to Aguardando revisao`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            backend.route("PUT", "/api/threads/thread-guardada/situation", fixture("thread-detail-guardada-review"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-conversa", ThreadSituation.Reserved)
            viewModel.swipeChange("thread-conversa", ThreadSituation.Reserved)
            viewModel.state.first { it is ThreadsUiState.Content && "thread-conversa" in it.group(ThreadGroup.Reserved) }
            assertEquals(listOf<Any>(JsonObject(mapOf("situation" to JsonPrimitive("reserved")))), sentBodies())

            viewModel.swipeCommit("thread-guardada", ThreadSituation.AwaitingReview)
            viewModel.swipeChange("thread-guardada", ThreadSituation.AwaitingReview)
            val back =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "thread-guardada" in it.group(ThreadGroup.AwaitingReview)
                } as ThreadsUiState.Content
            assertEquals(false, "thread-guardada" in back.group(ThreadGroup.Reserved))
            val applied = viewModel.responseApplied("thread-guardada")
            assertEquals(true, "thread-guardada" in applied.group(ThreadGroup.AwaitingReview))
            assertEquals(true, "thread-conversa" in applied.group(ThreadGroup.Reserved))
        }

    @Test
    fun `the thread stays in its old tab until the row has left, the counts follow when it shows the new state`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-conversa", ThreadSituation.Reserved)
            val saving = viewModel.state.first { it is ThreadsUiState.Content && it.leaving.isNotEmpty() } as ThreadsUiState.Content
            assertEquals(
                listOf(
                    "thread-conversa",
                    "run-deploy",
                    "thread-recente",
                ),
                saving.placedGroups[ThreadGroup.AwaitingReview].orEmpty().map {
                    it.id
                },
            )

            viewModel.swipeChange("thread-conversa", ThreadSituation.Reserved)
            val changed = viewModel.state.value as ThreadsUiState.Content
            assertEquals(ThreadGroup.Reserved, changed.landing?.key)
            assertEquals(SwipeTone.Warning, changed.landing?.tone)
            assertEquals(false, "thread-conversa" in changed.groups[ThreadGroup.AwaitingReview].orEmpty().map { it.id })
            assertEquals(true, "thread-conversa" in changed.groups[ThreadGroup.Reserved].orEmpty().map { it.id })
            assertEquals(ThreadSituation.Reserved, changed.latest.getValue("thread-conversa").situation)
            // A linha ainda aparece onde estava, enquanto fecha.
            assertEquals(
                "thread-conversa",
                changed.placedGroups[ThreadGroup.AwaitingReview]
                    .orEmpty()
                    .first()
                    .id,
            )

            viewModel.swipeLeave("thread-conversa")
            val left = viewModel.state.value as ThreadsUiState.Content
            assertEquals(true, left.leaving.isEmpty())
            assertEquals(null, left.landing)
            assertEquals(true, "thread-conversa" in left.placedGroups[ThreadGroup.Reserved].orEmpty().map { it.id })
        }

    @Test
    fun `a routine and a task scheduled for once do not move by the gesto, and nothing is written`() =
        runTest {
            backend.route("GET", path, fixture("threads-schedule-list"))
            val viewModel = newViewModel()
            val before = viewModel.content().threads

            listOf("routine-diaria", "routine-cron", "agendada-voos").forEach { id ->
                viewModel.swipeCommit(id, ThreadSituation.Finished)
                viewModel.swipeCommit(id, ThreadSituation.Reserved)
                viewModel.choose(id, ThreadSituation.Finished)
            }

            assertEquals(before, (viewModel.state.value as ThreadsUiState.Content).threads)
            assertEquals(emptyList<String>(), backend.requests.filter { it.method == "PUT" }.map { it.path })
        }

    @Test
    fun `a cancelled routine is an ordinary thread again and swipes`() =
        runTest {
            backend.route("GET", path, fixture("threads-schedule-list"))
            backend.route("PUT", "/api/threads/routine-cancelada/situation", fixture("thread-detail-cancelada-review"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("routine-cancelada", ThreadSituation.AwaitingReview)
            viewModel.swipeChange("routine-cancelada", ThreadSituation.AwaitingReview)
            val back =
                viewModel.state.first {
                    it is ThreadsUiState.Content && "routine-cancelada" in it.group(ThreadGroup.AwaitingReview)
                } as ThreadsUiState.Content

            assertEquals(false, "routine-cancelada" in back.group(ThreadGroup.Finished))
            assertEquals(true, "routine-cancelada" in viewModel.responseApplied("routine-cancelada").group(ThreadGroup.AwaitingReview))
        }

    @Test
    fun `choosing the situation the row already has writes nothing`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.choose("thread-conversa", ThreadSituation.AwaitingReview)
            viewModel.choose("routine-1", ThreadSituation.Reserved)
            viewModel.choose("run-deploy", ThreadSituation.AwaitingReview)

            assertEquals(0, putsTo("thread-conversa").size)
            assertEquals(0, putsTo("routine-1").size)
            assertEquals(0, putsTo("run-deploy").size)
        }

    @Test
    fun `a situation the server refuses goes back to what it was, with a warning`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-conversa", ThreadSituation.Finished)
            val failed = viewModel.state.first { it is ThreadsUiState.Content && it.notice != null } as ThreadsUiState.Content

            assertEquals(SITUATION_FAILED_TEXT, failed.notice)
            assertEquals(listOf("thread-conversa", "run-deploy", "thread-recente"), failed.group(ThreadGroup.AwaitingReview))
            assertEquals(listOf("thread-pronta"), failed.group(ThreadGroup.Finished))
        }

    @Test
    fun `a server that answers 409 to a thread it thought free puts it back, with the warning`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, status(409))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-conversa", ThreadSituation.Reserved)
            val failed = viewModel.state.first { it is ThreadsUiState.Content && it.notice != null } as ThreadsUiState.Content

            assertEquals(SITUATION_FAILED_TEXT, failed.notice)
            assertEquals(listOf("thread-guardada"), failed.group(ThreadGroup.Reserved))
        }

    @Test
    fun `a failed save remakes only the row that failed, and the other thread keeps its transition`() =
        runTest {
            val gate = RequestGate().also { it.close() }
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, status(500))
            backend.route("PUT", "/api/threads/thread-pronta/situation") {
                gate.pass()
                fixture("thread-detail-pronta-review")
            }
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-pronta", ThreadSituation.AwaitingReview)
            viewModel.swipeCommit("thread-conversa", ThreadSituation.Reserved)
            val failed = viewModel.state.first { it is ThreadsUiState.Content && it.notice != null } as ThreadsUiState.Content

            assertEquals(mapOf("thread-conversa" to 1), failed.retries)
            assertEquals(setOf("thread-pronta"), failed.leaving.keys)

            // A outra thread segue a animação: passa a mostrar a situação nova e sai, mesmo com a gravação dela ainda em curso.
            viewModel.swipeChange("thread-pronta", ThreadSituation.AwaitingReview)
            val changed = viewModel.state.value as ThreadsUiState.Content
            assertEquals(ThreadGroup.AwaitingReview, changed.landing?.key)
            assertEquals(ThreadSituation.AwaitingReview, changed.latest.getValue("thread-pronta").situation)
            viewModel.swipeLeave("thread-pronta")
            gate.open()
            val after = viewModel.state.value as ThreadsUiState.Content
            assertEquals(true, after.leaving.isEmpty())
            assertEquals(mapOf("thread-conversa" to 1), after.retries)
        }

    @Test
    fun `a row that leaves the screen mid-gesture settles with its change and leave and the thread stays in the new tab`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            viewModel.content()

            // A troca de aba derruba o painel antes do fim da animação: o que falta chega de uma vez, na saída da composição.
            viewModel.swipeCommit("thread-conversa", ThreadSituation.Reserved)
            viewModel.swipeChange("thread-conversa", ThreadSituation.Reserved)
            viewModel.swipeLeave("thread-conversa")

            val settled = viewModel.responseApplied()
            assertEquals(true, settled.leaving.isEmpty())
            assertNull(settled.landing)
            assertEquals(true, "thread-conversa" in settled.placedGroups[ThreadGroup.Reserved].orEmpty().map { it.id })
            assertEquals(false, "thread-conversa" in settled.placedGroups[ThreadGroup.AwaitingReview].orEmpty().map { it.id })
        }

    @Test
    fun `a row that leaves the screen after its save failed changes nothing when it settles`() =
        runTest {
            backend.route("GET", path, fixture("threads-list"))
            backend.route("PUT", put, status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.swipeCommit("thread-conversa", ThreadSituation.Reserved)
            val failed = viewModel.state.first { it is ThreadsUiState.Content && it.notice != null }

            viewModel.swipeChange("thread-conversa", ThreadSituation.Reserved)
            viewModel.swipeLeave("thread-conversa")
            assertEquals(failed, viewModel.state.value)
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

    private val everyThread = listOf("f-treino", "f-deploy", "f-noite", "f-fornecedores", "f-timeline", "f-sem-titulo")

    private fun ThreadsUiState.Content.shownIds() = shown.map { it.id }

    private suspend fun ThreadsViewModel.after(condition: (ThreadsUiState.Content) -> Boolean) =
        state.first { it is ThreadsUiState.Content && condition(it) } as ThreadsUiState.Content

    @Test
    fun `the drawer offers one chip of project for each project in the threads, most used first`() =
        runTest {
            backend.route("GET", path, fixture("threads-filter-list"))
            val content = newViewModel().content()

            assertEquals(everyThread, content.shownIds())
            assertEquals(false, content.filtering)
            val projectRow = content.facetRows.single()
            assertEquals("project", projectRow.id)
            assertEquals("Projeto", projectRow.label)
            // Duas de cada: o desempate é o nome.
            assertEquals(listOf("Açaí", "diario", "timeline_project"), projectRow.options.map { it.label })
        }

    @Test
    fun `chips of project add up and the search by title narrows every group`() =
        runTest {
            backend.route("GET", path, fixture("threads-filter-list"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.toggleFacet("project", "project-personal")
            val personal = viewModel.after { it.filtering }
            assertEquals(listOf("f-treino", "f-noite"), personal.shownIds())

            viewModel.toggleFacet("project", "project-acai")
            assertEquals(listOf("f-treino", "f-deploy", "f-noite", "f-fornecedores"), viewModel.after { it.shown.size == 4 }.shownIds())

            viewModel.toggleFacet("project", "project-personal")
            viewModel.search("FORNEC")
            val searched = viewModel.after { it.filter.query == "FORNEC" }
            assertEquals(listOf("f-fornecedores"), searched.shownIds())
        }

    @Test
    fun `a search that matches nothing leaves the list empty, and clearing brings the whole list back`() =
        runTest {
            backend.route("GET", path, fixture("threads-filter-list"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.toggleFacet("project", "project-personal")
            viewModel.search("nada disso existe")
            val none = viewModel.after { it.filter.query.isNotEmpty() }
            assertEquals(emptyList<String>(), none.shownIds())
            assertEquals(true, none.filtering)

            viewModel.clearFilters()
            val all = viewModel.after { !it.filtering }
            assertEquals(everyThread, all.shownIds())
            assertEquals("", all.filter.query)
            assertEquals(emptyMap<String, List<String>>(), all.filter.selection)
        }

    @Test
    fun `a blank search is not a filter, and a thread changing group under a filter still follows it`() =
        runTest {
            backend.route("GET", path, fixture("threads-filter-list"))
            backend.route("PUT", put, fixture("thread-detail-reserved"))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.search("   ")
            assertEquals(false, viewModel.after { it.filter.query == "   " }.filtering)

            viewModel.toggleFacet("project", "project-personal")
            viewModel.choose("f-treino", ThreadSituation.Reserved)
            val moved = viewModel.after { content -> content.groupOfShown("f-treino") == ThreadGroup.Reserved }
            assertEquals(listOf("f-treino", "f-noite"), moved.shownIds())
        }

    private fun ThreadsUiState.Content.groupOfShown(id: String): ThreadGroup? =
        ThreadGroup.entries.firstOrNull { group -> groupThreads(shown)[group].orEmpty().any { it.id == id } }

    private val activationPath = "/api/requests/scheduled/routine-diaria/activation"

    private fun ThreadsUiState.Content.waiting() = threads.filter { it.awaitingActivation }.map { it.id }

    @Test
    fun `a routine waiting for the activation is activated from its row, and the list is read again`() =
        runTest {
            backend.route("GET", path, fixture("threads-schedule-awaiting"), fixture("threads-schedule-activated"))
            backend.route("POST", activationPath, status(204))
            val viewModel = newViewModel()
            assertEquals(listOf("routine-diaria", "agendada-voos"), viewModel.content().waiting())

            viewModel.activate("routine-diaria")
            viewModel.activate("routine-diaria")
            val active =
                viewModel.after { content ->
                    content.threads
                        .first { it.id == "routine-diaria" }
                        .schedule
                        ?.nextRunAt != null
                }

            assertEquals(listOf("agendada-voos"), active.waiting())
            assertTrue(active.activations.isEmpty())
            assertEquals(1, backend.requestsTo("POST", activationPath).size)
        }

    @Test
    fun `a refused activation warns on its row only, and the thread keeps waiting`() =
        runTest {
            backend.route("GET", path, fixture("threads-schedule-awaiting"))
            backend.route("POST", activationPath, status(500))
            val viewModel = newViewModel()
            viewModel.content()

            viewModel.activate("routine-diaria")
            val refused = viewModel.after { it.activations["routine-diaria"]?.failure != null }

            assertEquals(
                "Não foi possível ativar a tarefa agendada. Tente novamente.",
                refused.activations.getValue("routine-diaria").failure,
            )
            assertEquals(setOf("routine-diaria"), refused.activations.keys)
            assertEquals(listOf("routine-diaria", "agendada-voos"), refused.waiting())
        }
}
