package app.braid.mobile.ui.chat

import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.data.tasks.DefaultScheduledTaskRepository
import app.braid.mobile.data.tasks.ScheduledTasksApi
import app.braid.mobile.data.transcription.DefaultTranscriptionRepository
import app.braid.mobile.data.transcription.TranscriptionApi
import app.braid.mobile.domain.chat.ChatFailureCode
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.ReplyTexts
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.TurnAgent
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.support.NoExternalWrites
import app.braid.mobile.support.Fixtures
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
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * O Roteador na conversa (spec #509): quem respondeu, "Escolhendo o agente..." e a pergunta com opções, pelo ViewModel real
 * contra o servidor de teste. Par do `agent-chat-router.test.tsx` do web.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatRouterTest {
    private val conversation = "R00000000000000000000000A1"
    private val requestsPath = "/api/requests"
    private val conversationPath = "$requestsPath/$conversation"
    private val now = Instant.parse("2026-09-14T14:00:00.000Z")
    private val researcher = TurnAgent("ag-researcher", "Pesquisador", "search")

    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ChatViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private suspend fun newViewModel(): ChatViewModel {
        graph.sessionRepository.restore()
        val repository = DefaultChatRepository(graph.apis.create(RequestsApi::class.java))
        return ChatViewModel(
            repository,
            graph.sessionRepository,
            AppClock { now },
            ChatPolling(),
            ModelSelector(repository, InMemoryModelSelectionStore()),
            DefaultTranscriptionRepository(graph.apis.create(TranscriptionApi::class.java)),
            DefaultScheduledTaskRepository(graph.apis.create(ScheduledTasksApi::class.java)),
            personAgents = graph.personAgents(),
            machines = graph.machines(),
            externalWrites = NoExternalWrites,
        ).also {
            created += it
            it.state.first { state -> state.ready }
        }
    }

    private suspend fun ChatViewModel.until(predicate: (ChatUiState) -> Boolean): ChatUiState = state.first(predicate)

    private fun bodyOf(request: RecordedRequest): JsonObject = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject

    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content

    private fun posts() = backend.requestsTo("POST", requestsPath).map(::bodyOf)

    private fun accepted() = fixture("chat-accepted", 202)

    private fun errors(state: ChatUiState) = state.messages.filterIsInstance<ChatMessage.Error>()

    private fun boxes(state: ChatUiState) = state.messages.filterIsInstance<ChatMessage.Process>()

    /** Envia o pedido e espera a pergunta do Roteador; devolve o id da caixa dela. */
    private suspend fun ChatViewModel.askedByRouter(): String {
        send("Veja a viagem para Recife")
        val asked = until { state -> state.pending == null && state.questions.values.any { it.tappable } }
        return asked.questions.keys.single()
    }

    private fun serveQuestion(
        vararg after: String,
        posts: List<MockResponse> = listOf(accepted()),
    ) {
        backend.route("POST", requestsPath, *posts.toTypedArray())
        backend.route(
            "GET",
            conversationPath,
            *(listOf("chat-request-router-question") + after).map { fixture(it) }.toTypedArray(),
        )
    }

    @Test
    fun `tapping an option marks it, sends the reference of the question and shows who answered`() =
        runTest {
            serveQuestion("chat-request-router-answered")
            val chat = newViewModel()
            val box = chat.askedByRouter()
            val asked = chat.state.value
            assertTrue(asked.asking)
            assertNull(asked.questions.getValue(box).reply)
            assertEquals(3, (asked.messages.first { it.id == box } as ChatMessage.Process).request?.options?.size)

            assertTrue(chat.answer(box, "1"))
            val tapped = chat.state.value
            assertEquals("Pesquisar voos e hotéis", tapped.questions.getValue(box).reply)
            assertFalse(tapped.questions.getValue(box).waiting)
            assertFalse(tapped.questions.getValue(box).tappable)
            assertFalse(tapped.asking)

            val answered = chat.until { it.pending == null && boxes(it).size == 2 && boxes(it).last().request?.agent != null }
            val body = posts()[1]
            assertEquals("Pesquisar voos e hotéis", body.string("text"))
            assertEquals(conversation, body.string("sessionId"))
            assertEquals("run-t1", body.getValue("answerTo").jsonObject.string("runId"))
            assertEquals("1", body.getValue("answerTo").jsonObject.string("optionId"))
            val request = boxes(answered).last().request!!
            assertEquals(researcher, request.agent)
            assertEquals(ModelEffort.High, request.answeredBy?.effort)
            assertTrue(request.options.isEmpty())
            assertEquals("Pesquisar voos e hotéis", answered.questions.getValue(box).reply)
        }

    @Test
    fun `two taps in a row send one answer`() =
        runTest {
            serveQuestion("chat-request-router-answered")
            val chat = newViewModel()
            val box = chat.askedByRouter()

            assertTrue(chat.answer(box, "1"))
            assertFalse(chat.answer(box, "1"))
            assertFalse(chat.answer(box, "3"))
            chat.until { it.pending == null && boxes(it).size == 2 }
            assertFalse(chat.answer(box, "1"))

            assertEquals(2, posts().size)
        }

    @Test
    fun `an option that looks like a command or a video link goes as the answer`() =
        runTest {
            for (option in listOf("1", "2")) {
                serveQuestion("chat-request-router-answered")
                backend.route(
                    "GET",
                    conversationPath,
                    fixture("chat-request-router-command-options"),
                    fixture("chat-request-router-answered"),
                )
                val before = posts().size
                val chat = newViewModel()

                assertTrue(chat.answer(chat.askedByRouter(), option))
                chat.until { it.pending == null && boxes(it).size == 2 }

                assertEquals(option, posts()[before + 1].getValue("answerTo").jsonObject.string("optionId"))
            }
            assertEquals(4, backend.requests.count { it.method == "POST" })
        }

    @Test
    fun `a written answer is a normal message and leaves the options as history`() =
        runTest {
            serveQuestion("chat-request-router-answered")
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.send("Quero só o hotel")
            val sent = chat.until { it.pending == null && boxes(it).size == 2 }

            assertFalse(posts()[1].containsKey("answerTo"))
            assertEquals("Quero só o hotel", sent.questions.getValue(box).reply)
            assertFalse(sent.questions.getValue(box).waiting)
        }

    @Test
    fun `a question already answered elsewhere is said, and the conversation is read again`() =
        runTest {
            serveQuestion("chat-request-router-answered-elsewhere", posts = listOf(accepted(), status(409)))
            val chat = newViewModel()

            assertTrue(chat.answer(chat.askedByRouter(), "1"))
            val told = chat.until { errors(it).isNotEmpty() }

            val error = errors(told).single()
            assertEquals(ReplyTexts.ANSWERED, error.text)
            assertEquals("", error.retryText)
            assertEquals("Pôr as datas na agenda", told.questions.getValue("t1-process").reply)
            assertNull(told.pending)
        }

    @Test
    fun `a question that is not of this conversation is said, with no retry, and can be written`() =
        runTest {
            serveQuestion(posts = listOf(accepted(), status(404)))
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.answer(box, "1")
            val told = chat.until { errors(it).isNotEmpty() }

            assertEquals(ReplyTexts.QUESTION_GONE, errors(told).single().text)
            assertEquals("", errors(told).single().retryText)
            assertTrue(told.questions.getValue(box).waiting)
        }

    @Test
    fun `a send that failed brings the options back, and retry sends the same answer`() =
        runTest {
            serveQuestion("chat-request-router-answered", posts = listOf(accepted(), status(503), accepted()))
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.answer(box, "1")
            val failed = chat.until { errors(it).isNotEmpty() }
            assertTrue(failed.questions.getValue(box).tappable)

            chat.retry(errors(failed).single().id)
            chat.until { it.pending == null && boxes(it).size == 2 }

            assertEquals("1", posts()[2].getValue("answerTo").jsonObject.string("optionId"))
            assertEquals(
                2,
                chat.state.value.messages
                    .count { it is ChatMessage.User },
            )
        }

    @Test
    fun `the limit of open runs keeps the answer for the retry`() =
        runTest {
            serveQuestion(
                "chat-request-router-answered",
                posts = listOf(accepted(), fixture("open-run-limit-refusal", 429), accepted()),
            )
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.answer(box, "1")
            val refused = chat.until { errors(it).isNotEmpty() }
            assertEquals(ChatFailureCode.OpenRunLimit, errors(refused).single().failureCode)
            assertEquals(Fixtures.json("open-run-limit-refusal").jsonObject.string("error"), errors(refused).single().text)

            chat.retry(errors(refused).single().id)
            chat.until { it.pending == null && boxes(it).size == 2 }
            assertTrue(posts()[2].containsKey("answerTo"))
        }

    @Test
    fun `another option after a failure replaces the attempt`() =
        runTest {
            serveQuestion("chat-request-router-answered", posts = listOf(accepted(), status(503), accepted()))
            val chat = newViewModel()
            val box = chat.askedByRouter()
            chat.answer(box, "1")
            chat.until { errors(it).isNotEmpty() }

            assertTrue(chat.answer(box, "3"))
            val replaced = chat.until { it.pending == null && boxes(it).size == 2 }

            assertTrue(errors(replaced).isEmpty())
            assertEquals(2, replaced.messages.count { it is ChatMessage.User })
            assertEquals("3", posts()[2].getValue("answerTo").jsonObject.string("optionId"))
        }

    @Test
    fun `an accepted answer whose run failed leaves the question open, and retry sends the same answer`() =
        runTest {
            serveQuestion("chat-request-router-failed", posts = listOf(accepted()))
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.answer(box, "1")
            val failed = chat.until { it.pending == null && errors(it).isNotEmpty() }
            assertNull(failed.questions.getValue(box).reply)
            assertTrue(failed.questions.getValue(box).tappable)
            assertTrue(failed.asking)

            chat.retry(errors(failed).single().id)
            chat.until { it.pending == null && errors(it).isNotEmpty() && posts().size == 3 }

            assertEquals("Pesquisar voos e hotéis", posts()[2].string("text"))
            assertEquals("run-t1", posts()[2].getValue("answerTo").jsonObject.string("runId"))
            assertEquals("1", posts()[2].getValue("answerTo").jsonObject.string("optionId"))
        }

    @Test
    fun `two failures in a row keep the question open and each retry sends the reference`() =
        runTest {
            serveQuestion("chat-request-router-failed", posts = listOf(accepted()))
            val chat = newViewModel()
            val box = chat.askedByRouter()
            chat.answer(box, "1")
            chat.until { it.pending == null && errors(it).isNotEmpty() }

            chat.retry(errors(chat.state.value).single().id)
            chat.until { it.pending == null && errors(it).isNotEmpty() && posts().size == 3 }
            chat.retry(errors(chat.state.value).single().id)
            val again = chat.until { it.pending == null && errors(it).isNotEmpty() && posts().size == 4 }

            assertTrue(posts()[3].containsKey("answerTo"))
            assertTrue(again.questions.getValue(box).tappable)
        }

    @Test
    fun `a written answer whose run failed leaves the question open, and retry stays a normal message`() =
        runTest {
            serveQuestion("chat-request-router-failed", posts = listOf(accepted()))
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.send("Quero só o hotel")
            val failed = chat.until { it.pending == null && errors(it).isNotEmpty() }
            assertTrue(failed.questions.getValue(box).tappable)

            chat.retry(errors(failed).single().id)
            chat.until { it.pending == null && errors(it).isNotEmpty() && posts().size == 3 }
            assertFalse(posts()[2].containsKey("answerTo"))

            assertTrue(chat.answer(box, "3"))
            chat.until { it.pending == null && posts().size == 4 }
            assertEquals("3", posts()[3].getValue("answerTo").jsonObject.string("optionId"))
        }

    @Test
    fun `a cancelled turn leaves the question open`() =
        runTest {
            serveQuestion("chat-request-router-cancelled", posts = listOf(accepted()))
            val chat = newViewModel()
            val box = chat.askedByRouter()

            chat.answer(box, "1")
            val cancelled = chat.until { it.pending == null && errors(it).isNotEmpty() }

            assertEquals(ChatFailureCode.Cancelled, errors(cancelled).single().failureCode)
            assertTrue(cancelled.questions.getValue(box).tappable)
        }

    @Test
    fun `a reopened conversation after a failure keeps the question open and the retry sends the reference`() =
        runTest {
            backend.route("POST", requestsPath, accepted())
            backend.route("GET", conversationPath, fixture("chat-request-router-failed"))
            val chat = newViewModel()

            chat.openConversation(conversation)
            val opened = chat.until { errors(it).isNotEmpty() }
            assertTrue(opened.questions.getValue("t1-process").tappable)

            chat.retry(errors(opened).single().id)
            chat.until { it.pending == null && posts().size == 1 && errors(it).isNotEmpty() }

            assertEquals("run-t1", posts()[0].getValue("answerTo").jsonObject.string("runId"))
            assertEquals("1", posts()[0].getValue("answerTo").jsonObject.string("optionId"))
        }

    @Test
    fun `a reopened conversation keeps the chosen option and the open question`() =
        runTest {
            backend.route("POST", requestsPath, accepted())
            backend.route("GET", conversationPath, fixture("chat-request-router-conversation"))
            val chat = newViewModel()

            chat.openConversation(conversation)
            val opened = chat.until { it.questions.size == 2 }

            val answered = opened.questions.getValue("t1-process")
            assertEquals("Pôr as datas na agenda", answered.reply)
            assertFalse(answered.waiting)
            assertTrue(opened.questions.getValue("t3-process").tappable)
            assertFalse(chat.answer("t1-process", "1"))

            assertTrue(chat.answer("t3-process", "1"))
            chat.until { posts().isNotEmpty() }
            assertEquals(conversation, posts().single().string("sessionId"))
            assertEquals(
                "run-t3",
                posts()
                    .single()
                    .getValue("answerTo")
                    .jsonObject
                    .string("runId"),
            )
        }

    @Test
    fun `while the router chooses the chat says so`() =
        runTest {
            backend.route("POST", requestsPath, accepted())
            backend.route("GET", conversationPath, fixture("chat-request-router-choosing"))
            val chat = newViewModel()

            chat.send("Veja a viagem para Recife")
            chat.until { it.choosing && boxes(it).single().request != null }
        }

    @Test
    fun `a tapped option does not say that the router is choosing`() =
        runTest {
            serveQuestion("chat-request-router-choosing")
            val chat = newViewModel()

            chat.answer(chat.askedByRouter(), "1")
            assertFalse(chat.state.value.choosing)
            val running = chat.until { boxes(it).size == 2 && boxes(it).last().request != null }
            assertFalse(running.choosing)
        }

    @Test
    fun `the question of an agent has no options and stays as text under its name`() =
        runTest {
            backend.route("POST", requestsPath, accepted())
            backend.route("GET", conversationPath, fixture("chat-request-agent-asks"))
            val chat = newViewModel()

            chat.send("marque um horário")
            val asked = chat.until { it.pending == null && boxes(it).singleOrNull()?.request != null }

            assertTrue(asked.questions.isEmpty())
            assertFalse(asked.asking)
            val request = boxes(asked).single().request!!
            assertEquals("Para que dia?", processText(request))
            assertEquals(researcher, request.agent)
        }
}
