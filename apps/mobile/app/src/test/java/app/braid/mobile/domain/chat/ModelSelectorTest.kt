package app.braid.mobile.domain.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.support.InMemoryModelSelectionStore
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.chooseEffort
import app.braid.mobile.support.chooseModel
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A escolha de modelo do app (o que o chat e a barra de edição dos detalhes dividem) pela rede: o repositório real, com
 * Retrofit e OkHttp reais, contra o servidor de teste. Só o armazenamento dos favoritos é trocado. Os casos do
 * `model-selection-store.test.ts` do web (#483): o padrão é o da pessoa, a conversa mantém o modelo dela, nada troca de
 * provedor em silêncio.
 */
class ModelSelectorTest {
    private val optionsPath = "/api/requests/model/options"
    private val sonnet = ModelSelection(ModelProvider.Anthropic, "claude-sonnet-5-5", ModelEffort.Medium)

    private lateinit var backend: TestBackend
    private lateinit var selector: ModelSelector
    private val store = InMemoryModelSelectionStore()

    @Before
    fun setUp() {
        backend = TestBackend()
        val graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        runBlocking { graph.sessionRepository.restore() }
        selector = ModelSelector(DefaultChatRepository(graph.apis.create(RequestsApi::class.java)), store)
    }

    @After
    fun tearDown() = backend.close()

    private fun reads(): Int = backend.requestsTo("GET", optionsPath).size

    private fun state(): ModelSelectorState = selector.state.value

    @Test
    fun `a read that fails keeps what was read before, and the mode turned off drops the picker but not the choice`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"), status(500), status(404))

            selector.load()
            assertEquals(sonnet, state().picker?.selection)
            selector.chooseEffort(ModelEffort.High)

            // O servidor falhou nesta leitura: o seletor segue com as opções de antes.
            selector.load()
            assertEquals(sonnet.copy(effort = ModelEffort.High), state().picker?.selection)

            // O modo modelo foi desligado (nenhum provedor com chave): sem seletor, e os pedidos vão sem modelo.
            selector.load()
            assertNull(state().picker)
            assertNull(state().options)
            assertEquals(ModelEffort.High, state().selection?.effort)
            assertEquals(ModelSelectorStatus.Off, state().status)
            assertEquals(3, reads())
        }

    @Test
    fun `screens that ask at the same time share one read, and the options read are reused`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))

            val pickers = listOf(async { selector.picker() }, async { selector.picker() }).awaitAll()

            assertEquals(listOf(sonnet, sonnet), pickers.map { it.selection })
            assertEquals(sonnet, selector.picker().selection)
            assertEquals(sonnet, selector.selectionForRequest())
            assertEquals(1, reads())
            // Um campo que aparece lê de novo, para a lista não envelhecer; dois ao mesmo tempo dividem a leitura.
            listOf(async { selector.load() }, async { selector.load() }).awaitAll()
            assertEquals(2, reads())
        }

    @Test
    fun `without a provider key asking for the picker says the mode is off`() =
        runBlocking {
            backend.route("GET", optionsPath, status(404))

            val failure = runCatching { selector.picker() }.exceptionOrNull()

            assertTrue(failure is ModelOffException)
            assertNull(state().picker)
            // Sem as opções não há o que trocar.
            selector.chooseEffort(ModelEffort.Max)
            assertNull(state().selection)
            assertEquals(ModelSelectorStatus.Off, state().status)

            // O modo desligado fica lembrado: o pedido vai sem escolha e não pergunta de novo ao servidor.
            assertNull(selector.selectionForRequest())
            assertTrue(runCatching { selector.picker() }.exceptionOrNull() is ModelOffException)
            assertEquals(1, reads())
            // Quem pede o modo modelo quer saber agora se ele existe.
            assertTrue(runCatching { selector.picker(askAgain = true) }.exceptionOrNull() is ModelOffException)
            assertEquals(2, reads())
        }

    @Test
    fun `a read that failed for another reason is not remembered, and the next request asks again`() =
        runBlocking {
            backend.route("GET", optionsPath, status(500), fixture("chat-model-options"))

            assertNull(selector.selectionForRequest())
            assertNull(state().picker)

            assertEquals(sonnet, selector.selectionForRequest())
            assertEquals(sonnet, state().picker?.selection)
            assertEquals(2, reads())
        }

    @Test
    fun `a choice of another provider changes provider and model together, and keeps what each provider remembered`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()

            selector.chooseModel("google/gemini-4-neon", ModelProvider.OpenRouter)
            assertEquals(ModelSelection(ModelProvider.OpenRouter, "google/gemini-4-neon", ModelEffort.Medium), state().picker?.selection)

            selector.chooseModel("claude-opus-5-5", ModelProvider.Anthropic)
            assertEquals(ModelSelection(ModelProvider.Anthropic, "claude-opus-5-5", ModelEffort.Medium), state().picker?.selection)
            assertEquals("google/gemini-4-neon", state().stored?.models?.get(ModelProvider.OpenRouter))
            selector.chooseProvider(ModelProvider.OpenRouter)
            assertEquals("google/gemini-4-neon", state().picker?.selection?.model)

            // Um provedor que o servidor não oferece não muda nada.
            val before = state().picker?.selection
            selector.chooseProvider(ModelProvider.OpenAi)
            assertEquals(before, state().picker?.selection)
        }

    @Test
    fun `what the person asked for in the picker stays until the choice goes back to the default`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            val asked = sonnet.copy(effort = ModelEffort.XHigh)
            val memory = PickerMemory(effort = ModelEffort.XHigh)

            selector.choose(Picked(asked, memory))

            assertEquals(SelectionOrigin.Pick, state().origin)
            assertEquals(memory, state().picker?.memory)
            assertEquals(sonnet.copy(effort = ModelEffort.High), state().picker?.effective)

            // A conversa devolve o que valeu no pedido: é o que o seletor já leva, e o pedido da pessoa fica.
            selector.showConversation(sonnet.copy(effort = ModelEffort.High))
            assertEquals(memory, state().memory)
            assertEquals(asked, state().selection)

            // Outra conversa, com outro modelo, não herda o pedido.
            selector.showConversation(sonnet.copy(model = "claude-opus-5-5"))
            assertEquals(PickerMemory(), state().memory)

            selector.choose(Picked(asked, memory))
            selector.reset()
            assertEquals(PickerMemory(), state().memory)
            assertEquals(sonnet, state().selection)
        }

    @Test
    fun `the star saves a favorite without choosing it, and the list is kept in the order saved`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            val gemini = "google/gemini-4-neon"
            val opus = "claude-opus-5-5"

            selector.toggleFavorite(gemini)
            selector.toggleFavorite(opus)

            assertEquals(listOf(gemini, opus), state().picker?.favorites)
            assertEquals(listOf(gemini, opus), store.favorites)
            assertEquals(sonnet, state().picker?.selection)

            // Ler as opções de novo não desfaz o que a pessoa acabou de marcar.
            selector.load()
            assertEquals(listOf(gemini, opus), state().picker?.favorites)

            selector.toggleFavorite(gemini)
            assertEquals(listOf(opus), store.favorites)
        }

    @Test
    fun `the favorites stored on the device come with the first read`() =
        runBlocking {
            val kept = listOf("gpt-6.2-sol", "claude-opus-5-5")
            store.favorites = kept
            backend.route("GET", optionsPath, fixture("chat-model-options"))

            // A lista guarda também o que o servidor já não oferece (o da OpenAI); quem a mostra é que filtra.
            assertEquals(kept, selector.picker().favorites)
        }

    private val groq = ModelSelection(ModelProvider("groq"), "llama-5-70b", ModelEffort.Low)
    private val gemini = ModelSelection(ModelProvider.OpenRouter, "google/gemini-4-neon", ModelEffort.High)

    @Test
    fun `the first choice is the server default, and nothing of the choice stays on the device`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            assertEquals(ModelSelectorStatus.Ready, state().status)
            assertEquals(sonnet, state().selection)

            selector.chooseModel("claude-opus-5-5")
            selector.chooseEffort(ModelEffort.Max)

            // Outra abertura do app (outro seletor, o mesmo aparelho) abre no padrão: a troca não foi guardada.
            val graph = TestGraph(backend)
            graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
            graph.sessionRepository.restore()
            val reopened = ModelSelector(DefaultChatRepository(graph.apis.create(RequestsApi::class.java)), store)
            assertEquals(sonnet, reopened.picker().selection)
        }

    @Test
    fun `back to the default after any change, which is a new conversation`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            selector.chooseModel("google/gemini-4-neon", ModelProvider.OpenRouter)
            selector.chooseEffort(ModelEffort.Low)
            assertEquals(ModelSelection(ModelProvider.OpenRouter, "google/gemini-4-neon", ModelEffort.Low), state().selection)

            selector.reset()

            assertEquals(sonnet, state().selection)
            assertEquals(SelectionOrigin.Default, state().origin)
        }

    @Test
    fun `an open conversation pins its model on the picker even outside the options, and nothing switches provider on its own`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()

            // O modelo da conversa saiu do ambiente (a chave do OpenAI foi apagada): fica no seletor, como está.
            val gone = ModelSelection(ModelProvider.OpenAi, "gpt-6.2-sol", ModelEffort.High)
            selector.showConversation(gone)
            assertEquals(gone, state().picker?.selection)

            // Reler as opções não a troca por outro provedor.
            selector.load()
            assertEquals(gone, state().picker?.selection)
            assertEquals(SelectionOrigin.Conversation, state().origin)

            // Uma conversa sem escolha (um pedido antigo) volta ao padrão.
            selector.showConversation(null)
            assertEquals(sonnet, state().picker?.selection)
        }

    @Test
    fun `the conversation keeps what was in effect, and the level the person asked for stays`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            // O Sonnet das opções não tem o "Alto extra": o pedido leva o "Alto".
            selector.chooseEffort(ModelEffort.XHigh)
            val sent = sonnet.copy(effort = ModelEffort.High)
            assertEquals(sent, selector.selectionForRequest())

            selector.showConversation(sent)

            assertEquals(ModelEffort.XHigh, state().selection?.effort)
            assertEquals(SelectionOrigin.Conversation, state().origin)
        }

    @Test
    fun `with no choice from the person, reading the options again follows the new server default`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"), fixture("chat-model-options-extra-provider"))
            selector.load()
            assertEquals(sonnet, state().selection)

            selector.load()

            assertEquals(groq, state().selection)
        }

    @Test
    fun `a choice the person made survives reading the options again, even when the server default changes`() =
        runBlocking {
            backend.route(
                "GET",
                optionsPath,
                fixture("chat-model-options"),
                fixture("chat-model-options"),
                fixture("chat-model-options-extra-provider"),
            )
            selector.load()
            selector.chooseModel("claude-opus-5-5")

            selector.load()
            assertEquals(sonnet.copy(model = "claude-opus-5-5"), state().selection)

            // O servidor trocou o padrão (agora é o Groq), mas a escolha da pessoa continua oferecida: fica.
            selector.load()
            assertEquals(sonnet.copy(model = "claude-opus-5-5"), state().selection)
        }

    @Test
    fun `the default the person cannot use now stays the default, so no provider is chosen for them`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options-unavailable-default"))

            selector.load()

            // O servidor devolveu o primeiro provedor ligado como `default` e o da pessoa em `unavailableDefault`.
            assertEquals(gemini, state().options?.default)
            assertEquals(gemini, state().picker?.selection)
            assertEquals(ModelSelectorStatus.Ready, state().status)
            // Reler segue com o dela; nada escolhe a Anthropic por ela.
            selector.load()
            assertEquals(gemini, state().picker?.selection)
        }

    @Test
    fun `a provider the app does not name arrives as any other`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options-extra-provider"))

            val picker = selector.picker()

            assertEquals(listOf("anthropic", "openrouter", "groq"), picker.options.companies.map { it.id })
            assertEquals("Groq", providerName(picker.options, ModelProvider("groq")))
            assertEquals(groq, picker.selection)
            selector.chooseModel("llama-5-70b", ModelProvider("groq"))
            assertEquals(groq, state().selection)
        }

    @Test
    fun `no provider at all is the off state, not a choice that vanishes without a reason`() =
        runBlocking {
            backend.route("GET", optionsPath, status(404))

            selector.load()

            assertEquals(ModelSelectorStatus.Off, state().status)
            assertNull(state().picker)
        }

    @Test
    fun `a network failure on the first read is the error state, and a failure after a good read keeps it ready`() =
        runBlocking {
            backend.route("GET", optionsPath, status(500), fixture("chat-model-options"), status(500))

            selector.load()
            assertEquals(ModelSelectorStatus.Error, state().status)

            selector.load()
            assertEquals(ModelSelectorStatus.Ready, state().status)
            selector.load()
            assertEquals(ModelSelectorStatus.Ready, state().status)
            assertEquals(sonnet, state().picker?.selection)
        }

    @Test
    fun `another account does not inherit the options or the choice`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            selector.chooseModel("claude-opus-5-5")

            selector.forget()

            assertNull(state().picker)
            assertEquals(ModelSelectorStatus.Idle, state().status)
            selector.load()
            assertEquals(sonnet, state().selection)
        }

    private val desk = LocalModelChoice("machine-1", "bonsai-2-9b", "Bonsai 2 9B")

    @Test
    fun `a computer model is chosen without the options of the server and survives reading them`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))

            selector.chooseLocal(desk)
            assertEquals(desk, state().local)

            selector.load()
            assertEquals(desk, state().local)
            selector.load()
            assertEquals(desk, state().local)
        }

    @Test
    fun `choosing a model of the list, a connection, showing a conversation or resetting leaves the computer model`() =
        runBlocking {
            backend.route("GET", optionsPath, fixture("chat-model-options"))
            selector.load()
            val leaves: List<() -> Unit> =
                listOf(
                    { selector.chooseModel("claude-opus-5-5") },
                    { selector.chooseProvider(ModelProvider.Anthropic) },
                    { selector.showConversation(sonnet) },
                    { selector.showConversation(null) },
                    { selector.reset() },
                )
            for ((index, leave) in leaves.withIndex()) {
                selector.chooseLocal(desk)
                leave()
                assertNull("leave $index", state().local)
            }
        }
}
