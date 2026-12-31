package app.braid.mobile.ui.computer

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.agentruns.AgentRunsApi
import app.braid.mobile.data.agentruns.DefaultAgentRunRepository
import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.computer.ComputerApi
import app.braid.mobile.data.computer.ComputerAuthApi
import app.braid.mobile.data.computer.DefaultComputerRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.agentrun.RunComputerState
import app.braid.mobile.domain.agentrun.RunLog
import app.braid.mobile.domain.agentrun.readConversation
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.computer.ComputerPower
import app.braid.mobile.domain.computer.ComputerTiming
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.stopAndJoin
import app.braid.mobile.ui.agentruns.AgentRunDetailUiState
import app.braid.mobile.ui.agentruns.AgentRunDetailViewModel
import app.braid.mobile.ui.chat.ChatViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean

private const val REQUEST_PATH = "/api/requests/R00000000000000000000000C1"
private const val UPDATES_PATH = "/api/agent-runs/RUN0000000000000000000000C1/updates"

/** O que a conversa e a execução dizem do computador, e o "tentar de novo" dali. */
@OptIn(ExperimentalCoroutinesApi::class)
class ComputerConversationTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val clock = AppClock { Instant.parse("2026-12-04T13:00:00.000Z") }

    @Before
    fun setUp() {
        Dispatchers.setMain(Dispatchers.Unconfined)
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
    }

    @After
    fun tearDown() {
        backend.close()
        Dispatchers.resetMain()
    }

    private fun runs() = DefaultAgentRunRepository(graph.apis.create(AgentRunsApi::class.java))

    private fun runLog() = runs().let { repository -> RunLog { runId, from -> repository.readConversation(runId, from) } }

    private fun <T> await(block: suspend () -> T): T = runBlocking { withTimeout(10_000) { block() } }

    @Test
    fun `the chat follows the run of the turn, shows the screen shortcut while it runs and drops it at the end`() {
        val done = AtomicBoolean(false)
        backend.route("POST", "/api/requests", fixture("computer-chat-accepted", 202))
        backend.route("GET", REQUEST_PATH) { fixture(if (done.get()) "computer-chat-done" else "computer-chat-running") }
        backend.route("GET", UPDATES_PATH) { fixture(if (done.get()) "computer-run-updates-finished" else "computer-run-updates-screen") }
        await { graph.sessionRepository.restore() }
        val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
        val chat =
            ChatViewModel(
                repository,
                graph.sessionRepository,
                clock,
                ChatPolling(intervalMs = 20),
                ModelSelector(repository, InMemoryModelSelectionStore()),
                DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
                DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
                runLog = runLog(),
                personAgents = graph.personAgents(),
                machines = graph.machines(),
                projects = graph.projects(),
                externalWrites = graph.externalWrites(),
            )
        try {
            await { chat.state.first { it.ready } }

            assertTrue(chat.send("Entre no site de teste"))
            val running = await { chat.state.first { it.shownRun?.conversation?.waitingScreen == true } }.shownRun!!

            assertEquals("RUN0000000000000000000000C1", running.runId)
            assertTrue(running.conversation.screenShortcut(running.active))
            assertEquals(null, running.conversation.computerNotice(running.active))

            done.set(true)
            val ended = await { chat.state.first { it.pending == null && it.shownRun?.active == false } }.shownRun!!
            assertFalse(ended.conversation.screenShortcut(ended.active))

            chat.startNewConversation()
            assertEquals(null, chat.state.value.shownRun)
        } finally {
            chat.stopAndJoin()
        }
    }

    @Test
    fun `the run page reads from the log that the computer did not start`() {
        backend.route("GET", "/api/agent-runs/run-deploy", fixture("agent-run-deploy"))
        backend.route("GET", "/api/agent-runs/run-deploy/updates", fixture("computer-run-updates-failed"))
        val page =
            AgentRunDetailViewModel(
                SavedStateHandle(mapOf("runId" to "run-deploy")),
                runs(),
                clock,
                runLog(),
                externalWrites = graph.externalWrites(),
            )
        try {
            val content =
                await {
                    page.state.first { (it as? AgentRunDetailUiState.Content)?.conversation?.computer != null }
                } as AgentRunDetailUiState.Content

            assertEquals(RunComputerState.StartFailed, content.conversation.computerNotice(active = false)?.state)
        } finally {
            page.stopAndJoin()
        }
    }

    @Test
    fun `trying again from the conversation asks with retry once and stops when the computer is on`() {
        backend.route("POST", "/api/computer/wake", fixture("computer-power-waking"), fixture("computer-power-running"))
        val notice =
            ComputerNoticeViewModel(
                DefaultComputerRepository(
                    graph.apis.create(ComputerApi::class.java),
                    graph.apis.create(ComputerAuthApi::class.java),
                    backend.url,
                ),
                ComputerTiming(wakingMs = 20, runningMs = 20),
            )
        try {
            assertEquals(null, notice.power.value)

            notice.retry()
            await { notice.power.first { it == ComputerPower.Ready } }
            await { delay(200) }

            assertEquals(
                listOf("""{"retry":true}""", "{}"),
                backend.requestsTo("POST", "/api/computer/wake").map { it.body.clone().readUtf8() },
            )
        } finally {
            notice.stopAndJoin()
        }
    }
}
