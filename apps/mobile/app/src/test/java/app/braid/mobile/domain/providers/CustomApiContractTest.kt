package app.braid.mobile.domain.providers

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.CustomProviderInputDto
import app.braid.mobile.data.providers.ProviderDto
import app.braid.mobile.data.providers.toDomain
import app.braid.mobile.data.providers.toDto
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** As regras e os textos das APIs personalizadas contra o que `lib/providers/custom` do web devolveu (ADR 0098). */
class CustomApiContractTest {
    private val rules = Fixtures.json("custom-api-rules").jsonObject

    private fun cases(name: String): List<JsonObject> =
        rules
            .getValue(name)
            .jsonArray
            .map { it.jsonObject }
            .also { check(it.isNotEmpty()) { "Sem casos para $name" } }

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.flag(name: String): Boolean = getValue(name).jsonPrimitive.boolean

    private fun JsonObject.item(name: String): JsonObject? = getValue(name).takeUnless { it is JsonNull }?.jsonObject

    private fun draft(json: JsonObject) =
        CustomApiDraft(
            name = json.text("name"),
            baseUrl = json.text("baseUrl"),
            format = CustomApiFormat.entries.single { it.code == json.text("api") },
            authHeader = json.flag("authHeader"),
            models =
                json.getValue("models").jsonArray.map { it.jsonObject }.map {
                    CustomModelDraft(
                        id = it.text("id"),
                        name = it.text("name"),
                        contextWindow = it.text("contextWindow"),
                        maxTokens = it.text("maxTokens"),
                        reasoning = it.flag("reasoning"),
                        images = it.flag("images"),
                    )
                },
        )

    @Test
    fun `the formats and the limits are the ones of the contract`() {
        assertEquals(
            cases("formats").map { it.text("api") to it.text("label") },
            CustomApiFormat.entries.map { it.code to it.label },
        )
        val limits = rules.getValue("limits").jsonObject.mapValues { it.value.jsonPrimitive.int }
        val expected =
            mapOf(
                "name" to MAX_CUSTOM_API_NAME,
                "url" to MAX_CUSTOM_API_URL,
                "modelText" to MAX_CUSTOM_MODEL_TEXT,
                "models" to MAX_CUSTOM_API_MODELS,
            )
        assertEquals(limits, expected)
    }

    @Test
    fun `an empty form starts as the one of the web`() {
        assertEquals(draft(cases("problems").first().getValue("draft").jsonObject), CustomApiDraft())
    }

    @Test
    fun `the same addresses are accepted`() {
        for (case in cases("addresses")) {
            assertEquals("\"${case.text("typed")}\"", case.flag("accepted"), customApiAddressAccepted(case.text("typed")))
        }
    }

    @Test
    fun `the first problem of each form is the one of the web, in the same field`() {
        for (case in cases("problems")) {
            val form = case.getValue("draft").jsonObject
            val expected =
                case.item("result")?.let {
                    CustomApiProblem(
                        CustomApiField.entries.single { field -> field.code == it.text("field") },
                        it.text("text"),
                        it["model"]?.jsonPrimitive?.int,
                    )
                }
            assertEquals(case.toString(), expected, customApiProblem(draft(form), form.text("key"), case.flag("creating")))
        }
    }

    @Test
    fun `a form without problems sends what the web sends`() {
        for (case in cases("inputs")) {
            val expected = case.item("result") ?: continue
            val sent = customApiInput(draft(case.getValue("draft").jsonObject)).toDto()
            assertEquals(case.toString(), expected, BraidJson.encodeToJsonElement(CustomProviderInputDto.serializer(), sent))
        }
    }

    @Test
    fun `a saved API opens in the form and shows in the row as in the web`() {
        for (case in cases("saved")) {
            val provider = BraidJson.decodeFromJsonElement(ProviderDto.serializer(), case.getValue("provider")).toDomain()
            val config = requireNotNull(provider.custom)
            assertEquals(draft(case.getValue("draft").jsonObject), customApiDraft(provider.name, config))
            assertEquals(case.text("address"), customApiAddress(config))
            assertEquals(case.text("summary"), customApiSummary(config))
        }
    }

    @Test
    fun `an API in a format this app does not know has no form`() {
        val provider = cases("saved").first().getValue("provider").jsonObject
        val custom = JsonObject(provider.getValue("custom").jsonObject + ("api" to JsonPrimitive("outro-formato")))
        val dto = BraidJson.decodeFromJsonElement(ProviderDto.serializer(), JsonObject(provider + ("custom" to custom)))
        assertEquals(null, dto.toDomain().custom)
    }

    @Test
    fun `every text is the one of the web`() {
        val texts = Fixtures.json("custom-api-texts").jsonObject
        val plain =
            mapOf(
                "section" to CustomApiTexts.SECTION,
                "intro" to CustomApiTexts.INTRO,
                "add" to CustomApiTexts.ADD,
                "newTitle" to CustomApiTexts.NEW_TITLE,
                "nameField" to CustomApiTexts.NAME_FIELD,
                "namePlaceholder" to CustomApiTexts.NAME_PLACEHOLDER,
                "urlField" to CustomApiTexts.URL_FIELD,
                "urlPlaceholder" to CustomApiTexts.URL_PLACEHOLDER,
                "urlHelpOpenai" to CustomApiTexts.URL_HELP_OPENAI,
                "urlHelpAnthropic" to CustomApiTexts.URL_HELP_ANTHROPIC,
                "urlFixed" to CustomApiTexts.URL_FIXED,
                "formatField" to CustomApiTexts.FORMAT_FIELD,
                "formatCompletions" to CustomApiTexts.FORMAT_COMPLETIONS,
                "formatResponses" to CustomApiTexts.FORMAT_RESPONSES,
                "formatAnthropic" to CustomApiTexts.FORMAT_ANTHROPIC,
                "bearerAlways" to CustomApiTexts.BEARER_ALWAYS,
                "bearer" to CustomApiTexts.BEARER,
                "modelsField" to CustomApiTexts.MODELS_FIELD,
                "modelsHelp" to CustomApiTexts.MODELS_HELP,
                "modelId" to CustomApiTexts.MODEL_ID,
                "modelIdPlaceholder" to CustomApiTexts.MODEL_ID_PLACEHOLDER,
                "modelName" to CustomApiTexts.MODEL_NAME,
                "modelNamePlaceholder" to CustomApiTexts.MODEL_NAME_PLACEHOLDER,
                "moreOptions" to CustomApiTexts.MORE_OPTIONS,
                "contextWindow" to CustomApiTexts.CONTEXT_WINDOW,
                "maxTokens" to CustomApiTexts.MAX_TOKENS,
                "reasoning" to CustomApiTexts.REASONING,
                "images" to CustomApiTexts.IMAGES,
                "addModel" to CustomApiTexts.ADD_MODEL,
                "keyField" to CustomApiTexts.KEY_FIELD,
                "keyHelp" to CustomApiTexts.KEY_HELP,
                "rowKeyHelp" to CustomApiTexts.ROW_KEY_HELP,
                "create" to CustomApiTexts.CREATE,
                "save" to CustomApiTexts.SAVE,
                "saving" to CustomApiTexts.SAVING,
                "cancel" to CustomApiTexts.CANCEL,
                "nameMissing" to CustomApiTexts.NAME_MISSING,
                "urlInvalid" to CustomApiTexts.URL_INVALID,
                "modelIdMissing" to CustomApiTexts.MODEL_ID_MISSING,
                "modelIdInvalid" to CustomApiTexts.MODEL_ID_INVALID,
                "modelIdRepeated" to CustomApiTexts.MODEL_ID_REPEATED,
                "limit" to CustomApiTexts.LIMIT,
                "saveFailed" to CustomApiTexts.SAVE_FAILED,
                "gone" to CustomApiTexts.GONE,
                "edit" to CustomApiTexts.EDIT,
                "remove" to CustomApiTexts.REMOVE,
                "removeNote" to CustomApiTexts.REMOVE_WARNING,
                "confirmRemove" to CustomApiTexts.CONFIRM_REMOVE,
                "removing" to CustomApiTexts.REMOVING,
                "removeFailed" to CustomApiTexts.REMOVE_FAILED,
                "noAnswer" to CustomApiTexts.NO_ANSWER,
                "noAnswerNext" to CustomApiTexts.NO_ANSWER_NEXT,
            )
        val withArguments =
            mapOf<String, (FixtureCase) -> String>(
                "modelTitle" to { CustomApiTexts.modelTitle(it.int(0)) },
                "removeModel" to { CustomApiTexts.removeModel(it.int(0)) },
                "added" to { CustomApiTexts.added(it.string(0)) },
                "saved" to { CustomApiTexts.saved(it.string(0)) },
                "tokensInvalid" to { CustomApiTexts.tokensInvalid(it.string(0), it.string(1)) },
                "modelCount" to { CustomApiTexts.modelCount(it.int(0)) },
                "editLabel" to { CustomApiTexts.editLabel(it.string(0)) },
                "removeLabel" to { CustomApiTexts.removeLabel(it.string(0)) },
                "removeQuestion" to { CustomApiTexts.removeQuestion(it.string(0)) },
                "removed" to { CustomApiTexts.removed(it.string(0)) },
            )
        assertEquals(texts.keys, plain.keys + withArguments.keys)
        for ((name, value) in plain) assertEquals(name, texts.getValue(name).jsonPrimitive.content, value)
        for ((name, run) in withArguments) {
            for (case in fixtureCases("custom-api-texts", name)) assertEquals("$name $case", case.resultString, run(case))
        }
    }
}
