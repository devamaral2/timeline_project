package app.braid.mobile.ui.threads

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.agentruns.AgentRunsApi
import app.braid.mobile.data.agentruns.DefaultAgentRunRepository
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
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * A conversa de leitura da thread que não é chat: um bloco por execução, da mais antiga para a mais nova, cada um com a conversa
 * lida do log; a janela pagina a thread longa; a âncora é a execução pedida; a thread de chat não abre a leitura.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadConversationViewModelTest {
    private val now = Instant.parse("2026-12-12T13:03:05.000Z")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ThreadConversationViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(
        threadId: String,
        runId: String? = null,
        reply: Boolean = false,
    ) = ThreadConversationViewModel(
        SavedStateHandle(listOfNotNull("threadId" to threadId, runId?.let { "runId" to it }, "reply" to reply).toMap()),
        DefaultThreadRepository(graph.apis.create(ThreadsApi::class.java)),
        DefaultAgentRunRepository(graph.apis.create(AgentRunsApi::class.java)),
        AppClock { now },
    ).also(created::add)

    /** Espera o conteúdo com todas as conversas dos blocos mostrados já lidas (ou falhadas). */
    private suspend fun ThreadConversationViewModel.settled() =
        state.first {
            it is ThreadConversationUiState.Content &&
                it.blocks.all { block -> block.conversation !is RunConversationState.Loading }
        } as ThreadConversationUiState.Content

    private fun routeResumo() {
        backend.route("GET", "/api/threads/routine-resumo", fixture("thread-detail-routine-runs"))
        backend.route("GET", "/api/agent-runs/run-resumo-1/updates", fixture("agent-run-updates-resumo-1"))
        backend.route("GET", "/api/agent-runs/run-resumo-2/updates", fixture("agent-run-updates-resumo-2"))
    }

    private fun routeLong() {
        backend.route("GET", "/api/threads/routine-longa", fixture("thread-detail-routine-long"))
        (1..12).forEach { backend.route("GET", "/api/agent-runs/run-longa-$it/updates", fixture("agent-run-updates-resumo-1")) }
    }

    private fun answerOf(block: ConversationBlock) =
        (block.conversation as RunConversationState.Loaded)
            .conversation.messages
            .last()
            .text

    @Test
    fun `a routine with two runs reads them in order, each with its own conversation`() =
        runTest {
            routeResumo()

            val content = newViewModel("routine-resumo").settled()

            assertEquals(listOf("run-resumo-1", "run-resumo-2"), content.blocks.map { it.run.id })
            assertEquals(listOf(1, 2), content.blocks.map { it.number })
            assertEquals(listOf("Cinco e-mails: duas faturas e três avisos.", "Sem e-mails novos."), content.blocks.map(::answerOf))
            assertEquals("Rotina", content.kindLabel)
            assertNull(content.targetIndex)
        }

    @Test
    fun `the anchor points at the second run`() =
        runTest {
            routeResumo()

            val content = newViewModel("routine-resumo", runId = "run-resumo-2").settled()

            assertEquals(1, content.targetIndex)
            assertEquals(listOf(false, true), content.blocks.map { it.target })
        }

    @Test
    fun `a long thread shows the ten newest runs and reads only those, then the earlier ones on request`() =
        runTest {
            routeLong()
            val viewModel = newViewModel("routine-longa")

            val first = viewModel.settled()

            assertEquals((3..12).map { "run-longa-$it" }, first.blocks.map { it.run.id })
            assertEquals((3..12).toList(), first.blocks.map { it.number })
            assertTrue(first.hasEarlier)
            assertEquals(emptyList<Any>(), backend.requestsTo("GET", "/api/agent-runs/run-longa-1/updates"))

            viewModel.showEarlier()
            val all = viewModel.settled()

            assertEquals((1..12).map { "run-longa-$it" }, all.blocks.map { it.run.id })
            assertTrue(!all.hasEarlier)
            assertEquals(1, backend.requestsTo("GET", "/api/agent-runs/run-longa-1/updates").size)
        }

    @Test
    fun `an anchor on an old run opens the window up to it`() =
        runTest {
            routeLong()

            val content = newViewModel("routine-longa", runId = "run-longa-1").settled()

            assertEquals(12, content.blocks.size)
            assertEquals(0, content.targetIndex)
        }

    @Test
    fun `a chat thread never opens the reading, it goes to the chat and reads no run`() =
        runTest {
            backend.route("GET", "/api/threads/thread-conversa", fixture("thread-detail"))

            val state = newViewModel("thread-conversa").state.first { it !is ThreadConversationUiState.Loading }

            assertEquals(ThreadConversationUiState.OpensChat("thread-conversa"), state)
            assertTrue(backend.requests.none { it.requestUrl?.encodedPath?.endsWith("/updates") == true })
        }

    @Test
    fun `the anchor of a chat thread, and the reply, go along to the chat`() =
        runTest {
            backend.route("GET", "/api/threads/thread-conversa", fixture("thread-detail"))

            val chat = newViewModel("thread-conversa", runId = "run-2", reply = true)
            val state = chat.state.first { it !is ThreadConversationUiState.Loading }

            assertEquals(ThreadConversationUiState.OpensChat("thread-conversa", runId = "run-2", focus = true), state)
        }

    @Test
    fun `a run whose log fails shows the failure only in its block`() =
        runTest {
            routeResumo()
            backend.route("GET", "/api/agent-runs/run-resumo-1/updates", status(500))

            val content = newViewModel("routine-resumo").settled()

            assertEquals(RunConversationState.Failed, content.blocks[0].conversation)
            assertEquals("Sem e-mails novos.", answerOf(content.blocks[1]))
        }

    @Test
    fun `a thread that does not exist is missing`() =
        runTest {
            backend.route("GET", "/api/threads/nada", status(404))

            val state = newViewModel("nada").state.first { it !is ThreadConversationUiState.Loading }

            assertEquals(ThreadConversationUiState.Missing, state)
        }
}
