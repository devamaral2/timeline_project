package app.braid.mobile.domain.accesskey

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.accesskey.AccessKeyListDto
import app.braid.mobile.data.accesskey.CreatedAccessKeyDto
import app.braid.mobile.data.accesskey.toDomain
import app.braid.mobile.domain.vault.vaultWaitLabel
import app.braid.mobile.support.FixtureCase
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

private const val TEXTS = "access-keys-texts"
private const val LABELS = "access-keys-labels"
private const val SETUP = "access-keys-setup"

/** O contrato das chaves de acesso e a tela do web: os DTOs abrem as respostas; textos, rótulos e configuração são os mesmos. */
class AccessKeyContractTest {
    private val labels = Fixtures.json(LABELS).jsonObject
    private val zone = ZoneId.of(labels.getValue("timeZone").jsonPrimitive.content)
    private val now = Instant.parse(labels.getValue("now").jsonPrimitive.content)

    private fun created() = BraidJson.decodeFromString<CreatedAccessKeyDto>(Fixtures.text("access-key-created"))

    @Test
    fun `the list and the creation open, and the whole key never shows in a printed value`() {
        val (laptop, expired) = BraidJson.decodeFromString<AccessKeyListDto>(Fixtures.text("access-keys-list")).keys.map { it.toDomain() }

        assertEquals("meu notebook", laptop.name)
        assertEquals("Ab12", laptop.lastFour)
        assertNull(laptop.expiresAt)
        assertEquals(Instant.parse("2026-12-19T02:30:00Z"), laptop.lastUsedAt)
        assertEquals(Instant.parse("2026-10-01T12:00:00Z"), expired.expiresAt)
        assertNull(expired.lastUsedAt)

        val dto = created()
        val domain = dto.toDomain()
        assertEquals("ak_new", domain.summary.id)
        assertEquals(dto.key, domain.key)
        assertFalse(dto.toString().contains(dto.key))
        assertFalse(domain.toString().contains(dto.key))
    }

    @Test
    fun `every text of the web screen is said the same way`() {
        val texts = Fixtures.json(TEXTS).jsonObject
        val plain = texts.getValue("plain").jsonObject.mapValues { it.value.jsonPrimitive.content }

        assertEquals(
            plain,
            mapOf(
                "eyebrow" to AccessKeyTexts.EYEBROW,
                "title" to AccessKeyTexts.TITLE,
                "intro" to AccessKeyTexts.INTRO,
                "settingsHint" to AccessKeyTexts.SETTINGS_HINT,
                "loading" to AccessKeyTexts.LOADING,
                "empty" to AccessKeyTexts.EMPTY,
                "listFailure" to AccessKeyTexts.LIST_FAILURE,
                "retry" to AccessKeyTexts.RETRY,
                "sessionExpired" to AccessKeyTexts.SESSION_EXPIRED,
                "signInAgain" to AccessKeyTexts.SIGN_IN_AGAIN,
                "newKeyTitle" to AccessKeyTexts.NEW_KEY_TITLE,
                "newKeyWarning" to AccessKeyTexts.NEW_KEY_WARNING,
                "newKeyField" to AccessKeyTexts.NEW_KEY_FIELD,
                "copyKey" to AccessKeyTexts.COPY_KEY,
                "keyCopied" to AccessKeyTexts.KEY_COPIED,
                "dismissKey" to AccessKeyTexts.DISMISS_KEY,
                "setupTitle" to AccessKeyTexts.SETUP_TITLE,
                "setupWithKey" to AccessKeyTexts.SETUP_WITH_KEY,
                "setupWithoutKey" to AccessKeyTexts.SETUP_WITHOUT_KEY,
                "copy" to AccessKeyTexts.COPY,
                "copied" to AccessKeyTexts.COPIED,
                "copyFailure" to AccessKeyTexts.COPY_FAILURE,
                "createTitle" to AccessKeyTexts.CREATE_TITLE,
                "nameField" to AccessKeyTexts.NAME_FIELD,
                "namePlaceholder" to AccessKeyTexts.NAME_PLACEHOLDER,
                "nameRequired" to AccessKeyTexts.NAME_REQUIRED,
                "validityField" to AccessKeyTexts.VALIDITY_FIELD,
                "create" to AccessKeyTexts.CREATE,
                "creating" to AccessKeyTexts.CREATING,
                "createFailure" to AccessKeyTexts.CREATE_FAILURE,
                "listTitle" to AccessKeyTexts.LIST_TITLE,
                "revoke" to AccessKeyTexts.REVOKE,
                "revokeNow" to AccessKeyTexts.REVOKE_NOW,
                "revoking" to AccessKeyTexts.REVOKING,
                "cancel" to AccessKeyTexts.CANCEL,
                "revokeFailure" to AccessKeyTexts.REVOKE_FAILURE,
            ),
        )
        assertEquals(texts.getValue("nameMaxLength").jsonPrimitive.int, ACCESS_KEY_NAME_MAX_LENGTH)

        fun check(
            function: String,
            build: (String) -> String,
        ) = fixtureCases(TEXTS, function).forEach { assertEquals("$function $it", it.resultString, build(it.string(0))) }

        check("lastFour", AccessKeyTexts::lastFour)
        check("copySetupLabel", AccessKeyTexts::copySetupLabel)
        check("setupCopied", AccessKeyTexts::setupCopied)
        check("creationLimit", AccessKeyTexts::creationLimit)
        check("revokeLabel", AccessKeyTexts::revokeLabel)
        check("revokeConfirmation", AccessKeyTexts::revokeConfirmation)
        check("revoked", AccessKeyTexts::revoked)
    }

    @Test
    fun `dates, expiry and waits read like the web functions`() {
        fun FixtureCase.instant() = nullableString(0)?.let(Instant::parse)

        fixtureCases(LABELS, "isExpired").forEach {
            assertEquals("$it", it.resultBoolean, isAccessKeyExpired(it.instant(), now))
        }
        fixtureCases(LABELS, "expiryLabel").forEach {
            assertEquals("$it", it.resultString, accessKeyExpiryLabel(it.instant(), now, zone))
        }
        fixtureCases(LABELS, "lastUsedLabel").forEach {
            assertEquals("$it", it.resultString, accessKeyLastUsedLabel(it.instant(), zone))
        }
        fixtureCases(LABELS, "createdLabel").forEach {
            assertEquals("$it", it.resultString, accessKeyCreatedLabel(checkNotNull(it.instant()), zone))
        }
        fixtureCases(LABELS, "expiryFrom").forEach {
            val expected = if (it.result is JsonNull) null else Instant.parse(it.resultString)
            assertEquals("$it", expected, accessKeyExpiry(it.args[0].jsonPrimitive.intOrNull, now))
        }
        // O web conta a espera das chaves como a do vault; o app usa a mesma função.
        fixtureCases(LABELS, "waitLabel").forEach {
            assertEquals("$it", it.resultString, vaultWaitLabel(it.nullableString(0)?.toLong()))
        }
    }

    @Test
    fun `validity options and the MCP setup blocks are the web ones, character by character`() {
        val setup = Fixtures.json(SETUP).jsonObject

        assertEquals(setup.getValue("placeholder").jsonPrimitive.content, MCP_KEY_PLACEHOLDER)
        assertEquals(
            setup.getValue("validity").jsonArray.map { option ->
                val fields = option.jsonObject
                Triple(
                    fields.getValue("value").jsonPrimitive.content,
                    fields.getValue("label").jsonPrimitive.content,
                    fields.getValue("days").jsonPrimitive.intOrNull,
                )
            },
            AccessKeyValidity.entries.map { Triple(it.value, it.label, it.days) },
        )
        fixtureCases(SETUP, "setups").forEach { case ->
            val expected =
                case.result.jsonArray.map { block ->
                    val fields = block.jsonObject.mapValues { it.value.jsonPrimitive.content }
                    McpSetup(
                        id = fields.getValue("id"),
                        title = fields.getValue("title"),
                        instruction = fields.getValue("instruction"),
                        text = fields.getValue("text"),
                    )
                }
            assertEquals(expected, mcpSetups(case.string(0), case.nullableString(1)))
        }
    }

    @Test
    fun `the MCP address is the one the web shows for the same installation`() {
        val cases =
            Fixtures
                .json(SETUP)
                .jsonObject
                .getValue("mcpUrl")
                .jsonArray
        cases.forEach { case ->
            val fields = case.jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertEquals(fields.getValue("result"), mcpPublicUrl(fields.getValue("authBaseUrl")))
        }
        // Um endereço dito no build vence o que se deduz do auth.
        assertEquals("https://mcp.exemplo.test/mcp", mcpPublicUrl("https://auth.braidapp.site", "https://mcp.exemplo.test/mcp"))
        // Um host único, sem o prefixo `auth.`, serve o MCP no mesmo endereço.
        assertEquals("https://braid.exemplo.test:8443/mcp", mcpPublicUrl("https://braid.exemplo.test:8443/"))
    }
}
