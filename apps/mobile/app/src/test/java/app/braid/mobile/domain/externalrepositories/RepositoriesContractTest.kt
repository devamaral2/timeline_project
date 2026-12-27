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
            listOf(ChosenRepository("ana/app", false), ChosenRepository("ana/site", true), ChosenRepository("zed/lib", null)),
            chosen("external-repositories-mixed"),
        )
        assertEquals(emptyList<ChosenRepository>(), chosen("external-repositories-empty"))
        assertEquals(
            ChosenRepository("ana/blog", null),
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
                "eyebrow" to RepositoryTexts.EYEBROW,
                "title" to RepositoryTexts.TITLE,
                "settingsHint" to RepositoryTexts.SETTINGS_HINT,
                "intro" to RepositoryTexts.INTRO,
                "advice" to RepositoryTexts.ADVICE,
                "openProviders" to RepositoryTexts.OPEN_PROVIDERS,
                "field" to RepositoryTexts.FIELD,
                "placeholder" to RepositoryTexts.PLACEHOLDER,
                "add" to RepositoryTexts.ADD,
                "adding" to RepositoryTexts.ADDING,
                "invalid" to RepositoryTexts.INVALID,
                "addFailed" to RepositoryTexts.ADD_FAILED,
                "publicWarning" to RepositoryTexts.PUBLIC_WARNING,
                "unknownWarning" to RepositoryTexts.UNKNOWN_WARNING,
                "confirm" to RepositoryTexts.CONFIRM,
                "cancel" to RepositoryTexts.CANCEL,
                "listTitle" to RepositoryTexts.LIST_TITLE,
                "empty" to RepositoryTexts.EMPTY,
                "publicRow" to RepositoryTexts.PUBLIC_ROW,
                "unknownRow" to RepositoryTexts.UNKNOWN_ROW,
                "remove" to RepositoryTexts.REMOVE,
                "permissionsTitle" to RepositoryTexts.PERMISSIONS_TITLE,
                "permissionsIntro" to RepositoryTexts.PERMISSIONS_INTRO,
                "permissionsEmpty" to RepositoryTexts.PERMISSIONS_EMPTY,
                "publicPermission" to RepositoryTexts.PUBLIC_PERMISSION,
                "stillChosen" to RepositoryTexts.STILL_CHOSEN,
                "loading" to RepositoryTexts.LOADING,
                "listFailure" to RepositoryTexts.LIST_FAILURE,
                "retry" to RepositoryTexts.RETRY,
                "sessionExpired" to RepositoryTexts.SESSION_EXPIRED,
                "signInAgain" to RepositoryTexts.SIGN_IN_AGAIN,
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
        same("removeLabel") { RepositoryTexts.removeLabel(it.string(0)) }
        same("removeFailed") { RepositoryTexts.removeFailed(it.string(0)) }
        same("added") { RepositoryTexts.added(it.string(0)) }
        same("removed") { RepositoryTexts.removed(it.string(0)) }
        same("since") { RepositoryTexts.since(it.string(0)) }
        same("removePermissionLabel") { RepositoryTexts.removePermissionLabel(it.string(0), it.string(1)) }
        same("removePermissionFailed") { RepositoryTexts.removePermissionFailed(it.string(0), it.string(1)) }
        same("permissionRemoved") { RepositoryTexts.permissionRemoved(it.string(0), it.string(1)) }
        same("permissionRemovedStillChosen") { RepositoryTexts.permissionRemovedStillChosen(it.string(0), it.string(1)) }
    }

    @Test
    fun `it accepts and refuses the same names as the contract`() {
        fixtureCases("external-repositories-names", "githubRepository").forEach {
            assertEquals(it.toString(), it.result.jsonPrimitive.contentOrNull, githubRepository(it.string(0), it.string(1)))
        }
    }

    @Test
    fun `the day of a permission is the one of who looks`() {
        val late = Instant.parse("2026-12-26T02:00:00Z")

        assertEquals("25/12/2026", permissionDay(late, ZoneId.of("America/Sao_Paulo")))
        assertEquals("26/12/2026", permissionDay(late, ZoneId.of("UTC")))
    }
}
