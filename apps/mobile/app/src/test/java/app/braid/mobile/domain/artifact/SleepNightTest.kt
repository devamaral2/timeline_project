package app.braid.mobile.domain.artifact

import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private fun JsonObject.objects(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    private fun sleepDataOf(input: JsonObject): SleepData {
        fun number(key: String): Double? = input[key]?.takeUnless { it is JsonNull }?.jsonPrimitive?.double

        fun text(key: String): String? = input[key]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
        return SleepData(
            trackedSleepTime = number("trackedSleepTime")!!,
            score = number("score")!!,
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
