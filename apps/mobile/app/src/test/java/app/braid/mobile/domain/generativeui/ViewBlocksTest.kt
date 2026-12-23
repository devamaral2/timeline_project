package app.braid.mobile.domain.generativeui

import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O que o agente desenha no chat, nos blocos de artefato (o par de `view-blocks.ts` do web). */
class ViewBlocksTest {
    @Test
    fun `a breakdown is the parts of a total, with the share of each`() {
        val block =
            UiBlock.Breakdown(listOf(UiPoint("A", 1.0), UiPoint("B", 7.0), UiPoint("zero", 0.0)), "h").toViewBlock() as ViewBlock.Parts

        assertEquals(listOf("A", "B"), block.items.map { it.label })
        assertEquals(listOf("13%", "88%"), block.items.map { it.share })
        assertEquals(listOf(ViewColor.Type, ViewColor.Routine), block.items.map { it.color })
    }

    @Test
    fun `a meter is a labelled bar that stops at full`() {
        val block = UiBlock.Meter("Água", 3.0, 2.0, "l").toViewBlock() as ViewBlock.Progress

        assertEquals(100.0, block.percent, 0.0)
        assertEquals("Água", block.label)
        assertEquals("3 de 2 l", block.value)
    }

    @Test
    fun `what has nothing to draw has no block`() {
        assertNull(UiBlock.Stats(emptyList()).toViewBlock())
        assertNull(UiBlock.Breakdown(listOf(UiPoint("A", 0.0)), "").toViewBlock())
        assertNull(UiBlock.Table(emptyList(), emptyList()).toViewBlock())
        assertNull(UiBlock.Paragraph("texto").toViewBlock())
    }
}
