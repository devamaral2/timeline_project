package app.braid.mobile.ui.connections

import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.connections.ComposioKeyTexts
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import app.braid.mobile.ui.providers.view
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val VAULT = "/api/ai/vault"
private const val COMPOSIO = "/api/ai/vault/composio"
private const val KEY = "ak_0123456789abcdefco05"

/** O campo da chave do Composio na tela Conexões, pela rede. */
@OptIn(ExperimentalCoroutinesApi::class)
class ComposioKeyViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ComposioKeyViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", VAULT, fixture("vault-empty"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel() =
        ComposioKeyViewModel(DefaultVaultRepository(graph.apis.create(VaultApi::class.java)))
            .also(created::add)
            .also { it.setVisible(true) }

    private fun ComposioKeyUiState.reading() = form.view(checkNotNull(provider), canSave, sent = true)

    @Test
    fun `the texts are the ones of the web`() {
        val texts = Fixtures.json("connections-key-texts").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(texts["missing"], ComposioKeyTexts.MISSING)
        assertEquals(texts["getKey"], ComposioKeyTexts.GET_KEY)
        assertEquals(texts["loadFailed"], ComposioKeyTexts.LOAD_FAILED)
        assertEquals(texts["retry"], ComposioKeyTexts.RETRY)
        assertEquals(texts["title"], ComposioKeyTexts.TITLE)
        assertEquals(texts["swap"], ComposioKeyTexts.SWAP)
        assertEquals(texts["closeSwap"], ComposioKeyTexts.CLOSE_SWAP)
        assertEquals(texts["url"], ComposioKeyTexts.URL)
    }

    @Test
    fun `the key is saved here, checked by itself, and accepted without another touch`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.state.first { it.provider != null }
            backend.route("PUT", COMPOSIO, fixture("vault-saved-composio", code = 202))
            backend.route("GET", VAULT, fixture("vault-composio-valid"))

            viewModel.type(KEY)
            viewModel.save()

            val accepted = viewModel.state.first { it.accepted }
            assertEquals("", accepted.form.draft.value)
            val body =
                Json
                    .parseToJsonElement(
                        backend
                            .requestsTo("PUT", COMPOSIO)
                            .single()
                            .body
                            .clone()
                            .readUtf8(),
                    ).jsonObject
            assertEquals(KEY, body.getValue("value").jsonPrimitive.content)
            assertFalse(accepted.toString().contains(KEY))
        }

    @Test
    fun `a refused key says so and waits for another one`() =
        runTest {
            backend.route("GET", VAULT, fixture("vault-mixed"))
            val state = newViewModel().state.first { it.provider != null }

            assertFalse(state.accepted)
            assertEquals(ProvidersTexts.REFUSED_NEXT, state.reading().message)
            assertTrue(state.canSave)
        }

    @Test
    fun `the key that worked and was refused later says why another one is needed`() =
        runTest {
            backend.route("GET", VAULT, fixture("vault-composio-refused"))
            val state = newViewModel().state.first { it.provider != null }

            assertFalse(state.accepted)
            assertEquals(ProvidersTexts.REJECTED, state.refusal)
        }

    @Test
    fun `a swapped key keeps the old one until the new one is accepted, and then the change is told once`() =
        runTest {
            backend.route("GET", VAULT, fixture("vault-composio-valid"))
            val viewModel = newViewModel()
            viewModel.state.first { it.provider != null }
            assertEquals(0, viewModel.state.value.changes)
            backend.route("PUT", COMPOSIO, fixture("vault-composio-swap-saved", code = 202))
            backend.route("GET", VAULT, fixture("vault-composio-swapping"), fixture("vault-composio-swapped"))

            viewModel.toggleSwap()
            viewModel.type(KEY)
            viewModel.save()
            val waiting = viewModel.state.first { it.sent }
            assertTrue(waiting.accepted && waiting.swapping)

            val swapped = viewModel.state.first { it.changes > 0 }
            assertEquals(1, swapped.changes)
            assertEquals("co06", swapped.provider?.current?.lastFour)
            assertFalse(swapped.swapping)
        }

    @Test
    fun `the key is removed after the confirmation, and the field asks for another one`() =
        runTest {
            backend.route("GET", VAULT, fixture("vault-composio-valid"))
            backend.route("DELETE", COMPOSIO, status(503), status(204))
            val viewModel = newViewModel()
            viewModel.state.first { it.provider != null }

            viewModel.askRemove()
            viewModel.remove()
            assertTrue(viewModel.state.first { it.removal?.failed == true }.accepted)

            viewModel.remove()
            val removed = viewModel.state.first { it.removals == 1 }
            assertFalse(removed.accepted)
            assertEquals(null, removed.removal)
        }

    @Test
    fun `a key that was not saved stays in the field with the reason`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.state.first { it.provider != null }
            backend.route("PUT", COMPOSIO, fixture("vault-refusal-invalid", 400))

            viewModel.type(KEY)
            viewModel.save()

            val refused = viewModel.state.first { it.form.problem != null }
            assertEquals(ProvidersTexts.INVALID_KEY, refused.form.problem)
            assertEquals(KEY, refused.form.draft.value)
        }
}
