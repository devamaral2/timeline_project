package app.braid.mobile.ui.chat

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.LocalResponderDto
import app.braid.mobile.data.requests.ModelCompanyDto
import app.braid.mobile.data.requests.RequestDto
import app.braid.mobile.data.requests.TurnAgentDto
import app.braid.mobile.data.requests.TurnOptionDto
import app.braid.mobile.data.requests.TurnResponderDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.chat.ReplyTexts
import app.braid.mobile.domain.chat.replierOf
import app.braid.mobile.domain.chat.replyFooter
import app.braid.mobile.domain.request.AnswerTo
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.TurnResponder
import app.braid.mobile.domain.request.currentTurn
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** As regras do Roteador na conversa contra o que o `chat-replies.ts` do web devolveu para as mesmas entradas. */
class ChatRepliesFixturesTest {
    private fun cases(function: String) = fixtureCases("chat-replies-functions", function)

    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content

    private fun message(element: JsonElement): ChatMessage {
        val json = element.jsonObject
        val id = json.string("id")
        return when (json.string("role")) {
            "user" ->
                ChatMessage.User(
                    id,
                    json.string("text"),
                    answerTo = json["answerTo"]?.jsonObject?.let { AnswerTo(it.string("runId"), it.string("optionId")) },
                )
            "process" ->
                ChatMessage.Process(
                    id,
                    json.getValue("request").takeUnless { it is JsonNull }?.let {
                        BraidJson.decodeFromJsonElement(RequestDto.serializer(), it).toDomain().currentTurn()
                    },
                )
            else ->
                ChatMessage.Error(
                    id,
                    json.string("text"),
                    json.string("retryText"),
                    json.string("messageId"),
                    reuseMessageId = json.getValue("reuseMessageId").jsonPrimitive.boolean,
                )
        }
    }

    private fun messages(element: JsonElement) = element.jsonArray.map(::message)

    @Test
    fun `the texts are the web ones`() {
        val texts = Fixtures.json("chat-replies-texts").jsonObject

        assertEquals(texts.string("router"), ReplyTexts.ROUTER)
        assertEquals(texts.string("conversation"), ReplyTexts.CONVERSATION)
        assertEquals(texts.string("choosing"), ReplyTexts.CHOOSING)
        assertEquals(texts.string("options"), ReplyTexts.OPTIONS)
        assertEquals(texts.string("awaiting"), ReplyTexts.AWAITING)
        assertEquals(texts.string("writeYourOwn"), ReplyTexts.WRITE_YOUR_OWN)
        assertEquals(texts.string("answered"), ReplyTexts.ANSWERED)
        assertEquals(texts.string("questionGone"), ReplyTexts.QUESTION_GONE)
        assertEquals(8, texts.size)
    }

    @Test
    fun `who heads an answer is who the web says`() {
        for (case in cases("replierOf")) {
            val turn = case.args[0].jsonObject
            val actual =
                replierOf(
                    turn["options"]
                        ?.let { BraidJson.decodeFromJsonElement(ListSerializer(TurnOptionDto.serializer()), it) }
                        ?.map { it.toDomain() }
                        .orEmpty(),
                    turn["agent"]?.let { BraidJson.decodeFromJsonElement(TurnAgentDto.serializer(), it).toDomain() },
                )
            val expected = case.result.jsonObject
            assertEquals(case.toString(), expected.string("name") to expected.string("icon"), actual.name to actual.icon)
        }
    }

    @Test
    fun `the footer of an answer is the web one`() {
        for (case in cases("replyFooter")) {
            val companies =
                BraidJson.decodeFromJsonElement(ListSerializer(ModelCompanyDto.serializer()), case.args[0]).map { it.toDomain() }
            val dto = BraidJson.decodeFromJsonElement(TurnResponderDto.serializer(), case.args[1])
            val responder =
                TurnResponder(
                    requireNotNull(ModelProvider.fromCodeOrNull(dto.provider)),
                    dto.model,
                    ModelEffort.fromCodeOrNull(dto.effort),
                )
            val local = case.args.getOrNull(2)?.let { BraidJson.decodeFromJsonElement(LocalResponderDto.serializer(), it).toDomain() }
            val expected =
                case.result
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            assertEquals(case.toString(), expected, replyFooter(companies, responder, local))
        }
    }

    @Test
    fun `what answered a question is what the web finds in the conversation`() {
        for (case in cases("replyText")) {
            val expected =
                case.result
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            assertEquals(case.toString(), expected, replyText(messages(case.args[0]), case.int(1), case.nullableString(2)))
        }
    }

    @Test
    fun `the attempts the API did not accept leave with their notice`() {
        for (case in cases("withoutUnsentAnswers")) {
            val left = withoutUnsentAnswers(messages(case.args[0]), case.string(1)).map { it.id }
            assertEquals(case.toString(), case.resultStrings, left)
        }
    }

    @Test
    fun `the router is choosing when the web says it is`() {
        for (case in cases("choosingAgent")) {
            assertEquals(case.toString(), case.resultBoolean, choosingAgent(messages(case.args[0]), case.string(1)))
        }
    }
}
