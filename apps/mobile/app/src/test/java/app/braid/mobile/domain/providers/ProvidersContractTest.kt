package app.braid.mobile.domain.providers

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.DefaultModelDto
import app.braid.mobile.data.providers.ProviderDto
import app.braid.mobile.data.providers.toDomain
import app.braid.mobile.data.requests.FreeUsageDto
import app.braid.mobile.data.requests.ModelCompanyDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.vault.VaultEntryDto
import app.braid.mobile.data.vault.toDomain
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** As regras e os textos da página "Provedores" contra o que `lib/providers` do web devolveu (spec #509). */
class ProvidersContractTest {
    private val rules = Fixtures.json("models-rules").jsonObject

    private fun cases(name: String): List<JsonObject> =
        rules
            .getValue(name)
            .jsonArray
            .map { it.jsonObject }
            .also { check(it.isNotEmpty()) { "Sem casos para $name" } }

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.flag(name: String): Boolean = getValue(name).jsonPrimitive.boolean

    private fun JsonObject.texts(name: String): List<String> = getValue(name).jsonArray.map { it.jsonPrimitive.content }

    private fun providers(element: JsonElement): List<Provider> =
        BraidJson.decodeFromJsonElement(ListSerializer(ProviderDto.serializer()), element).map { it.toDomain() }

    private val catalog: List<Provider> get() = providers(rules.getValue("catalog"))

    private val companies: List<ModelCompany>
        get() =
            BraidJson
                .decodeFromJsonElement(ListSerializer(ModelCompanyDto.serializer()), rules.getValue("companies"))
                .map { it.toDomain() }

    private fun services(case: JsonObject): List<Service> = serviceList(providers(case.getValue("providers")), case.texts("locals"))

    @Test
    fun `the services, their rows and what is offered first are the ones of the web`() {
        for (case in cases("services")) {
            val name = "${case.text("name")}, local ${case.texts("locals")}"
            val services = services(case)
            val expected = case.getValue("result").jsonArray.map { it.jsonObject }
            assertEquals(name, expected.map { it.text("id") }, services.map { it.id })
            for ((service, row) in services.zip(expected)) {
                assertEquals(
                    name,
                    listOf(row.text("name"), row.text("of"), row.text("who"), row.text("by")),
                    listOf(service.name, service.of, service.who, service.by),
                )
                assertEquals(name, row.textOrNull("api"), service.api?.id)
                assertEquals(name, row.textOrNull("plan"), service.plan?.id)
                assertEquals(name, row.flag("local"), service.local)
                assertEquals("$name ${service.id}", row.flag("connected"), service.connected)
            }
            val badges =
                case.getValue("badges").jsonArray.map { row ->
                    row.jsonArray.map { it.jsonObject }.map {
                        RowBadge(
                            it.text("text"),
                            it.textOrNull("icon")?.let { code -> BadgeIcon.entries.single { icon -> icon.code == code } },
                            it.flag("mono"),
                            it.flag("alert"),
                        )
                    }
                }
            assertEquals(name, badges, services.map(::rowBadges))
        }
    }

    @Test
    fun `the tools of the agents join the list, with their keys and badges, as the web does`() {
        val tools = rules.getValue("tools").jsonObject
        val vault =
            BraidJson
                .decodeFromJsonElement(
                    ListSerializer(VaultEntryDto.serializer()),
                    tools.getValue("vault"),
                ).map { it.toDomain() }
        val mixed = providers(cases("services").first { it.text("name") == "mixed" }.getValue("providers"))
        val services = serviceList(mixed + pageTools(vault), emptyList())
        val expected = tools.getValue("services").jsonArray.map { it.jsonObject }
        assertEquals(expected.map { it.text("id") }, services.map { it.id })
        for ((service, row) in services.zip(expected)) {
            assertEquals(row.text("id"), row.flag("tool"), service.tool)
            assertEquals(row.text("id"), row.flag("connected"), service.connected)
            assertEquals(
                row.text("id"),
                listOf(row.text("name"), row.text("of"), row.text("who"), row.text("by")),
                listOf(service.name, service.of, service.who, service.by),
            )
        }
        val badges = tools.getValue("badges").jsonArray.map { row -> row.jsonArray.map { it.jsonPrimitive.content } }
        assertEquals(badges, services.map { service -> rowBadges(service).map { it.text } })
    }

    @Test
    fun `the search finds what the web finds, in the same order`() {
        for (case in cases("search")) {
            val services = services(case)
            for (query in case.getValue("queries").jsonArray.map { it.jsonObject }) {
                val typed = query.text("query")
                assertEquals("\"$typed\"", query.texts("result"), searchServices(services, typed).map { it.id })
            }
        }
    }

    @Test
    fun `the status line of each way says what the web says`() {
        for (case in cases("wayStatus")) {
            val way = KeyWay.entries.single { it.code == case.text("way") }
            val provider = providers(kotlinx.serialization.json.JsonArray(listOf(case.getValue("provider")))).single()
            val expected = case.getValue("result").jsonObject
            val alert = expected["alert"]?.jsonPrimitive?.boolean ?: false
            assertEquals(case.toString(), WayStatus(expected.text("text"), alert), wayStatus(way, provider, case.flag("tool")))
        }
    }

    @Test
    fun `a check is pending in the same cases`() {
        for (case in cases("pending")) {
            assertEquals(case.toString(), case.flag("result"), pendingCheck(providers(case.getValue("providers"))))
        }
    }

    @Test
    fun `the same changes are announced`() {
        for (case in cases("news")) {
            val previous = serviceList(providers(case.getValue("previous")), emptyList())
            val next = serviceList(providers(case.getValue("next")), emptyList())
            assertEquals(case.toString(), case.texts("result"), serviceNews(previous, next))
        }
    }

    @Test
    fun `the card of the model in use reads as the web reads it`() {
        for (case in cases("currentModel")) {
            val chosen = BraidJson.decodeFromJsonElement(DefaultModelDto.serializer(), case.getValue("chosen")).toDomain()
            val free =
                case.getValue("free").takeUnless { it is JsonNull }?.let {
                    BraidJson.decodeFromJsonElement(FreeUsageDto.serializer(), it).toDomain()
                }
            val expected =
                case.getValue("result").takeUnless { it is JsonNull }?.jsonObject?.let {
                    if (it.text("kind") == "warning") {
                        CurrentModel.Warning(it.text("title"), it.text("text"))
                    } else {
                        CurrentModel.Model(it.text("name"), it.text("detail"))
                    }
                }
            val actual = currentModel(chosen, catalog, free, if (case.flag("named")) companies else emptyList())
            assertEquals(case.text("name"), expected, actual)
        }
    }

    @Test
    fun `the name of a model is the one of the web`() {
        for (case in cases("modelName")) {
            val (provider, model) = case.getValue("args").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(case.toString(), case.text("result"), modelName(provider, model, catalog, companies))
        }
    }

    @Test
    fun `every text of the page is the one of the web`() {
        val texts = Fixtures.json("models-texts").jsonObject
        val plain =
            mapOf(
                "section" to ProvidersTexts.SECTION,
                "title" to ProvidersTexts.TITLE,
                "tools" to ProvidersTexts.TOOLS,
                "toolEmpty" to ProvidersTexts.TOOL_EMPTY,
                "save" to ProvidersTexts.SAVE,
                "saving" to ProvidersTexts.SAVING,
                "intro" to ProvidersTexts.INTRO,
                "settingsHint" to ProvidersTexts.SETTINGS_HINT,
                "navigation" to ProvidersTexts.NAVIGATION,
                "back" to ProvidersTexts.BACK,
                "loading" to ProvidersTexts.LOADING,
                "loadFailed" to ProvidersTexts.LOAD_FAILED,
                "retry" to ProvidersTexts.RETRY,
                "sessionExpired" to ProvidersTexts.SESSION_EXPIRED,
                "signInAgain" to ProvidersTexts.SIGN_IN_AGAIN,
                "notReady" to ProvidersTexts.NOT_READY,
                "emptyCatalog" to ProvidersTexts.EMPTY_CATALOG,
                "inUse" to ProvidersTexts.IN_USE,
                "change" to ProvidersTexts.CHANGE,
                "changeModel" to ProvidersTexts.CHANGE_MODEL,
                "changing" to ProvidersTexts.CHANGING,
                "freeModel" to ProvidersTexts.FREE_MODEL,
                "noModel" to ProvidersTexts.NO_MODEL,
                "noModelNote" to ProvidersTexts.NO_MODEL_DETAIL,
                "byApp" to ProvidersTexts.BY_APP,
                "freeSpentText" to ProvidersTexts.FREE_SPENT_TEXT,
                "noCustomKeyText" to ProvidersTexts.NO_CUSTOM_KEY_TEXT,
                "byCustom" to ProvidersTexts.BY_CUSTOM,
                "retiredText" to ProvidersTexts.RETIRED_TEXT,
                "modelFailed" to ProvidersTexts.MODEL_FAILED,
                "connected" to ProvidersTexts.CONNECTED,
                "toConnect" to ProvidersTexts.TO_CONNECT,
                "refused" to ProvidersTexts.REFUSED,
                "keySaved" to ProvidersTexts.KEY_SAVED,
                "planBadge" to ProvidersTexts.PLAN_BADGE,
                "checkingBadge" to ProvidersTexts.CHECKING_BADGE,
                "noAnswerBadge" to ProvidersTexts.NO_ANSWER_BADGE,
                "keyWay" to ProvidersTexts.KEY_WAY,
                "planWay" to ProvidersTexts.PLAN_WAY,
                "planEmpty" to ProvidersTexts.PLAN_EMPTY,
                "keyEmpty" to ProvidersTexts.KEY_EMPTY,
                "rejected" to ProvidersTexts.REJECTED,
                "newRejected" to ProvidersTexts.NEW_REJECTED,
                "checking" to ProvidersTexts.CHECKING,
                "noAnswer" to ProvidersTexts.NO_ANSWER,
                "noAnswerNew" to ProvidersTexts.NO_ANSWER_NEW,
                "planOf" to ProvidersTexts.PLAN_OF,
                "planActionOf" to ProvidersTexts.PLAN_ACTION_OF,
                "keyPlaceholder" to ProvidersTexts.KEY_PLACEHOLDER,
                "planHelp" to ProvidersTexts.PLAN_HELP,
                "confirming" to ProvidersTexts.CONFIRMING,
                "cancel" to ProvidersTexts.CANCEL,
                "close" to ProvidersTexts.CLOSE,
                "refusedNext" to ProvidersTexts.REFUSED_NEXT,
                "refusedKeepingNext" to ProvidersTexts.REFUSED_KEEPING_NEXT,
                "noAnswerNext" to ProvidersTexts.NO_ANSWER_NEXT,
                "saveFailed" to ProvidersTexts.SAVE_FAILED,
                "invalidKey" to ProvidersTexts.INVALID_KEY,
                "notReadySave" to ProvidersTexts.NOT_READY_SAVE,
                "remove" to ProvidersTexts.REMOVE,
                "removeNote" to ProvidersTexts.REMOVE_WARNING,
                "confirmRemove" to ProvidersTexts.CONFIRM_REMOVE,
                "removing" to ProvidersTexts.REMOVING,
                "removeFailed" to ProvidersTexts.REMOVE_FAILED,
                "results" to ProvidersTexts.RESULTS,
                "search" to ProvidersTexts.SEARCH,
                "clearSearch" to ProvidersTexts.CLEAR_SEARCH,
                "noResults" to ProvidersTexts.NO_RESULTS,
            )
        val withArguments =
            setOf(
                "freeLeft",
                "freeSpent",
                "noKeyTitle",
                "noKeyText",
                "retiredTitle",
                "modelSaved",
                "planEndsWith",
                "keyEndsWith",
                "checkingNew",
                "newKeyField",
                "saveLabel",
                "toolHelp",
                "keyField",
                "keyHelp",
                "rateLimited",
                "linked",
                "refusedNews",
                "noAnswerNews",
                "removeLabel",
                "removeQuestion",
                "removed",
            )
        assertEquals(texts.keys, plain.keys + withArguments)
        for ((name, value) in plain) assertEquals(name, texts.getValue(name).jsonPrimitive.content, value)

        fun check(
            name: String,
            run: (app.braid.mobile.support.FixtureCase) -> String,
        ) {
            for (case in fixtureCases("models-texts", name)) assertEquals("$name $case", case.resultString, run(case))
        }
        check("freeLeft") { ProvidersTexts.freeLeft(it.int(0), it.int(1)) }
        check("freeSpent") { ProvidersTexts.freeSpent(it.int(0)) }
        check("noKeyTitle") { ProvidersTexts.noKeyTitle(it.string(0)) }
        check("noKeyText") { ProvidersTexts.noKeyText(it.string(0)) }
        check("retiredTitle") { ProvidersTexts.retiredTitle(it.string(0)) }
        check("modelSaved") { ProvidersTexts.modelSaved(it.string(0), it.string(1)) }
        check("planEndsWith") { ProvidersTexts.planEndsWith(it.string(0)) }
        check("keyEndsWith") { ProvidersTexts.keyEndsWith(it.string(0)) }
        check("checkingNew") { ProvidersTexts.checkingNew(it.string(0)) }
        check("newKeyField") { ProvidersTexts.newKeyField(it.string(0)) }
        check("saveLabel") { ProvidersTexts.saveLabel(it.string(0)) }
        check("toolHelp") { ProvidersTexts.toolHelp(it.string(0)) }
        check("keyField") { ProvidersTexts.keyField(it.string(0)) }
        check("keyHelp") { ProvidersTexts.keyHelp(it.string(0)) }
        check("rateLimited") { ProvidersTexts.rateLimited(it.string(0)) }
        check("linked") { ProvidersTexts.linked(it.string(0)) }
        check("refusedNews") { ProvidersTexts.refusedNews(it.string(0)) }
        check("noAnswerNews") { ProvidersTexts.noAnswerNews(it.string(0)) }
        check("removeLabel") { ProvidersTexts.removeLabel(it.string(0)) }
        check("removeQuestion") { ProvidersTexts.removeQuestion(it.string(0)) }
        check("removed") { ProvidersTexts.removed(it.string(0)) }
    }
}
