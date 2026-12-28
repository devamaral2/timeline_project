package app.braid.mobile.ui.connections

import app.braid.mobile.data.connections.CustomProvidersApi
import app.braid.mobile.data.connections.DefaultCustomProvidersRepository
import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.connections.CustomProviderField
import app.braid.mobile.domain.connections.CustomProviderTexts
import app.braid.mobile.domain.connections.DraftModel
import app.braid.mobile.domain.providers.ProvidersTexts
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
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val LIST = "/api/ai/custom-providers"
private const val ONE = "/api/ai/custom-providers/custom-01"
private const val KEY_ROUTE = "/api/ai/vault/custom-01"
private const val OPTIONS = "/api/requests/model/options"
private const val KEY = "sk-chave-de-teste-0123"

/** Os outros provedores de Conexões pela rede, sem nenhuma chamada ao Composio. */
@OptIn(ExperimentalCoroutinesApi::class)
class CustomProvidersViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<CustomProvidersViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", LIST, fixture("custom-providers-empty"))
        backend.route("GET", OPTIONS, fixture("chat-model-options"))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel() =
        CustomProvidersViewModel(
            DefaultCustomProvidersRepository(graph.apis.create(CustomProvidersApi::class.java)),
            DefaultVaultRepository(graph.apis.create(VaultApi::class.java)),
            graph.models(),
        ).also(created::add).also { it.setVisible(true) }

    private suspend fun CustomProvidersViewModel.listed() = state.first { it.providers != null }

    private suspend fun CustomProvidersViewModel.fill() {
        listed()
        startAdding()
        setName(null, "Modelos do Exemplo")
        setAddress(" https://modelos.exemplo.com/v1 ")
        setModel(null, DraftModel("glimmer", "Glimmer"))
        addModel(null)
        setModel(null, DraftModel("outro", "", row = 1))
        setKey(KEY)
    }

    private fun body(
        method: String,
        path: String,
    ) = Json.parseToJsonElement(
        backend
            .requestsTo(method, path)
            .single()
            .body
            .clone()
            .readUtf8(),
    )

    @Test
    fun `a provider is added with its key only in the vault, checked by itself, and the picker reads the options again`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.fill()
            assertFalse(
                viewModel.state.value
                    .toString()
                    .contains(KEY),
            )
            backend.route("POST", LIST, fixture("custom-provider-created", code = 201))
            backend.route("PUT", KEY_ROUTE, fixture("custom-provider-key-saved", code = 202))
            backend.route("GET", LIST, fixture("custom-providers-connected"))

            viewModel.submit(null)

            val accepted = viewModel.state.first { it.providers?.singleOrNull()?.connected == true }
            assertNull(accepted.adding)
            val sent = body("POST", LIST)
            assertEquals(
                Json.parseToJsonElement(
                    """{"name":"Modelos do Exemplo","models":[{"id":"glimmer","name":"Glimmer"},{"id":"outro"}],"baseUrl":"https://modelos.exemplo.com/v1"}""",
                ),
                sent,
            )
            assertEquals(Json.parseToJsonElement("""{"value":"$KEY"}"""), body("PUT", KEY_ROUTE).jsonObject)
            withContext(Dispatchers.Default) { withTimeout(5_000) { while (backend.requestsTo("GET", OPTIONS).isEmpty()) delay(5) } }
        }

    @Test
    fun `a field that does not serve is pointed out before any request`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.fill()
            viewModel.setAddress("http://192.168.0.10/v1")

            viewModel.submit(null)

            val form = checkNotNull(viewModel.state.value.adding)
            assertEquals(CustomProviderField.Address, form.problem?.field)
            assertEquals(1, form.refusals)
            assertTrue(backend.requestsTo("POST", LIST).isEmpty())
        }

    @Test
    fun `a refusal of the server lands on its field and keeps what was typed`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.fill()
            backend.route("POST", LIST, fixture("custom-provider-refusal-custom_provider_name_taken", code = 409))

            viewModel.submit(null)

            val form = checkNotNull(viewModel.state.first { it.adding?.problem != null }.adding)
            assertEquals(CustomProviderField.Name, form.problem?.field)
            assertEquals(CustomProviderTexts.NAME_TAKEN, form.problem?.text)
            assertEquals(KEY, form.key.value)
            assertFalse(form.saving)
        }

    @Test
    fun `when only the key fails the provider stays, open for another key`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.fill()
            backend.route("POST", LIST, fixture("custom-provider-created", code = 201))
            backend.route("PUT", KEY_ROUTE, fixture("vault-refusal-not-ready", code = 503))

            viewModel.submit(null)

            val state = viewModel.state.first { it.notice != null }
            assertEquals(CustomProviderTexts.keyNotSaved("Modelos do Exemplo", ProvidersTexts.NOT_READY_SAVE), state.notice?.text)
            assertEquals("custom-01", state.open)
            assertNull(state.adding)
            assertEquals(1, state.providers?.size)
        }

    @Test
    fun `the name and the models change, never the address`() =
        runTest {
            backend.route("GET", LIST, fixture("custom-providers-connected"))
            backend.route("PUT", ONE, fixture("custom-provider-updated"))
            val viewModel = newViewModel()
            val provider = checkNotNull(viewModel.listed().providers).single()
            viewModel.toggle(provider)
            viewModel.setName(provider.id, "Outro nome")
            viewModel.removeModel(provider.id, 1)

            viewModel.submit(provider.id)

            val state = viewModel.state.first { it.notice != null }
            assertEquals(CustomProviderTexts.saved("Outro nome"), state.notice?.text)
            assertNull(state.open)
            assertEquals(
                Json.parseToJsonElement("""{"name":"Outro nome","models":[{"id":"glimmer","name":"Glimmer"}]}"""),
                body("PUT", ONE),
            )
        }

    @Test
    fun `removing asks first and tells when it fails`() =
        runTest {
            backend.route("GET", LIST, fixture("custom-providers-connected"))
            backend.route("DELETE", ONE, status(503), status(204))
            val viewModel = newViewModel()
            viewModel.toggle(checkNotNull(viewModel.listed().providers).single())

            viewModel.askRemove()
            assertTrue(backend.requestsTo("DELETE", ONE).isEmpty())
            viewModel.remove()
            viewModel.state.first { it.removal?.failed == true }
            viewModel.remove()

            val state = viewModel.state.first { it.providers?.isEmpty() == true && it.removal == null }
            assertEquals(CustomProviderTexts.removed("Modelos do Exemplo"), state.notice?.text)
            assertNull(state.open)
        }

    @Test
    fun `leaving the app forgets the keys and keeps the rest of the form`() =
        runTest {
            val viewModel = newViewModel()
            viewModel.fill()

            viewModel.setVisible(false)

            val form = checkNotNull(viewModel.state.value.adding)
            assertEquals("", form.key.value)
            assertEquals("Modelos do Exemplo", form.draft.name)
        }

    @Test
    fun `without the vault nothing can be saved, and a failed read says so`() =
        runTest {
            backend.route("GET", LIST, status(500), fixture("custom-providers-not-ready"))
            val viewModel = newViewModel()
            assertNull(viewModel.state.first { it.failed }.providers)

            viewModel.load()

            assertFalse(viewModel.state.first { it.providers != null && !it.canSave }.failed)
        }
}
