package app.braid.mobile.domain.externalrepositories

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.externalrepositories.ChosenRepositoriesDto
import app.braid.mobile.data.externalrepositories.ChosenRepositoryDto
import app.braid.mobile.data.externalrepositories.WritePermissionsDto
import app.braid.mobile.data.externalrepositories.toDomain
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

private const val TEXTS = "external-repositories-texts"

/** O contrato e a tela do web: os DTOs abrem as respostas, e os textos e a regra do `dono/nome` dizem o mesmo. */
class RepositoriesContractTest {
    private val at = Instant.parse("2026-12-26T12:00:00Z")

    private fun chosen(name: String) =
        BraidJson.decodeFromString<ChosenRepositoriesDto>(Fixtures.text(name)).repositories.map { it.toDomain() }

    private fun permissions(name: String) =
        BraidJson.decodeFromString<WritePermissionsDto>(Fixtures.text(name)).permissions.map { it.toDomain() }

    @Test
    fun `the lists and the chosen repository open, with every visibility`() {
        assertEquals(
            listOf(ChosenRepository("ana/app", false, at), ChosenRepository("ana/site", true, at), ChosenRepository("zed/lib", null, at)),
            chosen("external-repositories-mixed"),
        )
        assertEquals(emptyList<ChosenRepository>(), chosen("external-repositories-empty"))
        assertEquals(
            ChosenRepository("ana/blog", null, at),
            BraidJson.decodeFromString<ChosenRepositoryDto>(Fixtures.text("external-repository-chosen-unknown")).toDomain(),
        )
        assertEquals(
            WritePermission(
                service = "github",
                operation = "pull_request.create",
                target = "bia/web",
                action = "Abrir o pull request de uma branch do agente",
                isPublic = true,
                createdAt = at,
                freeLine = true,
            ),
            permissions("external-permissions-mixed")[2],
        )
        assertEquals(emptyList<WritePermission>(), permissions("external-permissions-empty"))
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
                "autonomous" to RepositoryTexts.AUTONOMOUS,
                "intro" to RepositoryTexts.INTRO,
                "advice" to RepositoryTexts.ADVICE,
                "openProviders" to RepositoryTexts.OPEN_PROVIDERS,
                "autonomyFailed" to RepositoryTexts.AUTONOMY_FAILED,
                "autonomyUnknown" to RepositoryTexts.AUTONOMY_UNKNOWN,
                "busy" to RepositoryTexts.BUSY,
                "publicWarning" to RepositoryTexts.PUBLIC_WARNING,
                "unknownWarning" to RepositoryTexts.UNKNOWN_WARNING,
                "confirm" to RepositoryTexts.CONFIRM,
                "cancel" to RepositoryTexts.CANCEL,
                "permissionsTitle" to RepositoryTexts.PERMISSIONS_TITLE,
                "permissionsIntro" to RepositoryTexts.PERMISSIONS_INTRO,
                "permissionsFailed" to RepositoryTexts.PERMISSIONS_FAILED,
                "chosenAction" to RepositoryTexts.CHOSEN_ACTION,
                "publicRow" to RepositoryTexts.PUBLIC_ROW,
                "unknownRow" to RepositoryTexts.UNKNOWN_ROW,
                "stillChosen" to RepositoryTexts.STILL_CHOSEN,
                "remove" to RepositoryTexts.REMOVE,
            ),
        )
    }

    @Test
    fun `every sentence with a name in it is said the same way`() {
        fun same(
            function: String,
            say: (FixtureCase) -> String,
        ) = fixtureCases(TEXTS, function).forEach { assertEquals(it.toString(), it.resultString, say(it)) }

        same("confirmTitle") { RepositoryTexts.confirmTitle(it.string(0)) }
        same("since") { RepositoryTexts.since(it.string(0)) }
        same("removeLabel") { RepositoryTexts.removeLabel(it.string(0), it.string(1)) }
        same("removeFailed") { RepositoryTexts.removeFailed(it.string(0), it.string(1)) }
        same("removed") { RepositoryTexts.removed(it.string(0), it.string(1)) }
    }

    @Test
    fun `it accepts and refuses the same names as the contract`() {
        fixtureCases("external-repositories-names", "githubRepository").forEach {
            assertEquals(it.toString(), it.result.jsonPrimitive.contentOrNull, githubRepository(it.string(0), it.string(1)))
        }
    }

    @Test
    fun `the grants are the chosen repositories by name and then the permissions, and a free line under a chosen repository says so`() {
        val rows = grantRows(chosen("external-repositories-mixed"), permissions("external-permissions-mixed"))

        assertEquals(
            listOf("chosen/ana/app", "chosen/ana/site", "chosen/zed/lib") +
                permissions("external-permissions-mixed").map { "github/${it.operation}/${it.target}" },
            rows.map { it.key },
        )
        assertEquals(List(3) { RepositoryTexts.CHOSEN_ACTION }, rows.take(3).map { it.action })
        assertEquals(listOf(false, true, null), rows.take(3).map { it.isPublic })
        // `ana/app` está escolhido e `issue.comment` é da linha livre; `commit.default_branch` não é.
        assertEquals(listOf(false, false, false, false, true, false, false), rows.map { it.stillChosen })
        assertNull(rows.first().permission)
        assertEquals("issue.comment", rows[4].permission?.operation)
    }

    @Test
    fun `the day of a permission is the one of who looks`() {
        val late = Instant.parse("2026-12-26T02:00:00Z")

        assertEquals("25/12/2026", permissionDay(late, ZoneId.of("America/Sao_Paulo")))
        assertEquals("26/12/2026", permissionDay(late, ZoneId.of("UTC")))
    }
}
