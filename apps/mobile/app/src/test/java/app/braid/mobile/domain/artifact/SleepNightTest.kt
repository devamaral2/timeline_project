package app.braid.mobile.domain.artifact

import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** "Estágios do sono" e "Sinais da noite" do detalhe: `sleepNightOf` contra o que a função TS do web devolveu, campo a campo. */
class SleepNightTest {
    @Test
    fun `a night is read into stages and signals as the web reads it`() {
        val cases = fixtureCases("sleep-night", "sleepNightOf")
        for (case in cases) {
            val night = sleepNightOf(sleepDataOf(case.args[0].jsonObject))
            val result = case.result.jsonObject
            val stages = result.objects("stages")
            val signals = result.objects("signals")

            assertEquals(case.toString(), stages.map { it.getValue("label").jsonPrimitive.content }, night.stages.map { it.name })
            assertEquals(case.toString(), stages.map { it.getValue("minutes").jsonPrimitive.double }, night.stages.map { it.minutes })
            assertEquals(case.toString(), stages.map { it.getValue("share").jsonPrimitive.int }, night.stages.map { it.percent })
            assertEquals(case.toString(), stages.map { it.getValue("duration").jsonPrimitive.content }, night.stages.map { it.duration })
            assertEquals(case.toString(), signals.map { it.getValue("key").jsonPrimitive.content }, night.signals.map { it.key.code })
            assertEquals(case.toString(), signals.map { it.getValue("name").jsonPrimitive.content }, night.signals.map { it.name })
            assertEquals(case.toString(), signals.map { it.getValue("value").jsonPrimitive.content }, night.signals.map { it.value })
            assertEquals(case.toString(), stages.isNotEmpty(), night.showsStages)
            assertEquals(case.toString(), signals.isNotEmpty(), night.showsSignals)
        }
    }

    @Test
    fun `the fixture covers a complete, a partial, an all-zero and a legacy night`() {
        val nights = fixtureCases("sleep-night", "sleepNightOf").map { sleepNightOf(sleepDataOf(it.args[0].jsonObject)) }

        assertTrue(nights.any { it.stages.size == 4 && it.signals.size == 4 })
        assertTrue(nights.any { it.stages.size == 2 && it.stages.any { stage -> stage.minutes == 0.0 } })
        assertTrue(nights.any { !it.showsStages && it.showsSignals })
        assertTrue(nights.any { !it.showsStages && !it.showsSignals })
        assertFalse(nights.any { it.stages.isNotEmpty() && it.stages.sumOf { stage -> stage.minutes } == 0.0 })
    }

    @Test
    fun `the title, pills, last night values and sentence are what the web wrote`() {
        for (case in fixtureCases("sleep-night", "sleepComparisonOf")) {
            val comparison = sleepComparisonOf(sleepDataOf(case.args[0].jsonObject), previousNightOf(case.args[1]))
            val result = case.result.jsonObject
            val deltas = result.objects("stageDeltas")

            assertEquals(case.toString(), result.textOrNull("title"), comparison.title)
            assertEquals(
                case.toString(),
                deltas.map { it.getValue("key").jsonPrimitive.content },
                comparison.stageDeltas.map { it.stage.code },
            )
            assertEquals(case.toString(), deltas.map { it.getValue("text").jsonPrimitive.content }, comparison.stageDeltas.map { it.text })
            assertEquals(case.toString(), result.textOrNull("previousLabel"), comparison.previousLabel)
            assertEquals(case.toString(), result.textOrNull("previousHeartRate"), comparison.previousHeartRate)
            assertEquals(case.toString(), result.textOrNull("previousAwakenings"), comparison.previousAwakenings)
            assertEquals(case.toString(), result.textOrNull("sentence"), comparison.sentence)
        }
    }

    @Test
    fun `the fixture covers a full, a partial, a missing, a distant, a small and a zero comparison`() {
        val comparisons =
            fixtureCases("sleep-night", "sleepComparisonOf").map {
                sleepComparisonOf(sleepDataOf(it.args[0].jsonObject), previousNightOf(it.args[1]))
            }

        assertTrue(comparisons.any { it.stageDeltas.size == 2 && it.previousLabel == "ontem" && it.sentence != null })
        assertTrue(comparisons.any { it.previousLabel != null && it.stageDeltas.isEmpty() && it.previousHeartRate != null })
        assertTrue(comparisons.any { it.title != null && it.sentence == null })
        assertTrue(comparisons.any { it.previousLabel?.startsWith("em ") == true })
        assertTrue(comparisons.any { it.title == null })
        assertTrue(comparisons.any { comparison -> comparison.stageDeltas.any { it.text.endsWith("→ 0 min") } })
        assertTrue(comparisons.any { it.previousAwakenings?.endsWith(": 0") == true })
    }

    @Test
    fun `the example night of the spec reads like the spec`() {
        val night =
            SleepData(
                trackedSleepTime = 195.0,
                score = 41.0,
                date = "2026-12-02",
                bedtime = "01:44",
                wakeTime = "05:01",
                deepMinutes = 48.0,
            )
        val before = SleepPreviousNight("2026-12-01", SleepData(199.0, 40.0, date = "2026-12-01", deepMinutes = 29.0))

        val comparison = sleepComparisonOf(night, before)

        assertEquals("Quarta, 2 de dezembro · 01:44 → 05:01", comparison.title)
        assertEquals(listOf("↑ 29 → 48 min"), comparison.stageDeltas.map { it.text })
        assertEquals("Comparando com 01/12 (3h 19min, nota 40).", comparison.sentence)
    }

    @Test
    fun `an old night with no date and no times has no title and nothing to compare`() {
        val comparison = sleepComparisonOf(SleepData(450.0, 87.0), null)

        assertNull(comparison.title)
        assertTrue(comparison.stageDeltas.isEmpty())
        assertNull(comparison.sentence)
    }

    private fun JsonObject.textOrNull(key: String): String? = get(key)?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun previousNightOf(element: JsonElement): SleepPreviousNight? {
        if (element is JsonNull) return null
        val previous = element.jsonObject
        return SleepPreviousNight(previous.getValue("date").jsonPrimitive.content, sleepDataOf(previous.getValue("data").jsonObject))
    }

    private fun JsonObject.objects(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    private fun sleepDataOf(input: JsonObject): SleepData {
        fun number(key: String): Double? = input[key]?.takeUnless { it is JsonNull }?.jsonPrimitive?.double

        fun text(key: String): String? = input[key]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
        return SleepData(
            trackedSleepTime = number("trackedSleepTime")!!,
            score = number("score")!!,
            date = text("date"),
            bedtime = text("bedtime"),
            wakeTime = text("wakeTime"),
            deepMinutes = number("deepMinutes"),
            lightMinutes = number("lightMinutes"),
            remMinutes = number("remMinutes"),
            awakeMinutes = number("awakeMinutes"),
            restingHeartRateBpm = number("restingHeartRateBpm"),
            awakenings = number("awakenings")?.toInt(),
        )
    }
}
