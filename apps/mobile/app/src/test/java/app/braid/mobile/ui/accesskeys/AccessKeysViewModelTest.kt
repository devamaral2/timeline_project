package app.braid.mobile.ui.accesskeys

import app.braid.mobile.data.accesskey.AccessKeyApi
import app.braid.mobile.data.accesskey.DefaultAccessKeyRepository
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.domain.accesskey.AccessKeyTexts
import app.braid.mobile.domain.accesskey.AccessKeyValidity
import app.braid.mobile.domain.accesskey.McpAddress
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.MutableClock
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.fixtureCases
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

private const val KEYS = "/auth/access-keys"
private const val LAPTOP = "/auth/access-keys/ak_laptop"
private const val NEW = "/auth/access-keys/ak_new"
private const val MCP_URL = "https://api.braidapp.site/mcp"

/** As chaves de acesso pela rede: as três rotas do Auth vêm do `MockWebServer`, com as fixtures geradas do contrato. */
@OptIn(ExperimentalCoroutinesApi::class)
class AccessKeysViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<AccessKeysViewModel>()
    private val clock = MutableClock(Instant.parse("2026-12-20T15:00:00.123456Z"))
    private val key =
        Fixtures
            .json("access-key-created")
            .jsonObject
            .getValue("key")
            .jsonPrimitive.content

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        backend.route("GET", KEYS, fixture("access-keys-list"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        Dispatchers.resetMain()
    }

    private fun newViewModel(): AccessKeysViewModel =
        AccessKeysViewModel(
            DefaultAccessKeyRepository(graph.apis.create(AccessKeyApi::class.java)),
            McpAddress(MCP_URL),
            clock,
            ZoneId.of("America/Sao_Paulo"),
        ).also(created::add)

    private suspend fun AccessKeysViewModel.settled() = state.first { it.phase != AccessKeysPhase.Loading }

    private suspend fun AccessKeysViewModel.idle() = state.first { !it.creating && it.revoking == null }

    private suspend fun AccessKeysViewModel.createNamed(name: String) {
        typeName(name)
        create()
        idle()
    }

    private suspend fun awaitReads(count: Int) =
        withContext(Dispatchers.Default) {
            withTimeout(5_000) { while (backend.requestsTo("GET", KEYS).size < count) delay(5) }
        }

    private fun postedBody() =
        Json
            .parseToJsonElement(
                backend
                    .requestsTo("POST", KEYS)
                    .single()
                    .body
                    .readUtf8(),
            ).jsonObject

    private fun routeCreate(afterwards: String = "access-keys-after-create") {
        backend.route("GET", KEYS, fixture("access-keys-list"), fixture(afterwards))
        backend.route("POST", KEYS, fixture("access-key-created", code = 201))
    }

    @Test
    fun `it lists the person's keys with the session bearer, and an empty account has no setup`() =
        runTest {
            val viewModel = newViewModel()

            val state = viewModel.settled()

            assertEquals(AccessKeysPhase.Ready, state.phase)
            assertEquals(listOf("ak_laptop", "ak_old"), state.keys.map { it.id })
            assertEquals("Bearer access", backend.requestsTo("GET", KEYS).single().getHeader("Authorization"))
            assertEquals(listOf(AccessKeysSection.Create, AccessKeysSection.Keys, AccessKeysSection.Setup), state.sections)
            assertNull(state.newKey)

            backend.route("GET", KEYS, fixture("access-keys-empty"))
            val empty = newViewModel().settled()
            assertTrue(empty.keys.isEmpty())
            assertEquals(listOf(AccessKeysSection.Create, AccessKeysSection.Keys), empty.sections)
        }

    @Test
    fun `creating sends the trimmed name, shows the key once with the web setup and lists it first`() =
        runTest {
            routeCreate()
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.createNamed("  celular \n")

            val body = postedBody()
            assertEquals(setOf("name"), body.keys)
            assertEquals("celular", body.getValue("name").jsonPrimitive.content)
            val state = viewModel.state.value
            assertEquals(key, state.newKey?.secret?.value)
            assertFalse(state.toString().contains(key))
            assertEquals("", state.name)
            assertEquals(listOf("ak_new", "ak_laptop", "ak_old"), state.keys.map { it.id })
            assertEquals(
                listOf(AccessKeysSection.NewKey, AccessKeysSection.Setup, AccessKeysSection.Create, AccessKeysSection.Keys),
                state.sections,
            )
            val web =
                fixtureCases("access-keys-setup", "setups")
                    .first()
                    .result.jsonArray
                    .map {
                        it.jsonObject
                            .getValue("text")
                            .jsonPrimitive.content
                    }
            assertEquals(web, viewModel.setups(state).map { it.text })
            // A lista é relida depois de criar.
            awaitReads(2)
        }

    @Test
    fun `a validity sends the expiry counted from now, and the choice goes back to the default`() =
        runTest {
            routeCreate()
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.chooseValidity(AccessKeyValidity.ThirtyDays)
            viewModel.createNamed("celular")

            assertEquals("2027-01-19T15:00:00.123Z", postedBody().getValue("expiresAt").jsonPrimitive.content)
            assertEquals(AccessKeyValidity.Never, viewModel.state.value.validity)
        }

    @Test
    fun `a blank name is refused on the device and a long one is cut at the limit`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.createNamed("  \u00a0 ")

            assertEquals(AccessKeyTexts.NAME_REQUIRED, viewModel.state.value.formError)
            assertTrue(backend.requestsTo("POST", KEYS).isEmpty())
            viewModel.typeName("a".repeat(100))
            assertEquals(80, viewModel.state.value.name.length)
            assertNull(viewModel.state.value.formError)
        }

    @Test
    fun `the creation limit says how long to wait, and any other failure says to try again`() =
        runTest {
            backend.route(
                "POST",
                KEYS,
                MockResponse().setResponseCode(429).setHeader("Retry-After", "900"),
                MockResponse().setResponseCode(429),
                status(500),
                MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST),
            )
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.createNamed("celular")
            assertEquals(AccessKeyTexts.creationLimit("15 minutos"), viewModel.state.value.formError)
            viewModel.create()
            viewModel.idle()
            assertEquals(AccessKeyTexts.creationLimit("um pouco"), viewModel.state.value.formError)
            repeat(2) {
                viewModel.create()
                viewModel.idle()
                assertEquals(AccessKeyTexts.CREATE_FAILURE, viewModel.state.value.formError)
            }
            assertEquals("celular", viewModel.state.value.name)
            assertNull(viewModel.state.value.newKey)
        }

    @Test
    fun `without network the first read fails with a retry, and a later one keeps the list`() =
        runTest {
            var offline = true
            backend.route("GET", KEYS) {
                if (offline) MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) else fixture("access-keys-list")
            }
            val viewModel = newViewModel()

            assertEquals(AccessKeysPhase.Failed, viewModel.settled().phase)
            assertTrue(
                viewModel.state.value.sections
                    .isEmpty(),
            )

            offline = false
            viewModel.retry()
            assertEquals(2, viewModel.settled().keys.size)

            offline = true
            viewModel.refresh()
            val state = viewModel.state.first { !it.refreshing }
            assertEquals(AccessKeysPhase.Ready, state.phase)
            assertEquals(AccessKeyTexts.LIST_FAILURE, state.listError)
            assertEquals(2, state.keys.size)
        }

    @Test
    fun `an expired session says so and forgets the key that was on screen`() =
        runTest {
            routeCreate()
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.createNamed("celular")

            backend.route("GET", KEYS, status(401))
            backend.route("POST", "/auth/token/refresh", status(401))
            viewModel.refresh()

            val state = viewModel.state.first { it.phase == AccessKeysPhase.Expired }
            assertNull(state.newKey)
            assertTrue(state.sections.isEmpty())
        }

    @Test
    fun `dismissing the key or leaving the screen erases it for good`() =
        runTest {
            routeCreate()
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.createNamed("celular")
            viewModel.copied("key", AccessKeyTexts.KEY_COPIED)
            assertEquals(AccessKeyTexts.KEY_COPIED, viewModel.state.value.announcement)
            viewModel.dismissKey()
            assertNull(viewModel.state.value.newKey)
            assertNull(viewModel.state.value.copied)

            viewModel.createNamed("celular")
            viewModel.forgetKey()
            assertNull(viewModel.state.value.newKey)
            val texts = viewModel.setups(viewModel.state.value).map { it.text }
            assertTrue(texts.all { "COLE_SUA_CHAVE_AQUI" in it && key !in it })
        }

    @Test
    fun `a key that arrives after the person left the screen is not shown`() =
        runTest {
            val gate = RequestGate()
            backend.route("POST", KEYS) {
                gate.pass()
                fixture("access-key-created", code = 201)
            }
            val viewModel = newViewModel()
            viewModel.settled()

            viewModel.typeName("celular")
            viewModel.create()
            viewModel.create()
            viewModel.forgetKey()
            gate.open()
            viewModel.idle()

            assertNull(viewModel.state.value.newKey)
            assertEquals(1, backend.requestsTo("POST", KEYS).size)
        }

    @Test
    fun `revoking asks first, removes the key at once and announces it`() =
        runTest {
            backend.route("GET", KEYS, fixture("access-keys-list"), fixture("access-keys-after-revoke"))
            backend.route("DELETE", LAPTOP, MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            val laptop = viewModel.settled().keys.first()

            viewModel.askRevoke(laptop.id)
            assertEquals(laptop.id, viewModel.state.value.confirming)
            viewModel.cancelRevoke()
            assertNull(viewModel.state.value.confirming)
            assertTrue(backend.requestsTo("DELETE", LAPTOP).isEmpty())

            viewModel.askRevoke(laptop.id)
            viewModel.revoke(laptop)
            viewModel.idle()

            assertEquals("Bearer access", backend.requestsTo("DELETE", LAPTOP).single().getHeader("Authorization"))
            val state = viewModel.state.value
            assertEquals(listOf("ak_old"), state.keys.map { it.id })
            assertNull(state.confirming)
            assertEquals(AccessKeyTexts.revoked("meu notebook"), state.announcement)
        }

    @Test
    fun `a failed revocation keeps the key, and revoking the new one erases it from the screen`() =
        runTest {
            routeCreate()
            backend.route("DELETE", NEW, status(500), MockResponse().setResponseCode(204))
            val viewModel = newViewModel()
            viewModel.settled()
            viewModel.createNamed("celular")
            val new =
                viewModel.state.value.keys
                    .first()

            viewModel.askRevoke(new.id)
            viewModel.revoke(new)
            viewModel.idle()
            assertEquals(AccessKeyTexts.REVOKE_FAILURE, viewModel.state.value.revokeError)
            assertEquals(3, viewModel.state.value.keys.size)
            assertEquals(
                key,
                viewModel.state.value.newKey
                    ?.secret
                    ?.value,
            )

            backend.route("GET", KEYS, fixture("access-keys-list"))
            viewModel.revoke(new)
            viewModel.idle()
            assertNull(viewModel.state.value.newKey)
            assertNull(viewModel.state.value.revokeError)
            assertEquals(
                listOf("ak_laptop", "ak_old"),
                viewModel.state.value.keys
                    .map { it.id },
            )
        }
}
