package app.braid.mobile.domain.vault

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.providers.ProviderDto
import app.braid.mobile.data.providers.toDomain
import app.braid.mobile.data.vault.VaultDto
import app.braid.mobile.data.vault.VaultEntryDto
import app.braid.mobile.data.vault.toDomain
import app.braid.mobile.domain.providers.keyOwner
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val TEXTS = "vault-texts"
private const val LABELS = "vault-labels"
private const val SAVED_AT = "2026-12-10T12:00:00.000Z"

/** O contrato do vault e a tela do web: os DTOs abrem as respostas, e os textos e rótulos dizem o mesmo que `lib/vault`. */
class VaultContractTest {
    private fun list(name: String): VaultOverview = BraidJson.decodeFromString<VaultDto>(Fixtures.text(name)).toDomain()

    private fun entry(json: String): VaultEntry = BraidJson.decodeFromString<VaultEntryDto>(json).toDomain()

    @Test
    fun `the list and the saved entry open, with every situation`() {
        val mixed = list("vault-mixed")

        assertTrue(mixed.ready)
        assertEquals(
            listOf("openrouter", "anthropic", "openai", "composio", "exa", "firecrawl", "github", "ai-memory"),
            mixed.entries.map { it.name },
        )
        val byName = mixed.entries.associateBy { it.name }
        assertEquals(VaultKey("or01", VaultKeyStatus.Valid, false, SAVED_AT), byName.getValue("openrouter").current)
        assertEquals(VaultKeyStatus.Rejected, byName.getValue("anthropic").current?.status)
        assertEquals(VaultKey("oa04", VaultKeyStatus.Checking, false, SAVED_AT), byName.getValue("openai").candidate)
        assertEquals(true, byName.getValue("exa").candidate?.checkFailed)
        assertNull(byName.getValue("firecrawl").current?.lastFour)
        assertEquals(false, byName.getValue("github").hasKey)
        assertEquals(false, list("vault-not-ready").ready)

        val saved = entry(Fixtures.text("vault-saved"))
        assertEquals(VaultEntry("openrouter", null, VaultKey("z9z9", VaultKeyStatus.Checking, false, SAVED_AT)), saved)
    }

    @Test
    fun `a service the app does not know keeps its own name`() {
        val overview = list("vault-unknown-name")

        assertEquals("mistral", overview.entries.last().name)
        assertEquals("mistral", vaultServiceLabel(overview.entries.last().name))
    }

    @Test
    fun `every text of the web screen is said the same way`() {
        val texts = Fixtures.json(TEXTS).jsonObject
        val plain = texts.getValue("plain").jsonObject.mapValues { it.value.jsonPrimitive.content }

        assertEquals(
            plain,
            mapOf(
                "eyebrow" to VaultTexts.EYEBROW,
                "title" to VaultTexts.TITLE,
                "settingsHint" to VaultTexts.SETTINGS_HINT,
                "intro" to VaultTexts.INTRO,
                "loading" to VaultTexts.LOADING,
                "empty" to VaultTexts.EMPTY,
                "listFailure" to VaultTexts.LIST_FAILURE,
                "retry" to VaultTexts.RETRY,
                "sessionExpired" to VaultTexts.SESSION_EXPIRED,
                "signInAgain" to VaultTexts.SIGN_IN_AGAIN,
                "keysTitle" to VaultTexts.KEYS_TITLE,
                "openProviders" to VaultTexts.OPEN_PROVIDERS,
                "openConnections" to VaultTexts.OPEN_CONNECTIONS,
                "providersPlace" to VaultTexts.PROVIDERS_PLACE,
                "connectionsPlace" to VaultTexts.CONNECTIONS_PLACE,
                "lastFourHidden" to VaultTexts.LAST_FOUR_HIDDEN,
                "swapKeepingPrevious" to VaultTexts.SWAP_KEEPING_PREVIOUS,
                "candidateRejectedKeepingPrevious" to VaultTexts.CANDIDATE_REJECTED_KEEPING_PREVIOUS,
            ),
        )
        val limits = texts.getValue("limits").jsonObject
        assertEquals(limits.getValue("min").jsonPrimitive.int, VAULT_KEY_MIN_LENGTH)
        assertEquals(limits.getValue("max").jsonPrimitive.int, VAULT_KEY_MAX_LENGTH)
    }

    @Test
    fun `every text with a value in it is built the same way`() {
        fun check(
            function: String,
            build: (FixtureCase) -> String,
        ) = fixtureCases(TEXTS, function).forEach { assertEquals("$function $it", it.resultString, build(it)) }

        check("lastFour") { VaultTexts.lastFour(it.string(0)) }
        check("currentLine") { VaultTexts.currentLine(it.string(0)) }
        check("currentRejected") { VaultTexts.currentRejected(it.string(0)) }
        check("candidateRejected") { VaultTexts.candidateRejected(it.string(0)) }
        check("checkFailed") { VaultTexts.checkFailed(it.string(0)) }
        check("checkFailedKeepingPrevious") { VaultTexts.checkFailedKeepingPrevious(it.string(0)) }
        check("candidateLine") { VaultTexts.candidateLine(it.nullableString(0), it.string(1)) }
    }

    @Test
    fun `names, situations, waits and announcements follow the web functions`() {
        fun FixtureCase.status() = VaultKeyStatus.entries.single { it.name.lowercase() == string(0) }

        fun FixtureCase.failed() = args[1].jsonPrimitive.boolean

        fun FixtureCase.saved(index: Int) =
            args[index].jsonArray.map {
                SavedKey(
                    entry(it.toString()),
                    it.jsonObject
                        .getValue("label")
                        .jsonPrimitive.content,
                )
            }

        fixtureCases(LABELS, "savedKeys").forEach {
            val entries = it.args[0].jsonArray.map { element -> entry(element.toString()) }
            val providers =
                BraidJson.decodeFromJsonElement(ListSerializer(ProviderDto.serializer()), it.args[1]).map { dto ->
                    dto.toDomain()
                }
            val told = it.result.jsonArray.map { element -> element.jsonObject }
            val saved = savedKeys(entries, providers)
            assertEquals("$it", told.map { row -> row.getValue("name").jsonPrimitive.content }, saved.map { key -> key.name })
            assertEquals("$it", told.map { row -> row.getValue("label").jsonPrimitive.content }, saved.map { key -> key.label })
        }
        fixtureCases(LABELS, "serviceLabel").forEach { assertEquals(it.resultString, vaultServiceLabel(it.string(0))) }
        fixtureCases(LABELS, "keyPlace").forEach { assertEquals(it.resultString, vaultKeyPlace(it.string(0))) }
        fixtureCases(LABELS, "keyOwner").forEach { assertEquals(it.resultString, keyOwner(it.string(0), it.string(1))) }
        fixtureCases(LABELS, "statusLabel").forEach {
            assertEquals("$it", it.resultString, vaultStatusLabel(VaultKey(null, it.status(), it.failed())))
        }
        fixtureCases(LABELS, "statusTone").forEach {
            assertEquals("$it", it.resultString, vaultStatusTone(it.status(), it.failed()).name.lowercase())
        }
        fixtureCases(LABELS, "entryPending").forEach {
            assertEquals("$it", it.resultBoolean, vaultEntryPending(entry(it.args[0].toString())))
        }
        fixtureCases(LABELS, "waitLabel").forEach {
            assertEquals("$it", it.resultString, vaultWaitLabel(it.nullableString(0)?.toLong()))
        }
        fixtureCases(LABELS, "announcements").forEach {
            assertEquals("$it", it.resultStrings, vaultStatusAnnouncements(it.saved(0), it.saved(1)))
        }
    }
}
