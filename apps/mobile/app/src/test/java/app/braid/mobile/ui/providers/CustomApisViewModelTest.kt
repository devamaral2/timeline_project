package app.braid.mobile.ui.providers

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.machines.DefaultMachinesRepository
import app.braid.mobile.data.machines.MachinesApi
import app.braid.mobile.data.providers.DefaultProvidersRepository
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.vault.DefaultVaultRepository
import app.braid.mobile.data.vault.VaultApi
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.providers.CustomApiField
import app.braid.mobile.domain.providers.CustomApiFormat
import app.braid.mobile.domain.providers.CustomApiTexts
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

private const val PROVIDERS = "/api/ai/providers"
private const val APIS = "/api/ai/custom-providers"
private const val ID = "custom-modelos-0123456789ab"
private const val KEY = "sk-0123456789abcdefz9z9"

/** As APIs personalizadas da página "Provedores" (ADR 0098) pela rede, com as respostas geradas do contrato. */
@OptIn(ExperimentalCoroutinesApi::class)
class CustomApisViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ProvidersViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        backend.route("GET", PROVIDERS, fixture("providers-custom-none"))
        backend.route("GET", "/api/ai/vault", fixture("vault-mixed"))
        backend.route("GET", "/api/requests/model/options", fixture("model-picker-options"))
        backend.route("GET", "/api/ai/machines", fixture("machines-list-empty"))
        backend.route("POST", APIS, fixture("custom-api-saved", code = 201))
        backend.route("PUT", "$APIS/$ID", fixture("custom-api-renamed"))
        backend.route("DELETE", "$APIS/$ID", status(204))
        backend.route("PUT", "/api/ai/vault/$ID", fixture("vault-saved", code = 202))
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private suspend fun page(): ProvidersViewModel =
        ProvidersViewModel(
            DefaultProvidersRepository(graph.apis.create(ProvidersApi::class.java)),
            DefaultVaultRepository(graph.apis.create(VaultApi::class.java)),
            ModelSelector(DefaultChatRepository(graph.apis.create(RequestsApi::class.java)), InMemoryModelSelectionStore()),
            DefaultMachinesRepository(graph.apis.create(MachinesApi::class.java)),
            AppClock { Instant.parse("2026-12-24T12:00:00Z") },
        ).also(created::add).also { page -> page.state.first { it.loaded } }

    private fun bodyOf(
        method: String,
        path: String,
    ): JsonObject =
        Json
            .parseToJsonElement(
                backend
                    .requestsTo(method, path)
                    .single()
                    .body
                    .readUtf8(),
            ).jsonObject

    private val ProvidersViewModel.form get() = requireNotNull(state.value.apiForm)

    /** O cadastro preenchido, pronto para "Adicionar". */
    private fun ProvidersViewModel.fill() {
        addApi()
        val draft = form.draft
        changeApi(
            draft.copy(
                name = "Modelos de Teste",
                baseUrl = " https://models.exemplo.com/v1 ",
                models = listOf(draft.models.single().copy(id = "modelo-grande")),
            ),
        )
    }

    @Test
    fun `adding an API saves the registration and then its key in the vault, under the id that came back`() =
        runTest {
            val page = page()
            backend.route("GET", PROVIDERS, fixture("providers-custom-checking"))
            page.fill()
            page.typeApiKey("  $KEY ")
            assertFalse(
                page.state.value
                    .toString()
                    .contains(KEY),
            )

            page.saveApi()
            val state = page.state.first { it.sent == ID }

            val body = bodyOf("POST", APIS)
            assertEquals("https://models.exemplo.com/v1", body.getValue("baseUrl").jsonPrimitive.content)
            assertEquals("openai-completions", body.getValue("api").jsonPrimitive.content)
            assertFalse(body.toString().contains(KEY))
            assertEquals(KEY, bodyOf("PUT", "/api/ai/vault/$ID").getValue("value").jsonPrimitive.content)
            assertNull(state.apiForm)
            assertEquals(OpenRow(ID, connected = false), state.open)
            assertEquals(ID, state.focusRow)
            assertEquals(listOf(ID), state.customApis.map { it.id })
            assertTrue(state.toConnect.none { it.custom })
        }

    @Test
    fun `without a key only the registration is saved, and the row opens with the field of the key`() =
        runTest {
            val page = page()
            backend.route("GET", PROVIDERS, fixture("providers-custom-new"))
            page.fill()

            page.saveApi()
            val state = page.state.first { it.apiForm == null && it.customApis.isNotEmpty() }

            assertEquals(ID, state.open?.id)
            assertEquals(CustomApiTexts.added("Modelos de Teste"), page.state.first { it.announcement.isNotEmpty() }.announcement)
            assertTrue(backend.requestsTo("PUT", "/api/ai/vault/$ID").isEmpty())
        }

    @Test
    fun `the API stays registered when its key is refused by the vault, and the row says why`() =
        runTest {
            backend.route("PUT", "/api/ai/vault/$ID", status(500))
            val page = page()
            page.fill()
            page.typeApiKey(KEY)

            page.saveApi()
            val state = page.state.first { it.forms[ID]?.problem != null }

            assertEquals(ProvidersTexts.SAVE_FAILED, state.forms.getValue(ID).problem)
            assertEquals(listOf(ID), state.customApis.map { it.id })
        }

    @Test
    fun `what is missing shows on its field and nothing goes to the server`() =
        runTest {
            val page = page()
            page.addApi()

            page.saveApi()
            assertEquals(CustomApiField.Name, page.form.problem?.field)

            page.changeApi(page.form.draft.copy(name = "Teste", baseUrl = "http://10.0.0.1"))
            assertNull(page.form.problem)
            page.saveApi()
            assertEquals(CustomApiTexts.URL_INVALID, page.form.problem?.text)
            assertTrue(backend.requestsTo("POST", APIS).isEmpty())

            page.cancelApi()
            assertNull(page.state.value.apiForm)
            assertEquals(CustomApiFocus.Add, page.state.value.apiFocus)
        }

    @Test
    fun `a refusal stays in the form, with what was typed`() =
        runTest {
            val refusals =
                listOf(
                    fixture("custom-api-refusal-limit", code = 409) to CustomApiTexts.LIMIT,
                    fixture("custom-api-refusal-url", code = 400) to CustomApiTexts.URL_INVALID,
                    fixture("custom-api-refusal-sensitive", code = 400) to "Isso parece uma chave de API. Tire-a e envie de novo.",
                    status(500) to CustomApiTexts.SAVE_FAILED,
                )
            val page = page()
            page.fill()
            for ((answer, message) in refusals) {
                backend.route("POST", APIS, answer)
                page.saveApi()
                page.state.first { it.apiForm?.saving == false && it.apiForm?.failure == message }
                assertEquals("Modelos de Teste", page.form.draft.name)
            }
        }

    @Test
    fun `editing sends everything but the address, and keeps the key`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-custom-connected"))
            val page = page()
            assertEquals(
                ID,
                page.state.value.linked
                    .first { it.custom }
                    .id,
            )
            page.toggle(ID)
            page.editApi(ID)
            assertEquals(
                "modelo-grande",
                page.form.draft.models
                    .first()
                    .id,
            )
            // O nome igual ao id é o que a API preencheu sozinha.
            assertEquals(
                "",
                page.form.draft.models
                    .last()
                    .name,
            )

            backend.route("GET", PROVIDERS, fixture("providers-custom-renamed"))
            page.changeApi(page.form.draft.copy(name = "API nova", format = CustomApiFormat.Anthropic, authHeader = false))
            page.saveApi()
            val state = page.state.first { it.apiForm == null }

            val body = bodyOf("PUT", "$APIS/$ID")
            assertEquals(setOf("name", "api", "authHeader", "models"), body.keys)
            assertEquals(2, body.getValue("models").jsonArray.size)
            assertEquals(CustomApiFocus.Edit(ID), state.apiFocus)
            val service = state.linked.first { it.custom }
            assertEquals("API nova", service.name)
            assertTrue(service.api?.current != null)
        }

    @Test
    fun `the key the API did not understand says what to check`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-custom-no-answer"))
            val page = page()

            val entry =
                requireNotNull(
                    page.state.value.customApis
                        .single()
                        .api,
                )
            assertEquals(CustomApiTexts.NO_ANSWER_NEXT, KeyForm(ID).view(entry, canSave = true, sent = true).message)
        }

    @Test
    fun `removing asks first, and an API that was already gone just leaves the list`() =
        runTest {
            backend.route("GET", PROVIDERS, fixture("providers-custom-new"))
            backend.route("DELETE", "$APIS/$ID", status(500), status(404))
            val page = page()
            page.toggle(ID)
            page.askRemoveApi(ID)
            page.cancelRemoveApi()
            assertEquals(CustomApiFocus.Remove(ID), page.state.value.apiFocus)
            assertTrue(backend.requestsTo("DELETE", "$APIS/$ID").isEmpty())

            page.askRemoveApi(ID)
            page.removeApi()
            page.state.first { it.apiRemoval?.failed == true }

            backend.route("GET", PROVIDERS, fixture("providers-custom-none"))
            page.removeApi()
            val state = page.state.first { it.apiRemoval == null }

            assertTrue(state.customApis.isEmpty())
            assertNull(state.open)
            assertEquals(CustomApiFocus.Add, state.apiFocus)
            assertEquals(CustomApiTexts.removed("Modelos de Teste"), state.announcement)
        }

    @Test
    fun `leaving the page drops the form and the key typed in it`() =
        runTest {
            val page = page()
            page.fill()
            page.typeApiKey(KEY)
            page.leave()
            assertNull(page.state.value.apiForm)
        }
}
