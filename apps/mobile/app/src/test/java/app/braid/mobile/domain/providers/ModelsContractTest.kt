package app.braid.mobile.domain.providers

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.DefaultModelDto
import app.braid.mobile.data.providers.ProviderDto
import app.braid.mobile.data.providers.toDomain
import app.braid.mobile.data.requests.FreeUsageDto
import app.braid.mobile.data.requests.ModelCompanyDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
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

/** As regras e os textos da página "Modelos e agentes" contra o que `lib/models-and-agents` do web devolveu (spec #509). */
class ModelsContractTest {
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

    private fun services(case: JsonObject): List<Service> = serviceList(providers(case.getValue("providers")), case.flag("claudeLocal"))

    @Test
    fun `the services, their rows and what is offered first are the ones of the web`() {
        for (case in cases("services")) {
            val name = "${case.text("name")}, local ${case.flag("claudeLocal")}"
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
            for (offer in case.getValue("offered").jsonArray.map { it.jsonObject }) {
                val offered = offeredServices(services.filter { !it.connected }, offer.flag("spent"))
                assertEquals(name, offer.texts("ids"), offered.all.map { it.id })
                assertEquals(name, offer.getValue("shown").jsonPrimitive.int, offered.shown)
            }
        }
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
            assertEquals(case.toString(), WayStatus(expected.text("text"), alert), wayStatus(way, provider))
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
            val previous = serviceList(providers(case.getValue("previous")), false)
            val next = serviceList(providers(case.getValue("next")), false)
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
            val companies =
                BraidJson
                    .decodeFromJsonElement(ListSerializer(ModelCompanyDto.serializer()), case.getValue("companies"))
                    .map { it.toDomain() }
            val expected =
                case.getValue("result").takeUnless { it is JsonNull }?.jsonObject?.let {
                    if (it.text("kind") == "warning") {
                        CurrentModel.Warning(it.text("title"), it.text("text"))
                    } else {
                        CurrentModel.Model(it.text("name"), it.text("detail"))
                    }
                }
            val actual = currentModel(chosen, providers(case.getValue("providers")), free, companies)
            assertEquals("${case.text("name")}, ${companies.size} empresas", expected, actual)
        }
    }

    @Test
    fun `the name of a model and the summary of the agents are the ones of the web`() {
        val data = cases("currentModel").first()
        val published = providers(data.getValue("providers"))
        val companies =
            cases("currentModel")
                .map {
                    BraidJson
                        .decodeFromJsonElement(ListSerializer(ModelCompanyDto.serializer()), it.getValue("companies"))
                        .map { company -> company.toDomain() }
                }.first { it.isNotEmpty() }
        for (case in cases("modelName")) {
            val (provider, model) = case.getValue("args").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(case.toString(), case.text("result"), modelName(provider, model, published, companies))
        }
        for (case in cases("agents")) {
            val agents =
                case.getValue("agents").jsonArray.map { it.jsonObject }.map { agent ->
                    val kind = PersonAgentKind.entries.single { it.code == agent.text("kind") }
                    PersonAgent(agent.text("name"), kind, null, agent.text("name"), "bot", "", null)
                }
            assertEquals(case.toString(), case.text("result"), agentsSummary(agents))
        }
    }

    @Test
    fun `every text of the page is the one of the web`() {
        val texts = Fixtures.json("models-texts").jsonObject
        val plain =
            mapOf(
                "section" to ModelsTexts.SECTION,
                "title" to ModelsTexts.TITLE,
                "intro" to ModelsTexts.INTRO,
                "settingsHint" to ModelsTexts.SETTINGS_HINT,
                "navigation" to ModelsTexts.NAVIGATION,
                "back" to ModelsTexts.BACK,
                "loading" to ModelsTexts.LOADING,
                "loadFailed" to ModelsTexts.LOAD_FAILED,
                "retry" to ModelsTexts.RETRY,
                "sessionExpired" to ModelsTexts.SESSION_EXPIRED,
                "signInAgain" to ModelsTexts.SIGN_IN_AGAIN,
                "notReady" to ModelsTexts.NOT_READY,
                "emptyCatalog" to ModelsTexts.EMPTY_CATALOG,
                "inUse" to ModelsTexts.IN_USE,
                "change" to ModelsTexts.CHANGE,
                "changeModel" to ModelsTexts.CHANGE_MODEL,
                "changing" to ModelsTexts.CHANGING,
                "freeModel" to ModelsTexts.FREE_MODEL,
                "noModel" to ModelsTexts.NO_MODEL,
                "noModelNote" to ModelsTexts.NO_MODEL_DETAIL,
                "byApp" to ModelsTexts.BY_APP,
                "freeSpentText" to ModelsTexts.FREE_SPENT_TEXT,
                "retiredText" to ModelsTexts.RETIRED_TEXT,
                "modelFailed" to ModelsTexts.MODEL_FAILED,
                "agents" to ModelsTexts.AGENTS,
                "onlyRouter" to ModelsTexts.ONLY_ROUTER,
                "agentsLoading" to ModelsTexts.AGENTS_LOADING,
                "agentsFailed" to ModelsTexts.AGENTS_FAILED,
                "connected" to ModelsTexts.CONNECTED,
                "toConnect" to ModelsTexts.TO_CONNECT,
                "showAll" to ModelsTexts.SHOW_ALL,
                "refused" to ModelsTexts.REFUSED,
                "keySaved" to ModelsTexts.KEY_SAVED,
                "planBadge" to ModelsTexts.PLAN_BADGE,
                "checkingBadge" to ModelsTexts.CHECKING_BADGE,
                "noAnswerBadge" to ModelsTexts.NO_ANSWER_BADGE,
                "keyWay" to ModelsTexts.KEY_WAY,
                "localWay" to ModelsTexts.LOCAL_WAY,
                "localConnected" to ModelsTexts.LOCAL_CONNECTED,
                "ready" to ModelsTexts.READY,
                "planWay" to ModelsTexts.PLAN_WAY,
                "planEmpty" to ModelsTexts.PLAN_EMPTY,
                "keyEmpty" to ModelsTexts.KEY_EMPTY,
                "rejected" to ModelsTexts.REJECTED,
                "newRejected" to ModelsTexts.NEW_REJECTED,
                "checking" to ModelsTexts.CHECKING,
                "noAnswer" to ModelsTexts.NO_ANSWER,
                "noAnswerNew" to ModelsTexts.NO_ANSWER_NEW,
                "paste" to ModelsTexts.PASTE,
                "replace" to ModelsTexts.REPLACE,
                "planOf" to ModelsTexts.PLAN_OF,
                "planActionOf" to ModelsTexts.PLAN_ACTION_OF,
                "keyPlaceholder" to ModelsTexts.KEY_PLACEHOLDER,
                "planHelp" to ModelsTexts.PLAN_HELP,
                "connect" to ModelsTexts.CONNECT,
                "connecting" to ModelsTexts.CONNECTING,
                "confirming" to ModelsTexts.CONFIRMING,
                "cancel" to ModelsTexts.CANCEL,
                "close" to ModelsTexts.CLOSE,
                "refusedNext" to ModelsTexts.REFUSED_NEXT,
                "refusedKeepingNext" to ModelsTexts.REFUSED_KEEPING_NEXT,
                "noAnswerNext" to ModelsTexts.NO_ANSWER_NEXT,
                "saveFailed" to ModelsTexts.SAVE_FAILED,
                "invalidKey" to ModelsTexts.INVALID_KEY,
                "notReadySave" to ModelsTexts.NOT_READY_SAVE,
                "remove" to ModelsTexts.REMOVE,
                "removeNote" to ModelsTexts.REMOVE_WARNING,
                "confirmRemove" to ModelsTexts.CONFIRM_REMOVE,
                "removing" to ModelsTexts.REMOVING,
                "removeFailed" to ModelsTexts.REMOVE_FAILED,
                "results" to ModelsTexts.RESULTS,
                "search" to ModelsTexts.SEARCH,
                "clearSearch" to ModelsTexts.CLEAR_SEARCH,
                "noResults" to ModelsTexts.NO_RESULTS,
            )
        val withArguments =
            setOf(
                "freeLeft",
                "freeSpent",
                "noKeyTitle",
                "noKeyText",
                "retiredTitle",
                "modelSaved",
                "agentsLabel",
                "andMore",
                "planEndsWith",
                "keyEndsWith",
                "checkingNew",
                "keyAction",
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
        check("freeLeft") { ModelsTexts.freeLeft(it.int(0), it.int(1)) }
        check("freeSpent") { ModelsTexts.freeSpent(it.int(0)) }
        check("noKeyTitle") { ModelsTexts.noKeyTitle(it.string(0)) }
        check("noKeyText") { ModelsTexts.noKeyText(it.string(0)) }
        check("retiredTitle") { ModelsTexts.retiredTitle(it.string(0)) }
        check("modelSaved") { ModelsTexts.modelSaved(it.string(0), it.string(1)) }
        check("agentsLabel") { ModelsTexts.agentsLabel(it.string(0)) }
        check("andMore") { ModelsTexts.andMore(it.string(0), it.int(1)) }
        check("planEndsWith") { ModelsTexts.planEndsWith(it.string(0)) }
        check("keyEndsWith") { ModelsTexts.keyEndsWith(it.string(0)) }
        check("checkingNew") { ModelsTexts.checkingNew(it.string(0)) }
        check("keyAction") { ModelsTexts.keyAction(it.string(0), it.string(1)) }
        check("keyField") { ModelsTexts.keyField(it.string(0)) }
        check("keyHelp") { ModelsTexts.keyHelp(it.string(0)) }
        check("rateLimited") { ModelsTexts.rateLimited(it.string(0)) }
        check("linked") { ModelsTexts.linked(it.string(0)) }
        check("refusedNews") { ModelsTexts.refusedNews(it.string(0)) }
        check("noAnswerNews") { ModelsTexts.noAnswerNews(it.string(0)) }
        check("removeLabel") { ModelsTexts.removeLabel(it.string(0)) }
        check("removeQuestion") { ModelsTexts.removeQuestion(it.string(0)) }
        check("removed") { ModelsTexts.removed(it.string(0)) }
    }
}
