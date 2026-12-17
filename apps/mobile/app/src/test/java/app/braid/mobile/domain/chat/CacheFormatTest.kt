package app.braid.mobile.domain.chat

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.TurnCacheSummaryDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test

/** A formatação de cache de turno conferida contra as mesmas entradas e saídas do formatador web. */
class CacheFormatTest {
    private val fixture = Fixtures.json("cache-format").jsonObject

    @Test
    fun `scalar formatters match web fixture`() {
        for (item in fixture.getValue("tokens").jsonArray.map { it.jsonObject }) {
            assertEquals(item.getValue("text").jsonPrimitive.content, formatCacheTokens(item.getValue("value").jsonPrimitive.int))
        }
        for (item in fixture.getValue("percents").jsonArray.map { it.jsonObject }) {
            assertEquals(item.getValue("text").jsonPrimitive.content, formatCachePercent(item.getValue("value").jsonPrimitive.double))
        }
        for (item in fixture.getValue("usds").jsonArray.map { it.jsonObject }) {
            assertEquals(
                item.getValue("text").jsonPrimitive.content,
                formatUsd(item.getValue("value").jsonPrimitive.double, item.getValue("signed").jsonPrimitive.boolean),
            )
        }
        for (item in fixture.getValue("ttls").jsonArray.map { it.jsonObject }) {
            assertEquals(item.getValue("text").jsonPrimitive.content, formatTtlDuration(item.getValue("seconds").jsonPrimitive.int))
        }
    }

    @Test
    fun `expiry, rows and summary line match web fixture for all cache states`() {
        val nowMs = fixture.getValue("nowMs").jsonPrimitive.long
        val cases = fixture.getValue("cases").jsonObject
        for ((name, rawCase) in cases) {
            val obj = rawCase.jsonObject
            val summary = BraidJson.decodeFromJsonElement(TurnCacheSummaryDto.serializer(), obj.getValue("summary")).toDomain()

            val expectedExpiryLive = obj.getValue("expiryLive").jsonObject
            assertEquals(
                "expiryLive:$name",
                CacheExpiryView(
                    text = expectedExpiryLive.getValue("text").jsonPrimitive.content,
                    expired = expectedExpiryLive.getValue("expired").jsonPrimitive.boolean,
                    active = expectedExpiryLive.getValue("active").jsonPrimitive.boolean,
                ),
                formatCacheExpiry(summary, nowMs, live = true),
            )

            val expectedExpiryStatic = obj.getValue("expiryStatic").jsonObject
            assertEquals(
                "expiryStatic:$name",
                CacheExpiryView(
                    text = expectedExpiryStatic.getValue("text").jsonPrimitive.content,
                    expired = expectedExpiryStatic.getValue("expired").jsonPrimitive.boolean,
                    active = expectedExpiryStatic.getValue("active").jsonPrimitive.boolean,
                ),
                formatCacheExpiry(summary, nowMs, live = false),
            )

            val expectedRowsLive =
                obj.getValue("rowsLive").jsonArray.map { row ->
                    val r = row.jsonObject
                    CacheMetricRow(r.getValue("label").jsonPrimitive.content, r.getValue("value").jsonPrimitive.content)
                }
            assertEquals("rowsLive:$name", expectedRowsLive, formatCacheMetricsRows(summary, nowMs, live = true))

            val expectedRowsStatic =
                obj.getValue("rowsStatic").jsonArray.map { row ->
                    val r = row.jsonObject
                    CacheMetricRow(r.getValue("label").jsonPrimitive.content, r.getValue("value").jsonPrimitive.content)
                }
            assertEquals("rowsStatic:$name", expectedRowsStatic, formatCacheMetricsRows(summary, nowMs, live = false))

            assertEquals("lineLive:$name", obj.getValue("lineLive").jsonPrimitive.content, formatCacheLine(summary, nowMs, live = true))
            assertEquals(
                "lineStatic:$name",
                obj.getValue("lineStatic").jsonPrimitive.content,
                formatCacheLine(summary, nowMs, live = false),
            )
        }
    }
}
