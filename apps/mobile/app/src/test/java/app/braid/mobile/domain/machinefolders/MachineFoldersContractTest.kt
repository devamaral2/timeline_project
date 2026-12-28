package app.braid.mobile.domain.machinefolders

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.machinefolders.MACHINE_FOLDERS_READ_TIMEOUT
import app.braid.mobile.data.machinefolders.MachineFoldersBodyDto
import app.braid.mobile.data.machinefolders.MachineFoldersDto
import app.braid.mobile.data.machinefolders.OpenMachineFolderBodyDto
import app.braid.mobile.data.machinefolders.OpenedMachineFolderDto
import app.braid.mobile.data.machinefolders.toDomain
import app.braid.mobile.data.machines.MachinesDto
import app.braid.mobile.data.machines.toDomain
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private const val TEXTS = "machine-folders-texts"
private const val RULES = "machine-folders-rules"
private const val LIMITS = "machine-folders-limits"

/** O contrato e a tela do web: os DTOs abrem as respostas, e os textos e as regras dizem o mesmo que as funções do web. */
class MachineFoldersContractTest {
    private fun listing(name: String) = BraidJson.decodeFromString<MachineFoldersDto>(Fixtures.text(name)).toDomain()

    @Test
    fun `the listings open, with the repository mark and the linked project of every folder`() {
        val home = listing("machine-folders-home")
        assertEquals("", home.path)
        assertEquals(listOf("Documentos", "projetos"), home.folders.map { it.name })
        assertFalse(home.truncated)

        val projects = listing("machine-folders-projects")
        assertEquals(listOf(true, true, false), projects.folders.map { it.repository })
        assertEquals(listOf(null, "Site", null), projects.folders.map { it.project?.name })
        assertEquals("project-site", projects.folders[1].project?.id)
        assertEquals("Repositório git · Projeto Site", folderFacts(projects.folders[1]))

        val repository = listing("machine-folders-repository")
        assertTrue(repository.repository)
        assertNull(repository.project)

        val linked = listing("machine-folders-linked")
        assertEquals("Site", linked.project?.name)
        assertTrue(listing("machine-folders-truncated").truncated)
        assertTrue(listing("machine-folders-leaf").folders.isEmpty())
    }

    @Test
    fun `an opened folder says whether the project was born now`() {
        val born = BraidJson.decodeFromString<OpenedMachineFolderDto>(Fixtures.text("machine-folder-opened")).toDomain()
        val existing = BraidJson.decodeFromString<OpenedMachineFolderDto>(Fixtures.text("machine-folder-opened-existing")).toDomain()

        assertTrue(born.created)
        assertEquals("timeline_project", born.project.name)
        assertFalse(existing.created)
        assertEquals("Site", existing.project.name)
    }

    @Test
    fun `the bodies sent are the closed bodies of the contract, with the home folder as an empty path and replace only when true`() {
        val inputs = Fixtures.json("machine-folders-inputs").jsonObject

        fun sample(
            key: String,
            index: Int,
            name: String,
        ) = inputs
            .getValue(key)
            .jsonArray[index]
            .jsonObject
            .getValue(name)
            .jsonPrimitive.content

        fun list(index: Int) =
            BraidJson.encodeToString(MachineFoldersBodyDto.serializer(), MachineFoldersBodyDto(sample("list", index, "path")))

        fun open(
            index: Int,
            replace: Boolean?,
        ) = BraidJson.encodeToString(
            OpenMachineFolderBodyDto.serializer(),
            OpenMachineFolderBodyDto(sample("open", index, "path"), sample("open", index, "name"), replace),
        )

        assertEquals("""{"path":""}""", list(0))
        assertEquals("""{"path":"projetos/braid"}""", list(1))
        assertEquals("""{"path":"projetos/braid","name":"braid"}""", open(0, replace = null))
        assertEquals("""{"path":"projetos/site-novo","name":"Site","replace":true}""", open(1, replace = true))
    }

    @Test
    fun `the computers of the screen open, and the first online one is where it starts`() {
        val machines = BraidJson.decodeFromString<MachinesDto>(Fixtures.text("machine-folders-machines")).toDomain().machines

        assertEquals(listOf("antigo", "mesa-linux", "notebook"), machines.map { it.name })
        assertEquals("mesa-linux", firstOnline(machines)?.name)
        assertNull(firstOnline(machines.filterNot { it.online }))
    }

    @Test
    fun `every text of the web screen is said the same way`() {
        val plain =
            Fixtures
                .json(TEXTS)
                .jsonObject
                .getValue("plain")
                .jsonObject
                .mapValues { it.value.jsonPrimitive.content }

        assertEquals(
            plain,
            mapOf(
                "eyebrow" to FolderTexts.EYEBROW,
                "title" to FolderTexts.TITLE,
                "settingsHint" to FolderTexts.SETTINGS_HINT,
                "intro" to FolderTexts.INTRO,
                "loadingMachines" to FolderTexts.LOADING_MACHINES,
                "machinesFailed" to FolderTexts.MACHINES_FAILED,
                "noMachines" to FolderTexts.NO_MACHINES,
                "allOffline" to FolderTexts.ALL_OFFLINE,
                "retry" to FolderTexts.RETRY,
                "signInAgain" to FolderTexts.SIGN_IN_AGAIN,
                "sessionExpired" to FolderTexts.SESSION_EXPIRED,
                "machines" to FolderTexts.MACHINES,
                "online" to FolderTexts.ONLINE,
                "folders" to FolderTexts.FOLDERS,
                "home" to FolderTexts.HOME,
                "path" to FolderTexts.PATH,
                "loading" to FolderTexts.LOADING,
                "empty" to FolderTexts.EMPTY,
                "repository" to FolderTexts.REPOSITORY,
                "open" to FolderTexts.OPEN,
                "opening" to FolderTexts.OPENING,
                "openHint" to FolderTexts.OPEN_HINT,
                "name" to FolderTexts.NAME,
                "nameInvalid" to FolderTexts.NAME_INVALID,
                "seeProject" to FolderTexts.SEE_PROJECT,
                "replaceNote" to FolderTexts.REPLACE_WARNING,
                "replace" to FolderTexts.REPLACE,
                "cancel" to FolderTexts.CANCEL,
                "failed" to FolderTexts.FAILED,
                "gone" to FolderTexts.GONE,
            ),
        )
    }

    @Test
    fun `every sentence with a name in it is said the same way`() {
        fun same(
            function: String,
            say: (FixtureCase) -> String,
        ) = fixtureCases(TEXTS, function).forEach { assertEquals(it.toString(), it.resultString, say(it)) }

        same("offline") { FolderTexts.offline(it.string(0)) }
        same("truncated") { FolderTexts.truncated(it.int(0)) }
        same("linked") { FolderTexts.linked(it.string(0)) }
        same("enter") { FolderTexts.enter(it.string(0)) }
        same("already") { FolderTexts.already(it.string(0)) }
        same("opened") { FolderTexts.opened(it.string(0), it.string(1)) }
        same("replaceTitle") { FolderTexts.replaceTitle(it.string(0)) }
    }

    @Test
    fun `the refusals have the codes and the texts of the contract`() {
        val limits = Fixtures.json(LIMITS).jsonObject
        val codes = limits.getValue("codes").jsonArray.map { it.jsonPrimitive.content }
        val messages = limits.getValue("messages").jsonObject.mapValues { it.value.jsonPrimitive.content }

        assertEquals(messages, FolderTexts.ERROR_MESSAGES)
        assertEquals(codes.toSet(), FolderTexts.ERROR_MESSAGES.keys)
        // O corpo de cada recusa, como a API o manda, diz o mesmo texto.
        codes.forEach { code ->
            val body = Fixtures.json("machine-folder-refusal-${code.replace('_', '-')}").jsonObject
            assertEquals(code, body.getValue("code").jsonPrimitive.content)
            assertEquals(FolderTexts.ERROR_MESSAGES[code], body.getValue("error").jsonPrimitive.content)
        }
    }

    @Test
    fun `the wait of the app is longer than the two waits of the API when it opens a folder`() {
        val limits = Fixtures.json(LIMITS).jsonObject
        val wait = limits.getValue("waitSeconds").jsonPrimitive.int

        assertEquals(wait, MACHINE_FOLDERS_WAIT_SECONDS)
        // Abrir são duas esperas seguidas na API: conferir a pasta e ligar o projeto.
        assertTrue(MACHINE_FOLDERS_READ_TIMEOUT.seconds > 2 * wait)
    }

    @Test
    fun `the back of the project details opened from this screen names it`() {
        val back =
            Fixtures
                .json(LIMITS)
                .jsonObject
                .getValue("projectBack")
                .jsonObject

        assertEquals("/user-1/pastas", back.getValue("href").jsonPrimitive.content)
        assertEquals("Voltar para Abrir pasta", back.getValue("label").jsonPrimitive.content)
    }

    @Test
    fun `the path is built and walked back like the web does`() {
        fixtureCases(
            RULES,
            "folderInside",
        ).forEach { assertEquals(it.toString(), it.resultString, folderInside(it.string(0), it.string(1))) }
        fixtureCases(RULES, "folderCrumbs").forEach { case ->
            val expected =
                case.result.jsonArray.map {
                    it.jsonObject
                        .getValue("name")
                        .jsonPrimitive.content to
                        it.jsonObject
                            .getValue("path")
                            .jsonPrimitive.content
                }
            assertEquals(case.toString(), expected, folderCrumbs(case.string(0)).map { it.name to it.path })
        }
        assertEquals("", folderParent(""))
        assertEquals("", folderParent("projetos"))
        assertEquals("projetos", folderParent("projetos/braid"))
        assertEquals("projetos/braid", folderParent("projetos/braid/apps"))
    }

    @Test
    fun `the suggested name is cut by characters, never by UTF-16 units, and trimmed like the JS`() {
        fixtureCases(
            RULES,
            "suggestedProjectName",
        ).forEach { assertEquals(it.toString(), it.resultString, suggestedProjectName(it.string(0))) }
        fixtureCases(RULES, "projectNameValid").forEach { assertEquals(it.toString(), it.resultBoolean, projectNameValid(it.string(0))) }
    }

    @Test
    fun `the line of a folder says what it is`() {
        fixtureCases(RULES, "folderFacts").forEach { case ->
            val folder = case.args[0].jsonObject
            val project = folder["project"]?.takeUnless { it is JsonNull }?.jsonObject
            val say =
                folderFacts(
                    MachineFolder(
                        name = "x",
                        repository =
                            folder
                                .getValue("repository")
                                .jsonPrimitive.content
                                .toBoolean(),
                        project =
                            project?.let {
                                app.braid.mobile.domain.project.Project(
                                    "p",
                                    it.getValue("name").jsonPrimitive.content,
                                    false,
                                )
                            },
                    ),
                )
            assertEquals(case.toString(), case.resultString, say)
        }
    }

    @Test
    fun `the first online computer is the one the screen starts on`() {
        fixtureCases(RULES, "firstOnline").forEach { case ->
            val machines =
                case.args[0].jsonArray.map {
                    val entry = it.jsonPrimitive.content
                    app.braid.mobile.domain.machines.Machine(
                        id = entry,
                        name = entry.removePrefix("!"),
                        os = "linux",
                        appVersion = "0.4.2",
                        programs = emptyList(),
                        models = emptyList(),
                        online = !entry.startsWith("!"),
                        lastSeenAt = java.time.Instant.EPOCH,
                    )
                }
            assertEquals(case.toString(), case.result.jsonPrimitive.contentOrNull, firstOnline(machines)?.name)
        }
    }

    private fun refused(case: FixtureCase): Throwable {
        val status =
            case.args[0]
                .takeUnless { it is JsonNull }
                ?.jsonPrimitive
                ?.int ?: return IOException("rede")
        val code =
            case.args[1]
                .takeUnless { it is JsonNull }
                ?.jsonPrimitive
                ?.content
        return FolderRefusedException(status, code, HttpExceptionStub)
    }

    private object HttpExceptionStub : Exception()

    @Test
    fun `each refusal says what the contract says, and what is not a refusal says the general text`() {
        fixtureCases(RULES, "folderFailureText").forEach { assertEquals(it.toString(), it.resultString, folderFailureText(refused(it))) }
        fixtureCases(RULES, "needsReplace").forEach { assertEquals(it.toString(), it.resultBoolean, needsReplace(refused(it))) }
    }
}
