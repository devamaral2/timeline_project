package app.braid.mobile.domain.project

import app.braid.mobile.domain.externalrepositories.githubRepositoryFrom
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.fixtureCases
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

private const val TEXTS = "projects-texts"
private const val RULES = "projects-rules"

/** O contrato e a tela do web: os textos, as regras e o que o app manda e lê dizem o mesmo que o web (ADR 0103). */
class ProjectsContractTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        backend.close()
        resetTestMain()
    }

    private fun computersOf(case: FixtureCase): List<ProjectComputer> =
        case.args[0]
            .jsonObject
            .getValue("computers")
            .jsonArray
            .map {
                ProjectComputer(
                    it.jsonObject
                        .getValue("id")
                        .jsonPrimitive.content,
                    it.jsonObject
                        .getValue("name")
                        .jsonPrimitive.content,
                )
            }

    @Test
    fun `every plain text is the one of the web`() {
        val plain =
            Fixtures
                .json(TEXTS)
                .jsonObject
                .getValue("plain")
                .jsonObject
        val expected =
            mapOf(
                "eyebrow" to ProjectsTexts.EYEBROW,
                "title" to ProjectsTexts.TITLE,
                "settingsHint" to ProjectsTexts.SETTINGS_HINT,
                "intro" to ProjectsTexts.INTRO,
                "loading" to ProjectsTexts.LOADING,
                "loadFailed" to ProjectsTexts.LOAD_FAILED,
                "retry" to ProjectsTexts.RETRY,
                "sessionExpired" to ProjectsTexts.SESSION_EXPIRED,
                "signInAgain" to ProjectsTexts.SIGN_IN_AGAIN,
                "list" to ProjectsTexts.LIST,
                "noCode" to ProjectsTexts.NO_CODE,
                "create" to ProjectsTexts.CREATE,
                "name" to ProjectsTexts.NAME,
                "nameInvalid" to ProjectsTexts.NAME_INVALID,
                "nameTaken" to ProjectsTexts.NAME_TAKEN,
                "description" to ProjectsTexts.DESCRIPTION,
                "descriptionPlaceholder" to ProjectsTexts.DESCRIPTION_PLACEHOLDER,
                "code" to ProjectsTexts.CODE,
                "codeGithub" to ProjectsTexts.CODE_GITHUB,
                "codeFolder" to ProjectsTexts.CODE_FOLDER,
                "codeNone" to ProjectsTexts.CODE_NONE,
                "codeNoneHint" to ProjectsTexts.CODE_NONE_HINT,
                "repository" to ProjectsTexts.REPOSITORY,
                "repositoryPlaceholder" to ProjectsTexts.REPOSITORY_PLACEHOLDER,
                "repositoryInvalid" to ProjectsTexts.REPOSITORY_INVALID,
                "repositoryHint" to ProjectsTexts.REPOSITORY_HINT,
                "folderMissing" to ProjectsTexts.FOLDER_MISSING,
                "submit" to ProjectsTexts.SUBMIT,
                "submitting" to ProjectsTexts.SUBMITTING,
                "createFailed" to ProjectsTexts.CREATE_FAILED,
                "linkAgain" to ProjectsTexts.LINK_AGAIN,
                "linking" to ProjectsTexts.LINKING,
                "seeProject" to ProjectsTexts.SEE_PROJECT,
                "codeTitle" to ProjectsTexts.CODE_TITLE,
                "repositoryNone" to ProjectsTexts.REPOSITORY_NONE,
                "repositoryAdd" to ProjectsTexts.REPOSITORY_ADD,
                "repositoryChange" to ProjectsTexts.REPOSITORY_CHANGE,
                "repositoryRemove" to ProjectsTexts.REPOSITORY_REMOVE,
                "repositoryFailed" to ProjectsTexts.REPOSITORY_FAILED,
                "folderNone" to ProjectsTexts.FOLDER_NONE,
                "folderChoose" to ProjectsTexts.FOLDER_CHOOSE,
                "folderChange" to ProjectsTexts.FOLDER_CHANGE,
                "save" to ProjectsTexts.SAVE,
                "saving" to ProjectsTexts.SAVING,
                "cancel" to ProjectsTexts.CANCEL,
            )

        assertEquals(plain.keys, expected.keys)
        expected.forEach { (key, text) -> assertEquals(key, plain.getValue(key).jsonPrimitive.content, text) }
    }

    @Test
    fun `the sentences, the places of the code and the way back say the same as the web`() {
        fixtureCases(TEXTS, "folderOn").forEach { assertEquals("$it", it.resultString, ProjectsTexts.folderOn(it.string(0))) }
        fixtureCases(TEXTS, "folderNotLinked").forEach { assertEquals("$it", it.resultString, ProjectsTexts.folderNotLinked(it.string(0))) }
        fixtureCases(TEXTS, "folderLinked").forEach { assertEquals("$it", it.resultString, ProjectsTexts.folderLinked(it.string(0))) }
        fixtureCases(TEXTS, "repositoryOpen").forEach { assertEquals("$it", it.resultString, ProjectsTexts.repositoryOpen(it.string(0))) }

        val places =
            Fixtures
                .json(TEXTS)
                .jsonObject
                .getValue("codePlaces")
                .jsonArray
                .map { it.jsonObject }
        assertEquals(places.map { it.getValue("place").jsonPrimitive.content }, CodePlace.entries.map { it.name.lowercase() })
        assertEquals(places.map { it.getValue("label").jsonPrimitive.content }, CodePlace.entries.map { it.label })
        assertEquals(
            Fixtures
                .json(TEXTS)
                .jsonObject
                .getValue("projectBack")
                .jsonObject
                .getValue("label")
                .jsonPrimitive.content,
            ProjectsTexts.BACK_TO_PROJECTS,
        )
    }

    @Test
    fun `the rules of the code read the repository and the places as the web does`() {
        fixtureCases(RULES, "githubRepositoryFrom").forEach {
            assertEquals(
                "$it",
                it.result
                    .takeUnless { result ->
                        result is JsonNull
                    }?.jsonPrimitive
                    ?.content,
                githubRepositoryFrom(it.string(0)),
            )
        }
        fixtureCases(RULES, "projectCodeText").forEach {
            assertEquals("$it", it.resultString, projectCodeText(it.nullableRepository(), computersOf(it)))
        }
        fixtureCases(RULES, "projectSummaryLine").forEach {
            assertEquals(
                "$it",
                it.resultString,
                projectSummaryLine(
                    it.args[0]
                        .jsonObject
                        .getValue("description")
                        .jsonPrimitive.content,
                ),
            )
        }
        fixtureCases(RULES, "githubPage").forEach { assertEquals("$it", it.resultString, githubPage(it.string(0))) }
    }

    private fun FixtureCase.nullableRepository(): String? =
        (args[0] as JsonObject)
            .getValue("repository")
            .takeUnless {
                it is JsonNull
            }?.jsonPrimitive
            ?.content

    @Test
    fun `the list of projects opens with the description, the repository and the computers, and the older server still opens`() =
        runTest {
            backend.route("GET", "/api/projects", fixture("projects-list"))

            val summaries = graph.projects().summaries()

            assertEquals(listOf("diario", "Açaí", "agent-skills", "timeline_project"), summaries.map { it.project.name })
            assertEquals("\n  Receitas da casa.\nE as da vó.", summaries[1].description)
            assertEquals("A linha do tempo do Braid.", summaries[3].description)
            assertEquals(listOf(null, null, "ana/agent-skills", "ana/braid"), summaries.map { it.repository })
            assertEquals(listOf(0, 1, 0, 2), summaries.map { it.computers.size })

            backend.route("GET", "/api/projects/project-timeline", fixture("project-detail-older-server"))
            val older = graph.projects().detail("project-timeline", 10, 10)
            assertNull(older.info.repository)
            assertEquals(emptyList<ProjectComputer>(), older.computers)
        }

    @Test
    fun `creating sends only what was filled, in the shapes of the contract`() =
        runTest {
            backend.route("POST", "/api/projects", fixture("projects-created", 201))
            val inputs = Fixtures.json("projects-create-inputs").jsonArray.map { it.jsonObject }

            inputs.forEach { input ->
                graph
                    .projects()
                    .create(
                        input.getValue("name").jsonPrimitive.content,
                        input["description"]?.jsonPrimitive?.content.orEmpty(),
                        input["repository"]?.jsonPrimitive?.content,
                    )
            }

            val sent = backend.requestsTo("POST", "/api/projects").map { it.body.clone().readUtf8() }
            assertEquals(inputs.map { it.toString() }, sent)
        }
}
