package app.braid.mobile.domain.agents

import app.braid.mobile.core.designsystem.AGENT_ICONS
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agents.PersonAgentsDto
import app.braid.mobile.data.agents.toBody
import app.braid.mobile.data.agents.toDomain
import app.braid.mobile.data.requests.ModelOptionsDto
import app.braid.mobile.data.requests.ModelSelectionDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.chat.PickerTargetKind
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
import org.junit.Assert.assertTrue
import org.junit.Test

/** As regras e os textos da tela Agentes e da ficha contra os do web, pelas fixtures `person-agent-rules`. */
class AgentFormFixturesTest {
    private val fixture = Fixtures.json("person-agent-rules").jsonObject
    private val person = BraidJson.decodeFromJsonElement(PersonAgentsDto.serializer(), Fixtures.json("person-agents")).toDomain()
    private val companies =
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

    private fun JsonObject.strings(key: String): Map<String, String> = getValue(key).jsonObject.mapValues { it.value.jsonPrimitive.content }

    private fun JsonObject.list(key: String): List<String>? = present(key)?.jsonArray?.map { it.jsonPrimitive.content }

    private fun selection(element: JsonElement): ModelSelection =
        requireNotNull(BraidJson.decodeFromJsonElement(ModelSelectionDto.serializer(), element).toDomain())

    private fun kind(code: String) = PersonAgentKind.entries.first { it.code == code }

    private fun access(code: String?) = AgentAccess.entries.firstOrNull { it.code == code }

    private fun providers(element: JsonElement) = element.jsonArray.map { ModelProvider(it.jsonPrimitive.content) }

    private fun draft(value: JsonElement): AgentDraft {
        val json = value.jsonObject
        return AgentDraft(
            kind = kind(json.text("kind")),
            origin = json.nullable("origin"),
            name = json.text("name"),
            icon = json.text("icon"),
            whenToUse = json.text("when"),
            how = json.text("how"),
            access = requireNotNull(access(json.text("access"))),
            features = json.list("features"),
            programs = json.list("programs"),
            typedProgram = json.text("typedProgram"),
            model = json.present("model")?.let(::selection),
            modelChanged = json.getValue("modelChanged").jsonPrimitive.boolean,
        )
    }

    private fun template(value: JsonElement): AgentTemplate {
        val json = value.jsonObject
        return AgentTemplate(
            name = json.text("name"),
            icon = json.text("icon"),
            whenToUse = json.text("when"),
            how = json.text("how"),
            access = access(json.nullable("access")),
            origin = json.nullable("origin"),
            kind = json.nullable("kind")?.let(::kind) ?: PersonAgentKind.Receiver,
        )
    }

    @Test
    fun `the texts are the ones of the web`() {
        val constants =
            mapOf(
                "section" to AgentTexts.SECTION,
                "settingsHint" to AgentTexts.SETTINGS_HINT,
                "back" to AgentTexts.BACK,
                "title" to AgentTexts.TITLE,
                "intro" to AgentTexts.INTRO,
                "receiving" to AgentTexts.RECEIVING,
                "behind" to AgentTexts.BEHIND,
                "noReceivers" to AgentTexts.NO_RECEIVERS,
                "create" to AgentTexts.CREATE,
                "changeRowModel" to AgentTexts.CHANGE_ROW_MODEL,
                "edit" to AgentTexts.EDIT,
                "loading" to AgentTexts.LOADING,
                "loadFailed" to AgentTexts.LOAD_FAILED,
                "retry" to AgentTexts.RETRY,
                "newTitle" to AgentTexts.NEW_TITLE,
                "editTitle" to AgentTexts.EDIT_TITLE,
                "submitNew" to AgentTexts.SUBMIT_NEW,
                "submitEdit" to AgentTexts.SUBMIT_EDIT,
                "creating" to AgentTexts.CREATING,
                "saving" to AgentTexts.SAVING,
                "close" to AgentTexts.CLOSE,
                "examples" to AgentTexts.EXAMPLES,
                "name" to AgentTexts.NAME,
                "namePlaceholder" to AgentTexts.NAME_PLACEHOLDER,
                "iconGroup" to AgentTexts.ICON_GROUP,
                "when" to AgentTexts.WHEN,
                "whenHelp" to AgentTexts.WHEN_HELP,
                "whenPlaceholder" to AgentTexts.WHEN_PLACEHOLDER,
                "notChosen" to AgentTexts.NOT_CHOSEN,
                "how" to AgentTexts.HOW,
                "optional" to AgentTexts.OPTIONAL,
                "howPlaceholder" to AgentTexts.HOW_PLACEHOLDER,
                "access" to AgentTexts.ACCESS,
                "allOn" to AgentTexts.ALL_ON,
                "allOff" to AgentTexts.ALL_OFF,
                "turnAllOn" to AgentTexts.TURN_ALL_ON,
                "turnAllOff" to AgentTexts.TURN_ALL_OFF,
                "localClaude" to AgentTexts.LOCAL_CLAUDE,
                "programs" to AgentTexts.PROGRAMS,
                "anyProgram" to AgentTexts.ANY_PROGRAM,
                "chosenPrograms" to AgentTexts.CHOSEN_PROGRAMS,
                "programsHelp" to AgentTexts.PROGRAMS_HELP,
                "noPrograms" to AgentTexts.NO_PROGRAMS,
                "addProgram" to AgentTexts.ADD_PROGRAM,
                "programPlaceholder" to AgentTexts.PROGRAM_PLACEHOLDER,
                "add" to AgentTexts.ADD,
                "programInvalid" to AgentTexts.PROGRAM_INVALID,
                "model" to AgentTexts.MODEL,
                "modelsUnavailable" to AgentTexts.MODELS_UNAVAILABLE,
                "remove" to AgentTexts.REMOVE,
                "confirmRemove" to AgentTexts.CONFIRM_REMOVE,
                "removing" to AgentTexts.REMOVING,
                "cancel" to AgentTexts.CANCEL,
                "saveFailed" to AgentTexts.SAVE_FAILED,
                "removeFailed" to AgentTexts.REMOVE_FAILED,
            )
        val functions: Map<String, (List<String>) -> String> =
            mapOf(
                "editAgent" to { args -> AgentTexts.editAgent(args[0]) },
                "rowLabel" to { args -> AgentTexts.rowLabel(args[0], args[1], args[2], args[3]) },
                "changeIcon" to { args -> AgentTexts.changeIcon(args[0]) },
                "changeModel" to { args -> AgentTexts.changeModel(args[0]) },
                "someOn" to { args -> AgentTexts.someOn(args[0], args[1]) },
                "programLimit" to { args -> AgentTexts.programLimit(args[0]) },
                "removeTitle" to { args -> AgentTexts.removeTitle(args[0]) },
                "created" to { args -> AgentTexts.created(args[0]) },
                "saved" to { args -> AgentTexts.saved(args[0]) },
                "removed" to { args -> AgentTexts.removed(args[0]) },
            )
        val texts = fixture.getValue("texts").jsonObject
        // O Android não tem visitante só de leitura.
        assertEquals(texts.keys - "visitor", constants.keys + functions.keys)
        for ((name, value) in constants) assertEquals(name, texts.text(name), value)
        for ((name, run) in functions) {
            for (sample in texts.getValue(name).jsonArray.map { it.jsonObject }) {
                assertEquals(name, sample.text("result"), run(sample.getValue("args").jsonArray.map { it.jsonPrimitive.content }))
            }
        }
    }

    @Test
    fun `access levels, icons, explanations, refusals and limits are the ones of the web`() {
        assertEquals(
            cases("accessOptions").map { Triple(it.text("access"), it.text("label"), it.text("hint")) },
            AgentAccess.entries.map { Triple(it.code, it.label, it.hint) },
        )
        assertEquals(cases("icons").map { it.text("icon") to it.text("label") }, AGENT_ICON_LABELS.toList())
        for ((icon, _) in AGENT_ICON_LABELS) assertTrue(icon, icon in AGENT_ICONS)
        assertEquals(
            fixture.strings("behindNotes"),
            listOf(PersonAgentKind.Checker, PersonAgentKind.Helper).associate { it.code to behindText(it) },
        )
        assertEquals(
            fixture.strings("behindLimits"),
            listOf(PersonAgentKind.Checker, PersonAgentKind.Helper).associate { it.code to behindLimits(it) },
        )
        assertEquals(fixture.strings("removeNotes"), PersonAgentKind.entries.associate { it.code to removalText(it) })
        assertEquals(fixture.strings("modelRefusals"), MODEL_REFUSALS)
        assertEquals(fixture.strings("errorMessages"), AGENT_ERRORS.mapValues { it.value.second })
        assertEquals(fixture.getValue("reservedNames").jsonArray.map { it.jsonPrimitive.content }, RESERVED_AGENT_NAMES)
        val limits = fixture.getValue("limits").jsonObject
        assertEquals(limits.getValue("name").jsonPrimitive.int, MAX_AGENT_NAME)
        assertEquals(limits.getValue("when").jsonPrimitive.int, MAX_AGENT_WHEN)
        assertEquals(limits.getValue("how").jsonPrimitive.int, MAX_AGENT_HOW)
    }

    @Test
    fun `the features, their groups and the programs are the ones of the web`() {
        assertEquals(
            cases("features").map { listOf(it.text("id"), it.text("group"), it.text("from"), it.text("label"), it.text("hint")) },
            AGENT_FEATURES.map { listOf(it.id, it.group.code, it.from.code, it.label, it.hint) },
        )
        assertEquals(
            cases("featureGroupTexts").map { Triple(it.text("group"), it.text("label"), it.nullable("note")) },
            FeatureGroup.entries.map { Triple(it.code, it.label, it.warning) },
        )
        assertEquals(fixture.list("suggestedPrograms"), SUGGESTED_PROGRAMS)
        assertEquals(fixture.getValue("maxPrograms").jsonPrimitive.int, MAX_PROGRAMS)
        for (case in cases("programNames")) {
            assertEquals(case.text("name"), case.getValue("valid").jsonPrimitive.boolean, isProgramName(case.text("name")))
        }
    }

    @Test
    fun `turning features and programs on and off does the same as on the web`() {
        for (case in cases("limitCases")) {
            val from = draft(case.getValue("draft"))
            assertEquals(
                case.getValue("groups").jsonArray.map { it.jsonObject }.map { group ->
                    Triple(group.text("group"), group.text("count"), group.list("on"))
                },
                featureGroups(from).map { state ->
                    Triple(state.group.code, state.count, state.items.filter { it.on }.map { it.feature.id })
                },
            )
            assertEquals(case.getValue("showsPrograms").jsonPrimitive.boolean, showsPrograms(from))
            assertEquals(case.nullable("programError"), programError(from))
            assertEquals(draft(case.getValue("withTypedProgram")), withTypedProgram(from))
            assertEquals(draft(case.getValue("withoutProjects")), withFeatures(from, listOf("app.projects"), false))
            assertEquals(draft(case.getValue("withProjects")), withFeatures(from, listOf("app.projects"), true))
            assertEquals(draft(case.getValue("anyProgram")), withAnyProgram(from, true))
            assertEquals(draft(case.getValue("chosenPrograms")), withAnyProgram(from, false))
            assertEquals(draft(case.getValue("withGit")), withProgram(from, "git", true))
            assertEquals(draft(case.getValue("withoutGit")), withProgram(from, "git", false))
            for (access in AgentAccess.entries) {
                assertEquals(draft(case.getValue("access").jsonObject.getValue(access.code)), withAccess(from, access))
            }
            assertEquals(
                case
                    .getValue(
                        "programItems",
                    ).jsonArray
                    .map { it.jsonObject }
                    .map { ProgramItem(it.text("name"), it.getValue("on").jsonPrimitive.boolean) },
                programItems(from.programs.orEmpty()),
            )
        }
    }

    @Test
    fun `names are kept and compared as on the web`() {
        for (case in cases("names")) {
            val raw = case.text("raw")
            assertEquals(raw, case.text("name"), personAgentName(raw))
            assertEquals(raw, case.text("key"), personAgentNameKey(raw))
        }
        for (case in cases("limitName")) assertEquals(case.text("result"), limitName(case.text("raw")))
    }

    @Test
    fun `the draft starts, opens and takes a template as on the web`() {
        assertEquals(draft(fixture.getValue("newDraft")), NEW_DRAFT)
        for (case in cases("agentDraft")) {
            val agent = person.agents.first { it.id == case.text("agent") }
            assertEquals(draft(case.getValue("result")), agentDraft(agent))
        }
        for (case in cases("withTemplate")) {
            assertEquals(
                draft(case.getValue("result")),
                withTemplate(draft(case.getValue("draft")), template(case.getValue("template")), providers(case.getValue("providers"))),
            )
        }
    }

    @Test
    fun `what stops a save is the same as on the web`() {
        for (case in cases("draftErrors")) {
            val expected = case.strings("result")
            val errors = draftErrors(draft(case.getValue("draft")), case.nullable("agentId"), person.agents)
            assertEquals(case.toString(), expected, errors.mapKeys { it.key.name.lowercase() })
        }
    }

    @Test
    fun `the body of a new agent and of a change is the same as on the web`() {
        for (case in cases("createInput")) {
            assertEquals(case.getValue("result"), createInput(draft(case.getValue("draft"))).toBody())
        }
        for (case in cases("updateInput")) {
            assertEquals(case.getValue("result"), updateInput(draft(case.getValue("draft"))).toBody())
        }
    }

    @Test
    fun `a refusal of the server lands on the same field as on the web`() {
        for (case in cases("refusal")) {
            val result = case.present("result")?.jsonObject
            assertEquals(
                case.text("code"),
                result?.let { it.text("field") to it.text("text") },
                refusalOf(case.text("code"))?.let { it.field.name.lowercase() to it.text },
            )
        }
    }

    @Test
    fun `the model of a row is said as on the web`() {
        for (case in cases("modelSummary")) {
            val kind = PickerTargetKind.entries.first { it.code == case.text("kind") }
            val result = case.getValue("result").jsonObject
            val expected =
                ModelSummary(
                    name = result.text("name"),
                    via = result.nullable("via"),
                    company = result.nullable("company"),
                    provider = result.nullable("provider")?.let(::ModelProvider),
                )
            assertEquals(case.toString(), expected, modelSummary(kind, case.present("model")?.let(::selection), companies))
        }
    }
}
