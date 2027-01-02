package app.braid.mobile.domain.chat

import app.braid.mobile.core.designsystem.AGENT_ICONS
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.MARKS_SOURCE
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.chat.decodeFavorites
import app.braid.mobile.data.requests.ModelCompanyDto
import app.braid.mobile.data.requests.ModelOptionsDto
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.pickerKind
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** As regras, os textos e os logos do seletor contra os do web, pelas fixtures `model-picker`. */
class ModelPickerFixturesTest {
    private val fixture = Fixtures.json("model-picker").jsonObject
    private val companies: List<ModelCompany> =
        requireNotNull(
            BraidJson.decodeFromJsonElement(ModelOptionsDto.serializer(), Fixtures.json("model-picker-options")).toDomain(),
        ).companies

    private fun cases(name: String): List<JsonObject> =
        fixture
            .getValue(name)
            .jsonArray
            .map { it.jsonObject }
            .also { assertTrue("sem casos de $name", it.isNotEmpty()) }

    private fun JsonObject.present(key: String): JsonElement? = this[key]?.takeIf { it != JsonNull }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.nullable(key: String): String? = present(key)?.jsonPrimitive?.content

    private fun JsonElement.strings(): List<String> = jsonArray.map { it.jsonPrimitive.content }

    private fun selection(element: JsonElement): ModelSelection =
        requireNotNull(BraidJson.decodeFromJsonElement(ModelSelectionDto.serializer(), element).toDomain())

    private fun JsonObject.selectionAt(key: String): ModelSelection? = present(key)?.let(::selection)

    private fun provider(code: String) = requireNotNull(ModelProvider.fromCodeOrNull(code))

    private fun effort(code: String) = requireNotNull(ModelEffort.fromCodeOrNull(code))

    private fun flags(element: JsonElement): Map<String, Boolean> = element.jsonObject.mapValues { it.value.jsonPrimitive.boolean }

    private fun memory(element: JsonElement): PickerMemory {
        val json = element.jsonObject
        return PickerMemory(
            effort = json.nullable("effort")?.let(::effort),
            provider = json.nullable("provider")?.let(::provider),
            thinkOff = flags(json.getValue("thinkOff")),
            ultracode = flags(json.getValue("ultracode")).mapKeys { provider(it.key) },
            fast = flags(json.getValue("fast")),
            noDataCollection = flags(json.getValue("noDataCollection")).mapKeys { provider(it.key) },
        )
    }

    private fun switchId(code: String) = PickerSwitchId.entries.first { it.name.equals(code, ignoreCase = true) }

    private fun JsonObject.memoryAt(key: String = "memory") = memory(getValue(key))

    private fun picked(element: JsonElement): Picked? =
        (element as? JsonObject)?.let { Picked(selection(it.getValue("asked")), it.memoryAt()) }

    private fun kind(code: String) = PickerTargetKind.entries.first { it.code == code }

    private fun model(id: String) = companies.flatMap { it.models }.first { it.id == id }

    private fun followed(case: JsonObject) = case.selectionAt("conversation")?.let { Followed(it, companies) }

    @Test
    fun `the texts are the ones of the web`() {
        val constants =
            mapOf(
                "dialog" to PickerTexts.DIALOG,
                "close" to PickerTexts.CLOSE,
                "conversation" to PickerTexts.CONVERSATION,
                "conversationWhen" to PickerTexts.CONVERSATION_WHEN,
                "router" to PickerTexts.ROUTER,
                "routerWhen" to PickerTexts.ROUTER_WHEN,
                "newAgent" to PickerTexts.NEW_AGENT,
                "menu" to PickerTexts.MENU,
                "closeMenu" to PickerTexts.CLOSE_MENU,
                "agentsLoading" to PickerTexts.AGENTS_LOADING,
                "agentsFailed" to PickerTexts.AGENTS_FAILED,
                "retry" to PickerTexts.RETRY,
                "createAgent" to PickerTexts.CREATE_AGENT,
                "saveFailed" to PickerTexts.SAVE_FAILED,
                "followConversation" to PickerTexts.FOLLOW_CONVERSATION,
                "appModel" to PickerTexts.APP_MODEL,
                "ofConversation" to PickerTexts.OF_CONVERSATION,
                "providers" to PickerTexts.PROVIDERS,
                "addProvider" to PickerTexts.ADD_PROVIDER,
                "favorites" to PickerTexts.FAVORITES,
                "noFavorites" to PickerTexts.NO_FAVORITES,
                "connections" to PickerTexts.CONNECTIONS,
                "results" to PickerTexts.RESULTS,
                "search" to PickerTexts.SEARCH,
                "clearSearch" to PickerTexts.CLEAR_SEARCH,
                "noResults" to PickerTexts.NO_RESULTS,
                "effort" to PickerTexts.EFFORT,
                "thinks" to PickerTexts.THINKS,
                "doesNotThink" to PickerTexts.DOES_NOT_THINK,
                "privacy" to PickerTexts.PRIVACY,
                "noEffort" to PickerTexts.NO_EFFORT,
                "unavailable" to PickerTexts.UNAVAILABLE,
                "think" to PickerTexts.THINK,
                "thinkHint" to PickerTexts.THINK_HINT,
                "ultracode" to PickerTexts.ULTRACODE,
                "ultracodeHint" to PickerTexts.ULTRACODE_HINT,
                "noDataCollection" to PickerTexts.NO_DATA_COLLECTION,
                "noDataCollectionHint" to PickerTexts.NO_DATA_COLLECTION_HINT,
                "fast" to PickerTexts.FAST,
                "fastHint" to PickerTexts.FAST_HINT,
            )
        val functions: Map<String, (JsonElement) -> String> =
            mapOf(
                "editAgent" to { arg -> PickerTexts.editAgent(arg.jsonPrimitive.content) },
                "switchAgent" to { arg -> PickerTexts.switchAgent(arg.jsonPrimitive.content) },
                "modelCount" to { arg -> PickerTexts.modelCount(arg.jsonPrimitive.int) },
                "favorite" to { arg -> PickerTexts.favorite(arg.jsonPrimitive.content) },
                "unfavorite" to { arg -> PickerTexts.unfavorite(arg.jsonPrimitive.content) },
                "pinned" to { arg -> PickerTexts.pinned(arg.jsonPrimitive.content) },
                "searchPlaceholder" to { arg -> PickerTexts.searchPlaceholder(arg.jsonPrimitive.int) },
                "follows" to { arg -> PickerTexts.follows(arg.jsonPrimitive.content) },
                "level" to { arg -> PickerTexts.level(arg.jsonPrimitive.content) },
                "alwaysEffort" to { arg -> PickerTexts.alwaysEffort(arg.jsonPrimitive.content) },
            )
        val texts = fixture.getValue("texts").jsonObject
        assertEquals(texts.keys, constants.keys + functions.keys)
        for ((name, value) in constants) assertEquals(name, texts.text(name), value)
        for ((name, run) in functions) {
            for (sample in texts.getValue(name).jsonArray.map { it.jsonObject }) {
                assertEquals(name, sample.text("result"), run(sample.getValue("args").jsonArray.single()))
            }
        }
        assertEquals(
            fixture.getValue("effortLabels").jsonObject.mapValues { it.value.jsonPrimitive.content },
            ModelEffort.entries.associate { it.code to it.label },
        )
    }

    @Test
    fun `a picker asked for before the list arrived says why it is not there yet`() {
        val texts = fixture.getValue("waitingTexts").jsonObject
        assertEquals(texts.text("loading"), modelWaiting(true, false, ModelSelectorStatus.Loading))
        assertEquals(texts.text("loading"), modelWaiting(true, false, ModelSelectorStatus.Idle))
        assertEquals(texts.text("failed"), modelWaiting(true, false, ModelSelectorStatus.Error))
        assertNull(modelWaiting(true, true, ModelSelectorStatus.Ready))
        assertNull(modelWaiting(false, false, ModelSelectorStatus.Loading))
        assertNull(modelWaiting(true, false, ModelSelectorStatus.Off))
    }

    @Test
    fun `the title and what each target may choose`() {
        for (case in cases("title")) {
            val json = case.getValue("target").jsonObject
            val target = PickerTarget(kind(json.text("kind")), json.text("name"), json.text("icon"), json.nullable("origin"))
            assertEquals(json.toString(), case.text("result"), pickerTitle(target))
        }
        for (case in cases("agentKind")) {
            val agent = PersonAgentKind.entries.first { it.code == case.text("kind") }
            assertEquals(case.text("result"), agent.pickerKind.code)
        }
        for (case in cases("allowed")) {
            val allowed = allowedCompanies(companies, kind(case.text("kind")), case.getValue("providers").strings().map(::provider))
            val expected =
                case.getValue("result").jsonArray.map { company ->
                    val json = company.jsonObject
                    json.text("id") to
                        json.getValue("models").jsonArray.map {
                            it.jsonObject.text("id") to it.jsonObject.getValue("providers").strings()
                        }
                }
            val actual =
                allowed.map { company ->
                    company.id to company.models.map { model -> model.id to model.connections.map { it.provider.code } }
                }
            assertEquals(case.toString(), expected, actual)
        }
    }

    @Test
    fun `what goes in the request and what each tap changes`() {
        for (case in cases("findChoice")) {
            val found = findChoice(companies, selection(case.getValue("asked")))
            val expected = case.present("result")?.jsonObject
            assertEquals(
                case.toString(),
                expected?.let { listOf(it.text("company"), it.text("model"), it.text("connection")) },
                found?.let { listOf(it.company.id, it.model.id, it.connection.name) },
            )
        }
        for (case in cases("sent")) {
            val sent = sentSelection(selection(case.getValue("asked")), companies, case.memoryAt())
            assertEquals(case.toString(), selection(case.getValue("result")), sent)
        }
        for (case in cases("chooseEntry")) {
            val result = chooseEntry(case.selectionAt("asked"), model(case.text("model")), companies, case.memoryAt())
            assertEquals(case.toString(), picked(case.getValue("result")), result)
        }
        for (case in cases("chooseConnection")) {
            val asked = selection(case.getValue("asked"))
            val connection =
                requireNotNull(findChoice(companies, asked)).model.connections.first { it.provider.code == case.text("provider") }
            val result = chooseConnection(asked, connection, companies, case.memoryAt())
            assertEquals(case.toString(), picked(case.getValue("result")), result)
        }
        for (case in cases("chooseLevel")) {
            val result = chooseLevel(selection(case.getValue("asked")), effort(case.text("effort")), case.memoryAt())
            assertEquals(case.toString(), picked(case.getValue("result")), result)
        }
        for (case in cases("chooseThinking")) {
            val on = case.getValue("on").jsonPrimitive.boolean
            val result = chooseThinking(selection(case.getValue("asked")), case.text("model"), on, case.memoryAt())
            assertEquals(case.toString(), picked(case.getValue("result")), result)
        }
        for (case in cases("chooseSwitch")) {
            val id = switchId(case.text("id"))
            val on = case.getValue("on").jsonPrimitive.boolean
            val result = chooseSwitch(selection(case.getValue("asked")), id, on, case.memoryAt())
            assertEquals(case.toString(), picked(case.getValue("result")), result)
        }
        for (case in cases("storedView")) {
            val view = storedView(case.selectionAt("stored"), companies, case.memoryAt())
            val expected = case.getValue("result").jsonObject
            assertEquals(case.toString(), StoredView(expected.selectionAt("asked"), expected.memoryAt()), view)
        }
    }

    @Test
    fun `the effort control, the switches and the line under the title`() {
        for (case in cases("levelText")) {
            assertEquals(case.toString(), case.text("result"), levelText(selection(case.getValue("sent")), companies))
        }
        for (case in cases("effortControl")) {
            val json = case.getValue("result").jsonObject
            val expected =
                when (json.text("kind")) {
                    "text" -> EffortControl.Text(json.text("text"))
                    "think" -> EffortControl.Think(json.getValue("on").jsonPrimitive.boolean)
                    else -> EffortControl.Steps(json.getValue("levels").strings().map(::effort), effort(json.text("chosen")))
                }
            val actual =
                effortControl(kind(case.text("kind")), case.selectionAt("asked"), companies, case.memoryAt(), followed(case))
            assertEquals(case.toString(), expected, actual)
        }
        for (case in cases("switches")) {
            val expected =
                case.getValue("result").jsonArray.map { item ->
                    val json = item.jsonObject
                    listOf(switchId(json.text("id")).name, json.text("label"), json.text("hint"), json.text("on"))
                }
            val actual =
                pickerSwitches(kind(case.text("kind")), case.selectionAt("asked"), companies)
                    .map { listOf(it.id.name, it.label, it.hint, it.on.toString()) }
            assertEquals(case.toString(), expected, actual)
        }
        for (case in cases("subtitle")) {
            val json = case.getValue("result").jsonObject
            val expected = PickerSubtitle(json.nullable("company"), json.text("name"), json.nullable("note"))
            val actual = pickerSubtitle(kind(case.text("kind")), case.selectionAt("asked"), companies, followed(case))
            assertEquals(case.toString(), expected, actual)
        }
    }

    @Test
    fun `the tabs and the search, in the order of the web`() {
        for (case in cases("blocks")) {
            val blocks = modelBlocks(companies, case.getValue("favorites").strings())
            val expected =
                case.getValue("result").jsonArray.map { block ->
                    val json = block.jsonObject
                    val rows = json.getValue("rows").jsonArray.map { it.jsonObject }
                    listOf(
                        json.text("id"),
                        json.text("name"),
                        json.text("count"),
                        rows.map { it.text("id") to it.getValue("connections").strings() },
                    )
                }
            val actual =
                blocks.map { block ->
                    val rows = block.rows.map { row -> row.model.id to row.model.connections.map { it.provider.code } }
                    listOf(block.id, block.name, block.count.toString(), rows)
                }
            assertEquals(case.toString(), expected, actual)
        }
        for (case in cases("openingBlock")) {
            val blocks = modelBlocks(companies, case.getValue("favorites").strings())
            val asked = case.selectionAt("asked")
            val marked = blocks.filter { block -> block.rows.any { isChosen(it.model, asked) } }.map { it.id }
            assertEquals(case.toString(), case.getValue("marked").strings(), marked)
            assertEquals(case.toString(), case.text("result"), openingBlock(blocks, asked))
        }
        for (case in cases("search")) {
            val favorites = case.getValue("favorites").strings()
            val tab = modelBlocks(companies, favorites).single { it.id == case.text("tab") }
            val found = searchModels(tab.rows, favorites, case.text("query"))
            assertEquals(case.toString(), case.getValue("result").strings(), found.map { it.model.id })
        }
        val limit = fixture.getValue("searchLimit").jsonObject
        val many =
            limit.getValue("companies").jsonArray.map {
                BraidJson.decodeFromJsonElement(ModelCompanyDto.serializer(), it).toDomain()
            }
        val rows = modelBlocks(many, emptyList())[1].rows
        assertEquals(limit.getValue("result").strings(), searchModels(rows, emptyList(), limit.text("query")).map { it.model.id })
    }

    @Test
    fun `the favorites are toggled and read from the device like the web`() {
        for (case in cases("toggleFavorite")) {
            val next = toggleFavoriteId(case.getValue("favorites").strings(), case.text("id"))
            assertEquals(case.toString(), case.getValue("result").strings(), next)
        }
        for (case in cases("storedFavorites")) {
            assertEquals(case.toString(), case.getValue("result").strings(), decodeFavorites(case.nullable("raw")))
        }
    }

    @Test
    fun `each provider and company has the logo of the web, and the drawings are up to date`() {
        for (case in cases("marks")) {
            assertEquals(case.toString(), case.text("company"), companyMarkId(case.text("id"), BRAND_ART.keys))
            assertEquals(case.toString(), case.text("provider"), providerMarkId(case.text("id"), BRAND_ART.keys))
        }
        // Os desenhos do web mudaram: rode `pnpm --filter @repo/mobile run generate:marks`.
        assertEquals(fixture.text("marksSource"), MARKS_SOURCE)
        for (icon in listOf("conversation", "router", "bot", "code", "apple")) assertTrue(icon, icon in AGENT_ICONS)
    }
}
