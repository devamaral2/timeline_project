package app.braid.mobile.data.externalwrite

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.externalrepositories.RepositoryWarning
import app.braid.mobile.domain.externalwrite.AlwaysAllow
import app.braid.mobile.domain.externalwrite.DECISION_FAILED_TEXT
import app.braid.mobile.domain.externalwrite.ExternalWriteStatus
import app.braid.mobile.domain.externalwrite.NOTHING_ALLOWED_TEXT
import app.braid.mobile.domain.externalwrite.READ_OUTSIDE_WARNING
import app.braid.mobile.domain.externalwrite.WRITES_LOAD_FAILED_TEXT
import app.braid.mobile.domain.externalwrite.alwaysAllowHint
import app.braid.mobile.domain.externalwrite.awaitingApprovalText
import app.braid.mobile.domain.externalwrite.continuationTurnId
import app.braid.mobile.domain.externalwrite.eyebrowText
import app.braid.mobile.domain.externalwrite.isLongValue
import app.braid.mobile.domain.externalwrite.statusText
import app.braid.mobile.domain.externalwrite.text
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** A porta do cartão contra o que o web usa (`lib/external-writes/texts.ts`) e o contrato. */
class ExternalWritesFixturesTest {
    private val texts = Fixtures.json("external-writes-texts").jsonObject

    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content

    @Test
    fun `every status of the contract has the name the web shows`() {
        val cases = Fixtures.json("external-writes-statuses").jsonArray.map { it.jsonObject }
        val read =
            cases.map { BraidJson.decodeFromString<ExternalWriteDto>(it.getValue("request").toString()) to it.getValue("statusText") }

        assertEquals(ExternalWriteStatus.entries.map { it.code }.toSet(), read.map { it.first.status }.toSet())
        read.forEach { (dto, expected) ->
            val name = if (expected == JsonNull) null else expected.jsonPrimitive.content
            assertEquals(dto.status, name, dto.toDomain().statusText())
        }
    }

    @Test
    fun `a status this app does not know is never the one that shows the buttons`() {
        assertEquals(ExternalWriteStatus.Unknown, ExternalWriteStatus.fromCode("situacao_nova"))
    }

    @Test
    fun `the texts of the card are the web's`() {
        val warnings = texts.getValue("warnings").jsonObject

        assertEquals(texts.string("eyebrow"), eyebrowText("github"))
        assertEquals(texts.string("eyebrowUnknown"), eyebrowText("outro"))
        assertEquals(texts.string("readOutside"), READ_OUTSIDE_WARNING)
        assertEquals(warnings.string("public"), RepositoryWarning.Public.text)
        assertEquals(warnings.string("unknown"), RepositoryWarning.Unknown.text)
        assertEquals(texts.string("hint"), alwaysAllowHint(AlwaysAllow("Fazer o merge de um pull request", "ana/app")))
        assertEquals(texts.string("nothingAllowed"), NOTHING_ALLOWED_TEXT)
        assertEquals(texts.string("decisionFailed"), DECISION_FAILED_TEXT)
        assertEquals(texts.string("loadFailed"), WRITES_LOAD_FAILED_TEXT)
        assertEquals(texts.string("continuationTurnId"), continuationTurnId("run-1"))
    }

    @Test
    fun `the counts, the long values and the warning codes follow the web`() {
        texts.getValue("counts").jsonArray.map { it.jsonObject }.forEach {
            assertEquals(it.string("text"), awaitingApprovalText(it.getValue("count").jsonPrimitive.int))
        }
        texts.getValue("long").jsonArray.map { it.jsonObject }.forEach {
            assertEquals(it.string("value"), it.getValue("long").jsonPrimitive.boolean, isLongValue(it.string("value")))
        }
        val codes = Fixtures.json("external-writes-codes").jsonObject
        assertEquals(RepositoryWarning.Public, RepositoryWarning.fromCode(codes.string("public")))
        assertEquals(RepositoryWarning.Unknown, RepositoryWarning.fromCode(codes.string("unknown")))
    }
}
