package app.braid.mobile.domain.agents

import app.braid.mobile.core.designsystem.AGENT_ICONS
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agents.AvailableSkillsDto
import app.braid.mobile.data.agents.PersonAgentsDto
import app.braid.mobile.data.agents.SkillInstallationDto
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
import kotlinx.serialization.json.contentOrNull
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

    private fun JsonObject.objects(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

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
            skills = requireNotNull(json.list("skills")),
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
                "featuresTitle" to AgentTexts.FEATURES_TITLE,
                "featuresHint" to AgentTexts.FEATURES_HINT,
                "closeFeatures" to AgentTexts.CLOSE_FEATURES,
                "ownSkills" to AgentTexts.OWN_SKILLS,
                "appSkills" to AgentTexts.APP_SKILLS,
                "tags" to AgentTexts.TAGS,
                "searchFeatures" to AgentTexts.SEARCH_FEATURES,
                "clearSearch" to AgentTexts.CLEAR_SEARCH,
                "noResultsHint" to AgentTexts.NO_RESULTS_HINT,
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
                "instructionsTitle" to AgentTexts.INSTRUCTIONS_TITLE,
                "instructionsHint" to AgentTexts.INSTRUCTIONS_HINT,
                "openAgentFile" to AgentTexts.OPEN_AGENT_FILE,
                "filesLoading" to AgentTexts.FILES_LOADING,
                "filesFailed" to AgentTexts.FILES_FAILED,
                "agentFileHint" to AgentTexts.AGENT_FILE_HINT,
                "skillFileHint" to AgentTexts.SKILL_FILE_HINT,
                "rawFiles" to AgentTexts.RAW_FILES,
                "renderedFiles" to AgentTexts.RENDERED_FILES,
                "installSkill" to AgentTexts.INSTALL_SKILL,
                "installTitle" to AgentTexts.INSTALL_TITLE,
                "installClose" to AgentTexts.INSTALL_CLOSE,
                "installHelp" to AgentTexts.INSTALL_HELP,
                "skillSource" to AgentTexts.SKILL_SOURCE,
                "skillSourcePlaceholder" to AgentTexts.SKILL_SOURCE_PLACEHOLDER,
                "searchSkills" to AgentTexts.SEARCH_SKILLS,
                "searchingSkills" to AgentTexts.SEARCHING_SKILLS,
                "skillExamples" to AgentTexts.SKILL_EXAMPLES,
                "installedSkills" to AgentTexts.INSTALLED_SKILLS,
                "readSkill" to AgentTexts.READ_SKILL,
                "install" to AgentTexts.INSTALL,
                "installing" to AgentTexts.INSTALLING,
                "updateSkill" to AgentTexts.UPDATE_SKILL,
                "skillInstalled" to AgentTexts.SKILL_INSTALLED,
                "skillFromApp" to AgentTexts.SKILL_FROM_APP,
                "skillNeedsComputer" to AgentTexts.SKILL_NEEDS_COMPUTER,
                "skillOnlyWhenAsked" to AgentTexts.SKILL_ONLY_WHEN_ASKED,
                "skillFailed" to AgentTexts.SKILL_FAILED,
                "createSkill" to AgentTexts.CREATE_SKILL,
                "editSkill" to AgentTexts.EDIT_SKILL,
                "editSkillHelp" to AgentTexts.EDIT_SKILL_HELP,
                "createdSkill" to AgentTexts.CREATED_SKILL,
                "skillNamePlaceholder" to AgentTexts.SKILL_NAME_PLACEHOLDER,
                "skillDescription" to AgentTexts.SKILL_DESCRIPTION,
                "skillDescriptionHelp" to AgentTexts.SKILL_DESCRIPTION_HELP,
                "skillDescriptionPlaceholder" to AgentTexts.SKILL_DESCRIPTION_PLACEHOLDER,
                "skillInstructions" to AgentTexts.SKILL_INSTRUCTIONS,
                "skillInstructionsHelp" to AgentTexts.SKILL_INSTRUCTIONS_HELP,
                "skillInstructionsPlaceholder" to AgentTexts.SKILL_INSTRUCTIONS_PLACEHOLDER,
                "readySkill" to AgentTexts.READY_SKILL,
                "backToSkill" to AgentTexts.BACK_TO_SKILL,
                "skillOpenFailed" to AgentTexts.SKILL_OPEN_FAILED,
                "removeSkill" to AgentTexts.REMOVE_SKILL,
                "removeSkillNote" to AgentTexts.REMOVE_SKILL_WARNING,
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
                "results" to { args -> AgentTexts.results(args[0]) },
                "noResults" to { args -> AgentTexts.noResults(args[0]) },
                "programLimit" to { args -> AgentTexts.programLimit(args[0]) },
                "readSkillFiles" to { args -> AgentTexts.readSkillFiles(args[0]) },
                "availableSkills" to { args -> AgentTexts.availableSkills(args[0]) },
                "readSkillLabel" to { args -> AgentTexts.readSkillLabel(args[0]) },
                "installLabel" to { args -> AgentTexts.installLabel(args[0]) },
                "updateSkillLabel" to { args -> AgentTexts.updateSkillLabel(args[0]) },
                "installedOn" to { args -> AgentTexts.installedOn(args[0]) },
                "installedOff" to { args -> AgentTexts.installedOff(args[0]) },
                "updated" to { args -> AgentTexts.updated(args[0]) },
                "skippedFiles" to { args -> AgentTexts.skippedFiles(args[0]) },
                "removeSkillLabel" to { args -> AgentTexts.removeSkillLabel(args[0]) },
                "removeSkillTitle" to { args -> AgentTexts.removeSkillTitle(args[0]) },
                "skillRemoved" to { args -> AgentTexts.skillRemoved(args[0]) },
                "editSkillLabel" to { args -> AgentTexts.editSkillLabel(args[0]) },
                "skillTaken" to { args -> AgentTexts.skillTaken(args[0]) },
                "skillCreated" to { args -> AgentTexts.skillCreated(args[0]) },
                "skillEdited" to { args -> AgentTexts.skillEdited(args[0]) },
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
    fun `permissions, icons, explanations, refusals and limits are the ones of the web`() {
        assertEquals(
            cases("permissions").map { listOf(it.text("id"), it.text("label"), it.text("hint")) to it.list("features")?.toSet() },
            AgentPermission.entries.map { listOf(it.code, it.label, it.hint) to it.features },
        )
        assertEquals(fixture.list("optInFeatures")?.toSet(), OPT_IN_FEATURES)
        assertEquals(fixture.list("permissionOnlyFeatures")?.toSet(), PERMISSION_ONLY_FEATURES)
        assertEquals(fixture.list("accessLevels"), AgentAccess.entries.map { it.code })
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
            cases("features").map {
                listOf(
                    it.text("id"),
                    it.text("group"),
                    it.text("from"),
                    it.text("label"),
                    it.text("hint"),
                    it.list("tags"),
                    condition(it)?.code,
                )
            },
            AGENT_FEATURES.map { listOf(it.id, it.group.code, it.from.code, it.label, it.hint, it.tags, it.condition?.code) },
        )
        assertEquals(fixture.strings("featureConditions"), FeatureCondition.entries.associate { it.code to it.label })
        assertEquals(
            cases("featureGroupTexts").map { it.text("group") to it.text("label") },
            FeatureGroup.entries.map { it.code to it.label },
        )
        assertEquals(
            cases("featureTabs").map { listOf(it.text("tab"), it.text("title"), it.text("hint"), it.list("groups")) },
            FeatureTab.entries.map { tab -> listOf(tab.code, tab.title, tab.hint, tab.groups.map { it.code }) },
        )
        assertEquals(fixture.list("suggestedPrograms"), SUGGESTED_PROGRAMS)
        assertEquals(fixture.getValue("maxPrograms").jsonPrimitive.int, MAX_PROGRAMS)
        for (case in cases("programNames")) {
            assertEquals(case.text("name"), case.getValue("valid").jsonPrimitive.boolean, isProgramName(case.text("name")))
        }
    }

    private fun condition(json: JsonObject): FeatureCondition? {
        val code = json.present("condition")?.jsonPrimitive?.content ?: return null
        return FeatureCondition.entries.first { it.code == code }
    }

    private fun item(json: JsonObject) =
        FeatureItem(
            id = json.text("id"),
            label = json.text("label"),
            hint = json.text("hint"),
            on = json.getValue("on").jsonPrimitive.boolean,
            installed = json.getValue("installed").jsonPrimitive.boolean,
            created = json.present("created")?.jsonPrimitive?.boolean ?: false,
            tags = json.list("tags").orEmpty(),
            condition = condition(json),
        )

    /** Liga ou desliga os interruptores que [matches] escolhe, como a ficha faz. */
    private fun turn(
        from: AgentDraft,
        on: Boolean,
        matches: (FeatureGroup, String) -> Boolean,
    ) = withItems(from, featureGroups(from, person.skills).flatMap { state -> state.items.filter { matches(state.group, it.id) } }, on)

    @Test
    fun `installing a skill does and says the same as on the web`() {
        assertEquals(fixture.list("skillSources"), SKILL_SOURCES)
        assertEquals(fixture.getValue("maxSkillSource").jsonPrimitive.int, MAX_SKILL_SOURCE)
        assertEquals(
            cases("skillActions").associate {
                it.text("state") to SkillAction(it.text("text"), it.getValue("installs").jsonPrimitive.boolean)
            },
            SkillState.entries.associate { it.code to skillAction(it) },
        )
        val available = BraidJson.decodeFromJsonElement(AvailableSkillsDto.serializer(), Fixtures.json("skills-available")).toDomain()
        assertEquals(
            cases("skillCases").map { it.text("path") to it.list("warnings") },
            available.skills.map { it.path to skillWarnings(it) },
        )
        for (case in cases("installCases")) {
            val before = SkillState.entries.first { it.code == case.text("before") }
            val installation =
                BraidJson.decodeFromJsonElement(SkillInstallationDto.serializer(), case.getValue("installation")).toDomain()
            val from = draft(case.getValue("draft"))
            assertEquals(draft(case.getValue("result")), withInstalled(from, installation, before))
            assertEquals(case.text("notice"), installNotice(from.access, installation, before))
        }
        assertEquals(fixture.strings("skillErrorMessages"), SKILL_ERRORS)
        for (case in cases("skillErrors")) assertEquals(case.text("text"), skillErrorText(case.text("code")))
    }

    private fun skillText(value: JsonElement) =
        value.jsonObject.let { SkillText(it.text("name"), it.text("description"), it.text("instructions")) }

    private fun Map<SkillTextField, String>.byCode() = mapKeys { (field, _) -> field.code }

    @Test
    fun `a skill the person writes is checked, kept and turned into a file as on the web`() {
        assertEquals(fixture.list("appSkillNames"), APP_SKILL_NAMES)
        assertEquals(fixture.list("skillTextFields"), (SkillTextField.entries - SkillTextField.Form).map { it.code })
        val limits = fixture.getValue("skillLimits").jsonObject
        assertEquals(limits.getValue("name").jsonPrimitive.int, MAX_SKILL_NAME)
        assertEquals(limits.getValue("description").jsonPrimitive.int, MAX_SKILL_DESCRIPTION)
        assertEquals(limits.getValue("instructions").jsonPrimitive.int, MAX_SKILL_INSTRUCTIONS)
        for (case in cases("skillNames")) assertEquals(case.text("raw"), case.text("name"), skillName(case.text("raw")))
        for (case in cases("skillTexts")) {
            val input = skillText(case.getValue("input"))
            val text = skillText(input)
            assertEquals(skillText(case.getValue("text")), text)
            assertEquals(case.text("file"), skillFileText(text))
            assertEquals(case.strings("problems"), skillTextProblems(text).byCode())
            assertEquals(case.strings("errors"), skillTextErrors(input, null, person.skills).byCode())
            assertEquals(case.strings("ownErrors"), skillTextErrors(input, "sk-diario", person.skills).byCode())
            val skill = person.skills.first().copy(name = text.name, description = text.description)
            assertEquals(skillText(case.getValue("written")), writtenText(skill, listOf(ReadableFile(SKILL_MAIN_FILE, case.text("file")))))
        }
        for (case in cases("skillRefusals")) {
            assertEquals(case.text("code"), case.strings("result"), skillTextRefusal(case.text("code"), case.text("name")).byCode())
        }
    }

    @Test
    fun `turning features and programs on and off does the same as on the web`() {
        for (case in cases("limitCases")) {
            val from = draft(case.getValue("draft"))
            assertEquals(
                case.getValue("groups").jsonArray.map { it.jsonObject }.map { group ->
                    Triple(group.text("group"), group.text("count"), group.getValue("items").jsonArray.map { item(it.jsonObject) })
                },
                featureGroups(from, person.skills).map { Triple(it.group.code, it.count, it.items) },
            )
            assertEquals(
                case
                    .getValue("tabs")
                    .jsonArray
                    .map { it.jsonObject }
                    .map {
                        listOf(
                            it.text("tab"),
                            it.list("groups"),
                            it.getValue("on").jsonPrimitive.int,
                            it.text("count"),
                            it.list("tags"),
                        )
                    },
                featureTabs(from, person.skills).map { state ->
                    listOf(state.tab.code, state.groups.map { it.group.code }, state.on, state.count, state.tags)
                },
            )
            assertEquals(case.getValue("showsPrograms").jsonPrimitive.boolean, showsPrograms(from))
            assertEquals(case.nullable("programError"), programError(from))
            assertEquals(draft(case.getValue("withTypedProgram")), withTypedProgram(from))
            assertEquals(draft(case.getValue("withoutProjects")), turn(from, false) { _, id -> id == "app.projects" })
            assertEquals(draft(case.getValue("withProjects")), turn(from, true) { _, id -> id == "app.projects" })
            assertEquals(draft(case.getValue("allSkills")), turn(from, true) { group, _ -> group in FeatureTab.Skills.groups })
            assertEquals(draft(case.getValue("noSkills")), turn(from, false) { group, _ -> group in FeatureTab.Skills.groups })
            assertEquals(draft(case.getValue("onlyInstalled")), turn(from, true) { _, id -> id == "sk-receitas" })
            assertEquals(draft(case.getValue("anyProgram")), withAnyProgram(from, true))
            assertEquals(draft(case.getValue("chosenPrograms")), withAnyProgram(from, false))
            assertEquals(draft(case.getValue("withGit")), withProgram(from, "git", true))
            assertEquals(draft(case.getValue("withoutGit")), withProgram(from, "git", false))
            assertEquals(case.list("permissions"), permissionsOf(from).map { it.code })
            val byPermission = case.getValue("withPermission").jsonObject
            for (permission in AgentPermission.entries) {
                val turned = byPermission.getValue(permission.code).jsonObject
                assertEquals(permission.code, draft(turned.getValue("on")), withPermission(from, permission, on = true))
                assertEquals(permission.code, draft(turned.getValue("off")), withPermission(from, permission, on = false))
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
    fun `a tag and a search find the same as on the web`() {
        for (case in cases("findCases")) {
            val tabs = featureTabs(draft(case.getValue("draft")), person.skills)
            for (sample in case.objects("tags")) {
                val tag = sample.text("tag")
                assertEquals(
                    tag,
                    sample.objects("groups").map { Triple(it.text("group"), it.text("count"), it.list("ids")) },
                    taggedGroups(tabs.first { it.tab.code == sample.text("tab") }.groups, tag).map { state ->
                        Triple(state.group.code, state.count, state.items.map { it.id })
                    },
                )
            }
            for (sample in case.objects("searches")) {
                val query = sample.text("query")
                assertEquals(query, sample.getValue("searching").jsonPrimitive.boolean, isSearching(query))
                assertEquals(
                    query,
                    sample.objects("matches").map { it.text("tab") to it.list("ids") },
                    searchFeatures(tabs, query).map { found -> found.tab.code to found.items.map { it.id } },
                )
            }
        }
    }

    @Test
    fun `a link opens the file it cites from the folder of the one that cites it, as on the web`() {
        for (case in cases("linkedFiles")) {
            val paths = case.getValue("paths").jsonArray.map { it.jsonPrimitive.content }
            val (from, href) = case.text("from") to case.text("href")
            assertEquals("$from -> $href", case.getValue("result").jsonPrimitive.contentOrNull, linkedFile(paths, from, href))
        }
        for (case in cases("markdownFiles")) {
            assertEquals(case.text("path"), case.getValue("markdown").jsonPrimitive.boolean, isMarkdownFile(case.text("path")))
        }
    }

    @Test
    fun `the agent file ends with what the form says, as on the web`() {
        for (case in cases("agentFiles")) {
            assertEquals(case.text("result"), agentFileText(case.text("base"), case.text("name"), case.text("how")))
        }
    }

    @Test
    fun `a long file is cut into pieces without losing any line`() {
        val text = (1..95).joinToString("\n") { if (it % 10 == 0) "" else "linha $it" } + "\n"
        assertEquals(3, textPieces(text).size)
        assertEquals(text, textPieces(text).joinToString("\n"))
        assertEquals(listOf(""), textPieces(""))
        assertEquals("x".repeat(5000), textPieces("x".repeat(5000)).joinToString("").replace("\n", ""))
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
