package app.braid.mobile.ui.computer

import app.braid.mobile.data.computer.ComputerApi
import app.braid.mobile.data.computer.ComputerAuthApi
import app.braid.mobile.data.computer.DefaultComputerRepository
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.domain.computer.ComputerPower
import app.braid.mobile.domain.computer.ComputerTiming
import app.braid.mobile.domain.computer.Connectivity
import app.braid.mobile.domain.computer.ControlReason
import app.braid.mobile.domain.computer.ControlState
import app.braid.mobile.domain.computer.KeyStroke
import app.braid.mobile.domain.computer.ScreenView
import app.braid.mobile.domain.computer.UnavailableReason
import app.braid.mobile.support.FakeScreenServer
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.ScreenBytes
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

private const val SCREEN_PATH = "/api/computer/screen"
private const val TICKET_PATH = "/api/computer/screen-ticket"
private const val WAKE_PATH = "/api/computer/wake"

/**
 * A tela do computador pela fronteira de rede: o ViewModel real, com Retrofit, o WebSocket do OkHttp e o cliente RFB, contra
 * um servidor que faz o papel do Auth, da API e do box. O tempo é o de verdade, com as esperas encurtadas.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ComputerViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ComputerViewModel>()
    private val online = MutableStateFlow(true)
    private val screens = CopyOnWriteArrayList<FakeScreenServer>()

    /** Só a resposta do estado da tela: a do WebSocket é a mesma rota, com `Upgrade`. */
    @Volatile private var screenState = "computer-screen-ready"

    @Volatile private var nextScreen: () -> FakeScreenServer = { FakeScreenServer(onControl = ::grant) }

    private val timing =
        ComputerTiming(
            wakingMs = 20,
            waitingMs = 20,
            runningMs = 100,
            afterErrorMs = 20,
            lostMs = listOf(100),
            startingMs = 20,
            unavailableMs = 20,
        )

    @Before
    fun setUp() {
        Dispatchers.setMain(Dispatchers.Unconfined)
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        backend.route("POST", WAKE_PATH, fixture("computer-power-running"))
        backend.route("POST", TICKET_PATH) { ticket() }
        backend.route("GET", SCREEN_PATH) { request ->
            if (request.getHeader("Upgrade") == null) fixture(screenState) else nextScreen().also(screens::add).response
        }
    }

    @After
    fun tearDown() {
        created.forEach {
            it.setVisible(false)
            it.stopAndJoin()
        }
        screens.forEach { it.drop() }
        // O servidor pode demorar a largar um WebSocket derrubado: o teste já disse o que tinha a dizer.
        runCatching { backend.close() }
        Dispatchers.resetMain()
    }

    private fun ticket(code: Int = 201): MockResponse =
        fixture(
            "computer-screen-ticket",
            code,
        ).addHeader("Set-Cookie", "braid_screen_abc123=ligacao; Path=$SCREEN_PATH; HttpOnly; SameSite=Strict")

    /** O box com o agente parado: quem pede o controle o recebe. */
    private fun grant(
        screen: FakeScreenServer,
        message: String,
    ) {
        val control = Fixtures.json("computer-control").jsonObject
        val reply = if ("control.release" in message) "released" else "controlling"
        screen.send(control.getValue(reply).toString())
    }

    private fun newViewModel(): ComputerViewModel =
        ComputerViewModel(
            DefaultComputerRepository(
                graph.apis.create(ComputerApi::class.java),
                graph.apis.create(ComputerAuthApi::class.java),
                backend.url,
            ),
            object : Connectivity {
                override val online = this@ComputerViewModelTest.online
            },
            timing,
        ).also(created::add)

    private fun open(): ComputerViewModel = newViewModel().also { it.setVisible(true) }

    private fun ComputerViewModel.until(predicate: (ComputerUiState) -> Boolean): ComputerUiState =
        runBlocking { withTimeout(10_000) { state.first(predicate) } }

    private fun await(condition: () -> Boolean) = runBlocking { withTimeout(10_000) { while (!condition()) delay(10) } }

    private fun settle() = runBlocking { delay(300) }

    private fun upgrades(): List<RecordedRequest> = backend.requestsTo("GET", SCREEN_PATH).filter { it.getHeader("Upgrade") != null }

    private fun bodies(path: String) = backend.requestsTo("POST", path).map { it.body.clone().readUtf8() }

    private fun ComputerViewModel.connected() = until { it.connected && it.revision > 0 }

    @Test
    fun `the screen opens with a session ticket and its cookie, and shows the image`() {
        val viewModel = open()
        val state = viewModel.connected()

        assertEquals(ScreenBytes.argb(0xff0000), state.framebuffer!!.pixel(1, 0))
        assertEquals("{}", bodies(WAKE_PATH).first())
        assertEquals("Bearer access", backend.requestsTo("POST", WAKE_PATH).first().getHeader("Authorization"))
        assertEquals("Bearer access", backend.requestsTo("POST", TICKET_PATH).single().getHeader("Authorization"))
        val upgrade = upgrades().single()
        assertEquals("binary, bilhete.abc123.segredo-de-teste", upgrade.getHeader("Sec-WebSocket-Protocol"))
        assertEquals("braid_screen_abc123=ligacao", upgrade.getHeader("Cookie"))
        assertNull(upgrade.getHeader("Authorization"))
        assertEquals(SCREEN_PATH, upgrade.path)
    }

    @Test
    fun `an expired session is renewed before the ticket, like the other calls`() {
        backend.route("POST", TICKET_PATH) { request ->
            if (request.getHeader("Authorization") == "Bearer access") status(401) else ticket()
        }
        backend.route("POST", "/auth/token/refresh", fixture("session-refreshed-tokens"))

        open().connected()

        assertEquals(1, backend.requestsTo("POST", "/auth/token/refresh").size)
        assertEquals(2, backend.requestsTo("POST", TICKET_PATH).size)
    }

    @Test
    fun `the screen is only asked for once the computer is on`() {
        backend.route(
            "POST",
            WAKE_PATH,
            fixture("computer-power-waking"),
            fixture("computer-power-waiting"),
            fixture("computer-power-waiting"),
            fixture("computer-power-running"),
        )
        val seen = mutableListOf<ComputerPower>()
        val viewModel = newViewModel()
        backend.route("GET", SCREEN_PATH) { request ->
            seen += viewModel.state.value.power
            if (request.getHeader("Upgrade") == null) fixture(screenState) else nextScreen().also(screens::add).response
        }
        viewModel.setVisible(true)

        viewModel.connected()

        assertTrue(seen.all { it == ComputerPower.Ready })
        assertTrue(backend.requestsTo("POST", WAKE_PATH).size >= 4)
    }

    @Test
    fun `a computer that did not start stops asking, and trying again sends retry only once`() {
        backend.route(
            "POST",
            WAKE_PATH,
            fixture("computer-power-start-failed"),
            fixture("computer-power-waking"),
            fixture("computer-power-running"),
        )
        val viewModel = open()
        viewModel.until { it.power == ComputerPower.Failed }
        settle()
        assertEquals(1, backend.requestsTo("POST", WAKE_PATH).size)
        assertTrue(upgrades().isEmpty())

        viewModel.retry()
        viewModel.connected()

        assertEquals(listOf("{}", """{"retry":true}""", "{}"), bodies(WAKE_PATH).take(3))
    }

    @Test
    fun `the screen says starting, unavailable and stops only when there is no computer at all`() {
        screenState = "computer-screen-starting"
        val viewModel = open()
        viewModel.until { it.view == ScreenView.Starting }

        screenState = "computer-screen-unreachable"
        viewModel.until { it.view == ScreenView.Unavailable(UnavailableReason.Unreachable) }
        screenState = "computer-screen-local-mode"
        viewModel.until { it.view == ScreenView.Unavailable(UnavailableReason.LocalMode) }
        screenState = "computer-screen-not-configured"
        viewModel.until { it.view == ScreenView.Unavailable(UnavailableReason.NotConfigured) }

        val asked = backend.requestsTo("GET", SCREEN_PATH).size
        settle()
        assertEquals(asked, backend.requestsTo("GET", SCREEN_PATH).size)
    }

    @Test
    fun `input only reaches the computer while in control, and release stops it at once`() {
        val viewModel = open()
        viewModel.connected()
        val screen = screens.single()

        viewModel.pointer(1, 1, 0)
        viewModel.type(listOf(KeyStroke(0x61)))
        settle()
        assertEquals(emptyList<List<Int>>(), screen.input)

        viewModel.take()
        viewModel.until { it.input }
        assertEquals(ControlState.Controlling, viewModel.state.value.control.state)
        viewModel.pointer(1, 1, 0)
        viewModel.type(listOf(KeyStroke(0xe7), KeyStroke(0x41, shift = true)))
        await { screen.input.size == 7 }

        assertEquals(listOf(5, 1, 0, 1, 0, 0), screen.input[0])
        assertEquals(listOf(4, 1, 0, 0, 0, 0, 0, 0xe7), screen.input[1])
        assertEquals(listOf(4, 0, 0, 0, 0, 0, 0, 0xe7), screen.input[2])
        // Shift aperta antes da letra e solta depois.
        assertEquals(listOf(4, 1, 0, 0, 0, 0, 0xff, 0xe1), screen.input[3])
        assertEquals(listOf(4, 0, 0, 0, 0, 0, 0xff, 0xe1), screen.input[6])

        viewModel.release()
        viewModel.pointer(1, 1, 0)
        viewModel.until { it.control.reason == ControlReason.Released }
        settle()

        assertEquals(7, screen.input.size)
        assertEquals(listOf("""{"type":"control.take"}""", """{"type":"control.release"}"""), screen.texts.toList())
    }

    @Test
    fun `a dropped connection says so, asks for a new ticket and resumes the control`() {
        val viewModel = open()
        viewModel.connected()
        viewModel.take()
        viewModel.until { it.input }

        screenState = "computer-screen-starting"
        screens.single().drop()
        viewModel.until { it.view == ScreenView.Lost || it.view == ScreenView.Starting }
        screenState = "computer-screen-ready"

        viewModel.until { it.connected && it.input }
        assertEquals(2, screens.size)
        assertEquals(2, backend.requestsTo("POST", TICKET_PATH).size)
        assertEquals("""{"type":"control.resume","token":"passe-de-teste"}""", screens[1].texts.first())
    }

    @Test
    fun `in the background the connection closes and the computer stops being used, and back it resumes`() {
        val viewModel = open()
        viewModel.connected()
        viewModel.take()
        viewModel.until { it.input }

        viewModel.setVisible(false)

        await { screens.single().closed }
        assertNull(viewModel.state.value.framebuffer)
        assertTrue(!viewModel.state.value.input)
        val wakes = backend.requestsTo("POST", WAKE_PATH).size
        settle()
        assertEquals(wakes, backend.requestsTo("POST", WAKE_PATH).size)
        assertEquals(1, screens.size)

        viewModel.setVisible(true)
        viewModel.until { it.connected && it.input }
        assertEquals("""{"type":"control.resume","token":"passe-de-teste"}""", screens[1].texts.first())
    }

    @Test
    fun `without network the page says so and comes back with it`() {
        val viewModel = open()
        viewModel.connected()

        online.value = false
        viewModel.until { it.view == ScreenView.Offline }
        await { screens.single().closed }
        settle()
        assertEquals(1, screens.size)

        online.value = true
        viewModel.connected()
        assertEquals(2, screens.size)
    }

    @Test
    fun `the default waits are the ones of the web`() {
        val web = ComputerTiming()

        assertEquals(listOf(1_000L, 2_000L, 30_000L, 5_000L), listOf(web.wakingMs, web.waitingMs, web.runningMs, web.afterErrorMs))
        assertEquals(listOf(1_000L, 2_000L, 4_000L, 8_000L, 10_000L), web.lostMs)
        assertEquals(listOf(1_000L, 10_000L), listOf(web.startingMs, web.unavailableMs))
        assertEquals(
            "abc123.segredo-de-teste",
            Fixtures
                .json("computer-screen-ticket")
                .jsonObject
                .getValue("ticket")
                .jsonPrimitive.content,
        )
    }
}
