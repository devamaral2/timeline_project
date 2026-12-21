package app.braid.mobile.domain.providers

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.DefaultModelDto
import app.braid.mobile.data.providers.ProviderDto
import app.braid.mobile.data.providers.ProvidersDto
import app.braid.mobile.data.providers.RouterModelDto
import app.braid.mobile.data.providers.toDomain
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.vault.VAULT_KEY_MAX_LENGTH
import app.braid.mobile.domain.vault.VAULT_KEY_MIN_LENGTH
import app.braid.mobile.domain.vault.VaultKey
import app.braid.mobile.domain.vault.VaultKeyStatus
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val TEXTS = "providers-texts"
private const val LABELS = "providers-labels"

/** O contrato dos provedores e a tela do web: os DTOs abrem as respostas, e os textos e funções dizem o mesmo que `lib/providers`. */
class ProvidersContractTest {
    private fun catalog(name: String): ProvidersCatalog = BraidJson.decodeFromString<ProvidersDto>(Fixtures.text(name)).toDomain()

    private fun provider(json: String): Provider = BraidJson.decodeFromString<ProviderDto>(json).toDomain()

    private fun defaultModel(name: String): DefaultModel = BraidJson.decodeFromString<DefaultModelDto>(Fixtures.text(name)).toDomain()

    private fun routerModel(name: String): RouterModel = BraidJson.decodeFromString<RouterModelDto>(Fixtures.text(name)).toDomain()

    @Test
    fun `the catalog opens, with every situation of a key`() {
        val mixed = catalog("providers-mixed")

        assertTrue(mixed.published)
        assertTrue(mixed.ready)
        assertEquals(listOf("anthropic", "cerebras", "groq", "mistral", "openai", "openrouter"), mixed.providers.map { it.id })
        val byId = mixed.providers.associateBy { it.id }
        assertEquals(VaultKey("or01", VaultKeyStatus.Valid, false), byId.getValue("openrouter").current)
        assertTrue(byId.getValue("openrouter").connected)
        assertEquals(VaultKeyStatus.Rejected, byId.getValue("anthropic").current?.status)
        assertFalse(byId.getValue("anthropic").connected)
        assertEquals(VaultKey("oa04", VaultKeyStatus.Checking, false), byId.getValue("openai").candidate)
        assertEquals(VaultKeyStatus.Rejected, byId.getValue("mistral").candidate?.status)
        assertNull(byId.getValue("cerebras").current?.lastFour)
        assertEquals(true, byId.getValue("cerebras").candidate?.checkFailed)
        assertFalse(byId.getValue("groq").hasKey)
        assertEquals(
            listOf(ModelEffort.Low, ModelEffort.Medium, ModelEffort.High, ModelEffort.Max),
            byId
                .getValue("openrouter")
                .models
                .first()
                .efforts,
        )
        assertEquals(
            emptyList<ModelEffort>(),
            byId
                .getValue("openrouter")
                .models
                .last()
                .efforts,
        )
        assertEquals("google/gemini-4-neon", byId.getValue("openrouter").defaultModel)
    }

    @Test
    fun `an empty, an unpublished and a not ready catalog open`() {
        assertEquals(ProvidersCatalog(published = true, ready = true, providers = emptyList()), catalog("providers-empty"))
        assertEquals(ProvidersCatalog(published = false, ready = true, providers = emptyList()), catalog("providers-unpublished"))
        assertFalse(catalog("providers-not-ready").ready)
    }

    @Test
    fun `the default model and the router model open, with every state`() {
        assertEquals(DefaultModel(null, DefaultModelStatus.Unset), defaultModel("default-model-unset"))
        assertEquals(
            DefaultModel(DefaultChoice("openrouter", "google/gemini-4-neon", ModelEffort.Medium), DefaultModelStatus.Ready),
            defaultModel("default-model-ready"),
        )
        assertEquals(DefaultModelStatus.MissingKey, defaultModel("default-model-missing-key").status)
        assertEquals(DefaultModelStatus.Retired, defaultModel("default-model-retired").status)

        assertEquals(RouterModel(null, RouterModelStatus.App, listOf("openrouter")), routerModel("router-model-app"))
        assertEquals(
            RouterModel(RouterChoice("openrouter", "deepseek/v5-flash"), RouterModelStatus.Ready, listOf("openrouter")),
            routerModel("router-model-ready"),
        )
        assertEquals(RouterModelStatus.MissingKey, routerModel("router-model-missing-key").status)
        assertEquals(RouterModelStatus.Refused, routerModel("router-model-refused").status)
        assertEquals(RouterModelStatus.Retired, routerModel("router-model-retired").status)
    }

    @Test
    fun `every text of the web screen is said the same way`() {
        val texts = Fixtures.json(TEXTS).jsonObject
        val plain = texts.getValue("plain").jsonObject.mapValues { it.value.jsonPrimitive.content }

        assertEquals(
            plain,
            mapOf(
                "eyebrow" to ProvidersTexts.EYEBROW,
                "title" to ProvidersTexts.TITLE,
                "settingsHint" to ProvidersTexts.SETTINGS_HINT,
                "intro" to ProvidersTexts.INTRO,
                "loading" to ProvidersTexts.LOADING,
                "empty" to ProvidersTexts.EMPTY,
                "emptyCatalog" to ProvidersTexts.EMPTY_CATALOG,
                "listFailure" to ProvidersTexts.LIST_FAILURE,
                "retry" to ProvidersTexts.RETRY,
                "sessionExpired" to ProvidersTexts.SESSION_EXPIRED,
                "signInAgain" to ProvidersTexts.SIGN_IN_AGAIN,
                "notReady" to ProvidersTexts.NOT_READY,
                "notReadySave" to ProvidersTexts.NOT_READY_SAVE,
                "searchLabel" to ProvidersTexts.SEARCH_LABEL,
                "searchPlaceholder" to ProvidersTexts.SEARCH_PLACEHOLDER,
                "providersTitle" to ProvidersTexts.PROVIDERS_TITLE,
                "noKeySaved" to ProvidersTexts.NO_KEY_SAVED,
                "lastFourHidden" to ProvidersTexts.LAST_FOUR_HIDDEN,
                "swapKeepingPrevious" to ProvidersTexts.SWAP_KEEPING_PREVIOUS,
                "candidateRejectedKeepingPrevious" to ProvidersTexts.CANDIDATE_REJECTED_KEEPING_PREVIOUS,
                "currentRejected" to ProvidersTexts.CURRENT_REJECTED,
                "candidateRejected" to ProvidersTexts.CANDIDATE_REJECTED,
                "checkFailed" to ProvidersTexts.CHECK_FAILED,
                "checkFailedKeepingPrevious" to ProvidersTexts.CHECK_FAILED_KEEPING_PREVIOUS,
                "keyPlaceholder" to ProvidersTexts.KEY_PLACEHOLDER,
                "save" to ProvidersTexts.SAVE,
                "replace" to ProvidersTexts.REPLACE,
                "saving" to ProvidersTexts.SAVING,
                "saveFailure" to ProvidersTexts.SAVE_FAILURE,
                "invalidKey" to ProvidersTexts.INVALID_KEY,
                "delete" to ProvidersTexts.DELETE,
                "deleteNow" to ProvidersTexts.DELETE_NOW,
                "deleting" to ProvidersTexts.DELETING,
                "deleteFailure" to ProvidersTexts.DELETE_FAILURE,
                "cancel" to ProvidersTexts.CANCEL,
                "defaultTitle" to ProvidersTexts.DEFAULT_TITLE,
                "defaultIntro" to ProvidersTexts.DEFAULT_INTRO,
                "defaultSelectLabel" to ProvidersTexts.DEFAULT_SELECT_LABEL,
                "defaultSelectPlaceholder" to ProvidersTexts.DEFAULT_SELECT_PLACEHOLDER,
                "defaultNoModels" to ProvidersTexts.DEFAULT_NO_MODELS,
                "defaultChoiceRequired" to ProvidersTexts.DEFAULT_CHOICE_REQUIRED,
                "defaultUnset" to ProvidersTexts.DEFAULT_UNSET,
                "defaultBadgeUnset" to ProvidersTexts.DEFAULT_BADGE_UNSET,
                "defaultBadgeReady" to ProvidersTexts.DEFAULT_BADGE_READY,
                "defaultBadgeMissingKey" to ProvidersTexts.DEFAULT_BADGE_MISSING_KEY,
                "defaultBadgeRetired" to ProvidersTexts.DEFAULT_BADGE_RETIRED,
                "effortLabel" to ProvidersTexts.EFFORT_LABEL,
                "defaultSave" to ProvidersTexts.DEFAULT_SAVE,
                "savingDefault" to ProvidersTexts.SAVING_DEFAULT,
                "defaultSaveFailure" to ProvidersTexts.DEFAULT_SAVE_FAILURE,
                "defaultSaveKeyMissing" to ProvidersTexts.DEFAULT_SAVE_KEY_MISSING,
                "defaultSaveKeyRefused" to ProvidersTexts.DEFAULT_SAVE_KEY_REFUSED,
                "defaultSaveModelRetired" to ProvidersTexts.DEFAULT_SAVE_MODEL_RETIRED,
                "defaultSaveInvalidEffort" to ProvidersTexts.DEFAULT_SAVE_INVALID_EFFORT,
                "routerTitle" to ProvidersTexts.ROUTER_TITLE,
                "routerIntro" to ProvidersTexts.ROUTER_INTRO,
                "routerSelectLabel" to ProvidersTexts.ROUTER_SELECT_LABEL,
                "routerSelectPlaceholder" to ProvidersTexts.ROUTER_SELECT_PLACEHOLDER,
                "routerNoModels" to ProvidersTexts.ROUTER_NO_MODELS,
                "routerChoiceRequired" to ProvidersTexts.ROUTER_CHOICE_REQUIRED,
                "routerApp" to ProvidersTexts.ROUTER_APP,
                "routerBadgeApp" to ProvidersTexts.ROUTER_BADGE_APP,
                "routerBadgeReady" to ProvidersTexts.ROUTER_BADGE_READY,
                "routerBadgeMissingKey" to ProvidersTexts.ROUTER_BADGE_MISSING_KEY,
                "routerBadgeRefused" to ProvidersTexts.ROUTER_BADGE_REFUSED,
                "routerBadgeRetired" to ProvidersTexts.ROUTER_BADGE_RETIRED,
                "routerSave" to ProvidersTexts.ROUTER_SAVE,
                "savingRouter" to ProvidersTexts.SAVING_ROUTER,
                "routerUseApp" to ProvidersTexts.ROUTER_USE_APP,
                "routerCleared" to ProvidersTexts.ROUTER_CLEARED,
                "routerSaveFailure" to ProvidersTexts.ROUTER_SAVE_FAILURE,
                "routerClearFailure" to ProvidersTexts.ROUTER_CLEAR_FAILURE,
                "routerSaveKeyMissing" to ProvidersTexts.ROUTER_SAVE_KEY_MISSING,
                "routerSaveKeyRefused" to ProvidersTexts.ROUTER_SAVE_KEY_REFUSED,
                "routerSaveModelRetired" to ProvidersTexts.ROUTER_SAVE_MODEL_RETIRED,
                "routerSavePrivacyUnsupported" to ProvidersTexts.ROUTER_SAVE_PRIVACY_UNSUPPORTED,
            ),
        )
        assertEquals(
            texts
                .getValue("pollMs")
                .jsonPrimitive.int
                .toLong(),
            PROVIDERS_POLL_MS,
        )
    }

    @Test
    fun `every text with a value in it is built the same way`() {
        fun check(
            function: String,
            build: (FixtureCase) -> String,
        ) = fixtureCases(TEXTS, function).forEach { assertEquals("$function $it", it.resultString, build(it)) }

        fun FixtureCase.flag(index: Int) = args[index].jsonPrimitive.boolean

        check("noResults") { ProvidersTexts.noResults(it.string(0)) }
        check("lastFour") { ProvidersTexts.lastFour(it.string(0)) }
        check("currentLine") { ProvidersTexts.currentLine(it.string(0)) }
        check("candidateLine") { ProvidersTexts.candidateLine(it.nullableString(0), it.string(1)) }
        check("formLabel") { ProvidersTexts.formLabel(it.string(0)) }
        check("keyField") { ProvidersTexts.keyField(it.string(0)) }
        check("keyRequired") { ProvidersTexts.keyRequired(it.string(0)) }
        check("saveLabel") { ProvidersTexts.saveLabel(it.string(0), it.flag(1)) }
        check("rateLimited") { ProvidersTexts.rateLimited(it.string(0)) }
        check("savedAnnouncement") { ProvidersTexts.savedAnnouncement(it.string(0), it.flag(1)) }
        check("deleteLabel") { ProvidersTexts.deleteLabel(it.string(0)) }
        check("deleteConfirmation") { ProvidersTexts.deleteConfirmation(it.string(0)) }
        check("deleted") { ProvidersTexts.deleted(it.string(0)) }
        check("defaultReady") { ProvidersTexts.defaultReady(it.string(0), it.string(1), it.nullableString(2)) }
        check("defaultMissingKey") { ProvidersTexts.defaultMissingKey(it.string(0), it.string(1)) }
        check("defaultRetired") { ProvidersTexts.defaultRetired(it.string(0), it.string(1)) }
        check("defaultSaved") { ProvidersTexts.defaultSaved(it.string(0), it.string(1)) }
        check("routerReady") { ProvidersTexts.routerReady(it.string(0), it.string(1)) }
        check("routerMissingKey") { ProvidersTexts.routerMissingKey(it.string(0)) }
        check("routerRefused") { ProvidersTexts.routerRefused(it.string(0)) }
        check("routerRetired") { ProvidersTexts.routerRetired(it.string(0), it.string(1)) }
        check("routerSaved") { ProvidersTexts.routerSaved(it.string(0)) }
    }

    private fun FixtureCase.providers(index: Int) = args[index].jsonArray.map { provider(it.toString()) }

    private fun FixtureCase.defaultModelOf(index: Int): DefaultModel =
        BraidJson.decodeFromString<DefaultModelDto>(args[index].toString()).toDomain()

    private fun FixtureCase.routerModelOf(index: Int): RouterModel =
        BraidJson.decodeFromString<RouterModelDto>(args[index].toString()).toDomain()

    private fun FixtureCase.status() = VaultKeyStatus.entries.single { it.name.lowercase() == string(0) }

    private fun FixtureCase.code(): String? = args[0].takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun toneName(tone: StatusTone) = tone.name.lowercase()

    @Test
    fun `search, usable models, names and efforts follow the web functions`() {
        fixtureCases(LABELS, "filter").forEach { case ->
            assertEquals("$case", case.resultStrings, filterProviders(case.providers(0), case.string(1)).map { it.id })
        }
        fixtureCases(LABELS, "usable").forEach { case ->
            val allowed =
                case.args[1]
                    .takeUnless { it is JsonNull }
                    ?.jsonArray
                    ?.map { it.jsonPrimitive.content }
            val models = usableModels(case.providers(0), allowed)
            assertEquals(
                "$case",
                case.resultStrings,
                models.map { "${it.provider}::${it.model}::${it.efforts.joinToString(",") { effort -> effort.code }}" },
            )
        }
        fixtureCases(LABELS, "displayNames").forEach { case ->
            val selection = case.args[1].jsonObject
            val (providerName, modelName) =
                modelDisplayNames(
                    case.providers(0),
                    selection.getValue("provider").jsonPrimitive.content,
                    selection.getValue("model").jsonPrimitive.content,
                )
            assertEquals("$case", case.resultString, "$providerName|$modelName")
        }
        fixtureCases(LABELS, "preferredEffort").forEach { case ->
            val efforts = case.args[0].jsonArray.map { ModelEffort.fromCodeOrNull(it.jsonPrimitive.content)!! }
            val wanted = ModelEffort.fromCodeOrNull(case.nullableString(1))
            assertEquals("$case", case.resultString, preferredEffort(efforts, wanted).code)
        }
    }

    @Test
    fun `pending keys and announcements follow the web functions`() {
        fixtureCases(LABELS, "pending").forEach { case ->
            assertEquals("$case", case.resultBoolean, providerPending(provider(case.args[0].toString())))
        }
        fixtureCases(LABELS, "announcements").forEach { case ->
            assertEquals("$case", case.resultStrings, providerStatusAnnouncements(case.providers(0), case.providers(1)))
        }
    }

    @Test
    fun `the typed key follows the web rules, and the limits are the contract ones`() {
        fixtureCases(LABELS, "keyProblem").forEach { case ->
            val expected =
                case.result
                    .takeUnless { it is JsonNull }
                    ?.jsonPrimitive
                    ?.content
            assertEquals("$case".take(120), expected, providerKeyProblem(case.string(0), case.string(1)))
        }
        assertEquals(8, VAULT_KEY_MIN_LENGTH)
        assertEquals(4096, VAULT_KEY_MAX_LENGTH)
    }

    @Test
    fun `badges, tones, status texts and the refusals follow the web functions`() {
        fun defaultStatus(code: String) = DefaultModelStatus.entries.single { it.code == code }

        fun routerStatus(code: String) = RouterModelStatus.entries.single { it.code == code }

        fixtureCases(
            LABELS,
            "defaultBadge",
        ).forEach { assertEquals("$it", it.resultString, defaultModelBadge(defaultStatus(it.string(0)))) }
        fixtureCases(LABELS, "defaultTone").forEach {
            assertEquals("$it", it.resultString, toneName(defaultModelStatusTone(defaultStatus(it.string(0)))))
        }
        fixtureCases(LABELS, "routerBadge").forEach { assertEquals("$it", it.resultString, routerModelBadge(routerStatus(it.string(0)))) }
        fixtureCases(LABELS, "routerTone").forEach {
            assertEquals("$it", it.resultString, toneName(routerModelStatusTone(routerStatus(it.string(0)))))
        }
        fixtureCases(LABELS, "defaultStatusText").forEach {
            assertEquals("$it", it.resultString, defaultStatusText(it.defaultModelOf(0), it.providers(1)))
        }
        fixtureCases(LABELS, "routerStatusText").forEach {
            assertEquals("$it", it.resultString, routerStatusText(it.routerModelOf(0), it.providers(1)))
        }
        fixtureCases(LABELS, "defaultSaveProblem").forEach { assertEquals("$it", it.resultString, defaultSaveProblemText(it.code())) }
        fixtureCases(LABELS, "routerSaveProblem").forEach { assertEquals("$it", it.resultString, routerSaveProblemText(it.code())) }
    }
}
