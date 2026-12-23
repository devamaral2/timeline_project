package app.braid.mobile.domain.generativeui

import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** As telas geradas pelo agente (ADR 0073), conferidas contra o parser da OpenUI e as regras do web (fixture `generative-ui`). */
class GenerativeUiTest {
    private val fixture = Fixtures.json("generative-ui").jsonObject

    private fun cases(key: String): List<JsonObject> = fixture.getValue(key).jsonArray.map { it.jsonObject }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.texts(key: String): List<String> = getValue(key).jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.flag(key: String): Boolean = getValue(key).jsonPrimitive.boolean

    private fun value(json: JsonElement): UiValue =
        when (json) {
            is JsonNull -> UiValue.Absent
            is JsonArray -> UiValue.Items(json.map(::value))
            is JsonObject -> UiValue.Node(json.text("name"), json.getValue("args").jsonArray.map(::value))
            is JsonPrimitive ->
                when {
                    json.isString -> UiValue.Str(json.content)
                    json.booleanOrNull != null -> UiValue.Flag(json.boolean)
                    else -> UiValue.Num(json.double)
                }
        }

    private fun field(json: JsonObject) =
        UiField(
            type = UiFieldType.entries.first { it.name.lowercase() == json.text("type") },
            label = json.text("label"),
            initial = json.text("initial"),
            required = json.flag("required"),
            options = json.texts("options"),
            many = json.flag("many"),
            withTime = json.flag("withTime"),
            unit = json.text("unit"),
        )

    @Test
    fun `the vocabulary is the one of the web`() {
        assertEquals(fixture.getValue("vocabulary").jsonObject.mapValues { it.value.jsonPrimitive.int }, UiVocabulary)
    }

    @Test
    fun `every program reads as the tree the OpenUI parser gives`() {
        for (case in cases("programs")) {
            val root = case.getValue("root")
            assertEquals(case.text("program"), if (root is JsonNull) null else value(root), parseProgram(case.text("program")))
        }
    }

    @Test
    fun `the answer splits in text and screens as on the web`() {
        for (case in cases("answers")) {
            val parts =
                case.getValue("parts").jsonArray.map { it.jsonObject }.map {
                    if (it.text("kind") == "ui") AnswerPart.Screen(it.text("source")) else AnswerPart.Markdown(it.text("source"))
                }
            assertEquals(case.text("answer"), parts, splitAnswer(case.text("answer")))
            assertEquals(case.text("answer"), case.text("text"), answerText(case.text("answer")))
        }
    }

    @Test
    fun `the form reads, checks and writes its message as on the web`() {
        for (case in cases("fields")) {
            val field = field(case.getValue("field").jsonObject)
            assertEquals(case.toString(), case.text("label"), fieldLabel(field))
            assertEquals(case.toString(), case.flag("missing"), isMissing(field, case.texts("value")))
        }
        for (case in cases("initials")) {
            assertEquals(case.toString(), case.texts("value"), initialValue(field(case.getValue("field").jsonObject)))
        }
        for (case in cases("messages")) {
            val answers =
                case.getValue("answers").jsonArray.map { it.jsonObject }.map {
                    field(it.getValue("field").jsonObject) to
                        it.texts("value")
                }
            assertEquals(case.text("message"), formMessage(case.text("intent"), answers))
        }
    }

    @Test
    fun `numbers are written as on the web`() {
        for (case in cases("numbers")) {
            val number = case.getValue("value").jsonPrimitive.double
            assertEquals(case.text("plain"), formatNumber(number))
            assertEquals(case.text("withUnit"), formatNumber(number, "kg"))
        }
    }

    @Test
    fun `a screen becomes blocks, and what cannot be drawn is left out`() {
        val blocks =
            readScreen(
                """
                root = Panel([numeros, vazio, link, caminho, dados])
                numeros = Stats([Stat("Peso", "72,5", "kg", "good")])
                vazio = Breakdown([Slice("Nada", 0)])
                link = Link("Clique", "javascript:alert(1)")
                caminho = Options([Option("Manhã", "Antes do trabalho")])
                dados = Form("Crie", [TextField("Nome", null, true), Text("não é campo")])
                """.trimIndent(),
            )
        assertNotNull(blocks)
        assertEquals(
            listOf(
                UiBlock.Stats(listOf(UiStat("Peso", "72,5", "kg", UiTone.Good))),
                UiBlock.Link("Clique", null),
                UiBlock.Options(listOf(UiOption("Manhã", "Antes do trabalho", emptyList(), send = "Manhã"))),
                UiBlock.Form("Crie", listOf(UiField(UiFieldType.Text, "Nome", required = true)), "Enviar"),
            ),
            blocks,
        )
    }

    @Test
    fun `a program that goes in circles or never opens a panel does not hang nor draw`() {
        assertNull(readScreen("""root = Text("sem painel")"""))
        assertNull(readScreen("root = root"))
        assertTrue(readScreen("root = Panel([a])\na = Section(\"x\", [a])").orEmpty().size <= 1)
    }
}
