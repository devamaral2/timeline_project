package app.braid.mobile.domain.artifact

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** "Estágios do sono" e "Sinais da noite" do detalhe: o que aparece, em que ordem e com que números (os mesmos do web). */
class SleepNightTest {
    private val legacy = SleepData(trackedSleepTime = 450.0, score = 87.0)

    @Test
    fun `a full night lists the stages in the fixed order, each with its share of the stages`() {
        val night =
            sleepNightOf(
                legacy.copy(deepMinutes = 90.0, lightMinutes = 240.0, remMinutes = 100.0, awakeMinutes = 20.0),
            )

        assertTrue(night.showsStages)
        assertEquals(listOf("Profundo", "Leve", "REM", "Acordado"), night.stages.map { it.name })
        assertEquals(listOf(20, 53, 22, 4), night.stages.map { it.percent })
        assertEquals(listOf("1 h 30", "4 h", "1 h 40", "20 min"), night.stages.map { it.duration })
        assertEquals(listOf(SleepStage.Deep, SleepStage.Light, SleepStage.Rem, SleepStage.Awake), night.stages.map { it.stage })
    }

    @Test
    fun `only the informed stages count, and the share is of their sum`() {
        val night = sleepNightOf(legacy.copy(lightMinutes = 60.0, remMinutes = 60.0))

        assertEquals(listOf("Leve", "REM"), night.stages.map { it.name })
        assertEquals(listOf(50, 50), night.stages.map { it.percent })
    }

    @Test
    fun `a share on the half rounds up like the web`() {
        val night = sleepNightOf(legacy.copy(deepMinutes = 1.0, lightMinutes = 7.0))

        assertEquals(listOf(13, 88), night.stages.map { it.percent })
    }

    @Test
    fun `a zero stage is informed and shows with no share to divide`() {
        val night = sleepNightOf(legacy.copy(awakeMinutes = 0.0))

        assertTrue(night.showsStages)
        assertEquals(listOf("0 min"), night.stages.map { it.duration })
        assertEquals(listOf(0), night.stages.map { it.percent })
    }

    @Test
    fun `the signals keep the order of the night and write the units`() {
        val night =
            sleepNightOf(legacy.copy(bedtime = "01:44", wakeTime = "09:11", restingHeartRateBpm = 52.0, awakenings = 3))

        assertTrue(night.showsSignals)
        assertEquals(listOf("Deitou", "Acordou", "FC de repouso", "Despertares"), night.signals.map { it.name })
        assertEquals(listOf("01:44", "09:11", "52 bpm", "3"), night.signals.map { it.value })
    }

    @Test
    fun `a zero awakening and a fractional heart rate are written as informed`() {
        val night = sleepNightOf(legacy.copy(restingHeartRateBpm = 52.5, awakenings = 0))

        assertEquals(listOf("FC de repouso" to "52.5 bpm", "Despertares" to "0"), night.signals.map { it.name to it.value })
    }

    @Test
    fun `a legacy night has neither section`() {
        val night = sleepNightOf(legacy)

        assertFalse(night.showsStages)
        assertFalse(night.showsSignals)
        assertTrue(night.stages.isEmpty())
        assertTrue(night.signals.isEmpty())
    }
}
