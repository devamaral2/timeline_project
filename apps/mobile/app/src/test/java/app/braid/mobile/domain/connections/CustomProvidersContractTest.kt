package app.braid.mobile.domain.connections

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.connections.CustomProviderDto
import app.braid.mobile.data.connections.toBody
import app.braid.mobile.data.connections.toDomain
import app.braid.mobile.domain.chat.ModelSettingsTarget
import app.braid.mobile.domain.chat.modelSettingsTarget
import app.braid.mobile.domain.request.CUSTOM_PROVIDER_LABEL
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

private const val RULES = "custom-provider-rules"

/** Os textos e as regras dos outros provedores são os do contrato e do web. */
class CustomProvidersContractTest {
    private fun cases(function: String) = fixtureCases(RULES, function)

    private fun JsonElement.text(name: String) = jsonObject[name]?.jsonPrimitive?.contentOrNull

    private fun FixtureCase.provider() = BraidJson.decodeFromJsonElement(CustomProviderDto.serializer(), args[0]).toDomain()

    private fun JsonElement.draft() =
        CustomProviderDraft(
            name = checkNotNull(text("name")),
            address = checkNotNull(text("address")),
            models =
                jsonObject.getValue("models").jsonArray.mapIndexed { row, model ->
                    DraftModel(checkNotNull(model.text("id")), checkNotNull(model.text("name")), row)
                },
        )

    private fun JsonElement.problem(): CustomProviderProblem? =
        takeUnless { it is JsonNull }?.let {
            CustomProviderProblem(
                checkNotNull(it.text("text")),
                it.text("field")?.let { field -> CustomProviderField.entries.single { entry -> entry.name.lowercase() == field } },
            )
        }

    @Test
    fun `every text is the one of the web`() {
        val root = Fixtures.json(RULES).jsonObject
        val texts = CustomProviderTexts
        assertEquals(
            root.getValue("texts").jsonObject.mapValues { it.value.jsonPrimitive.content },
            mapOf(
                "title" to texts.TITLE,
                "intro" to texts.INTRO,
                "empty" to texts.EMPTY,
                "loadFailed" to texts.LOAD_FAILED,
                "loading" to texts.LOADING,
                "retry" to texts.RETRY,
                "add" to texts.ADD,
                "adding" to texts.ADDING,
                "submit" to texts.SUBMIT,
                "cancel" to texts.CANCEL,
                "edit" to texts.EDIT,
                "editLabel" to texts.editLabel("Exemplo"),
                "close" to texts.CLOSE,
                "closeLabel" to texts.closeLabel("Exemplo"),
                "name" to texts.NAME,
                "namePlaceholder" to texts.NAME_PLACEHOLDER,
                "address" to texts.ADDRESS,
                "addressPlaceholder" to texts.ADDRESS_PLACEHOLDER,
                "addressHelp" to texts.ADDRESS_HELP,
                "addressLocked" to texts.ADDRESS_LOCKED,
                "models" to texts.MODELS,
                "modelsHelp" to texts.MODELS_HELP,
                "modelId" to texts.MODEL_ID,
                "modelName" to texts.MODEL_NAME,
                "addModel" to texts.ADD_MODEL,
                "removeModel" to texts.removeModel(2),
                "key" to texts.KEY,
                "keyPlaceholder" to texts.KEY_PLACEHOLDER,
                "save" to texts.SAVE,
                "saving" to texts.SAVING,
                "saved" to texts.saved("Exemplo"),
                "nameMissing" to texts.NAME_MISSING,
                "modelMissing" to texts.MODEL_MISSING,
                "modelSpaces" to texts.MODEL_SPACES,
                "keyMissing" to texts.KEY_MISSING,
                "saveFailed" to texts.SAVE_FAILED,
                "keyNotSaved" to texts.keyNotSaved("Exemplo", "Tente de novo."),
                "noAnswer" to texts.NO_ANSWER,
                "noAnswerNew" to texts.NO_ANSWER_NEW,
                "remove" to texts.REMOVE,
                "removeQuestion" to texts.removeQuestion("Exemplo"),
                "removeNote" to texts.REMOVE_WARNING,
                "confirmRemove" to texts.CONFIRM_REMOVE,
                "removing" to texts.REMOVING,
                "removed" to texts.removed("Exemplo"),
                "removeFailed" to texts.REMOVE_FAILED,
            ),
        )
        assertEquals(root.getValue("label").jsonPrimitive.content, CUSTOM_PROVIDER_LABEL)
        assertEquals(CUSTOM_PROVIDER_LABEL, ModelProvider("custom-01").label)
        assertEquals("groq", ModelProvider("groq").label)
        assertEquals(
            root.getValue("limits").jsonObject.mapValues { it.value.jsonPrimitive.int },
            mapOf(
                "providers" to MAX_CUSTOM_PROVIDERS,
                "models" to MAX_CUSTOM_PROVIDER_MODELS,
                "name" to MAX_CUSTOM_PROVIDER_NAME,
                "address" to MAX_CUSTOM_PROVIDER_ADDRESS,
                "modelId" to MAX_CUSTOM_MODEL_ID,
                "modelName" to MAX_CUSTOM_MODEL_NAME,
            ),
        )
    }

    @Test
    fun `an address and a draft are refused as the web refuses them`() {
        cases("address").forEach { assertEquals("$it", it.resultBoolean, isCustomProviderAddress(it.string(0))) }
        cases("draftProblem").forEach {
            val typed = it.args[0]
            assertEquals(
                "$it",
                it.result.problem(),
                draftProblem(typed.draft(), checkNotNull(typed.text("key")), it.args[1].jsonPrimitive.boolean),
            )
        }
        cases("draftInput").forEach { assertEquals("$it", it.result, draftInput(it.args[0].draft()).toBody()) }
        cases("failure").forEach { assertEquals("$it", it.result.problem(), customProviderFailure(it.nullableString(0))) }
    }

    @Test
    fun `the row and the shortcut of an error read as in the web`() {
        cases("status").forEach {
            val status = customProviderStatus(it.provider())
            assertEquals("$it", it.result.text("text"), status.text)
            assertEquals(
                "$it",
                it.result.jsonObject["alert"]
                    ?.jsonPrimitive
                    ?.boolean ?: false,
                status.alert,
            )
        }
        val pages =
            mapOf(
                "/u/provedores" to ModelSettingsTarget.Providers,
                "/u/conexoes" to ModelSettingsTarget.Connections,
                "/u/agentes" to ModelSettingsTarget.Agents,
            )
        cases("settingsHref").forEach {
            assertEquals("$it", pages.getValue(it.resultString), modelSettingsTarget(it.nullableString(0), it.string(1)))
        }
    }

    @Test
    fun `the summary counts the models`() {
        cases("summary").forEach { assertEquals("$it", it.resultString, customProviderSummary(it.provider())) }
    }
}
