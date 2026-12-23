package app.braid.mobile.domain.generativeui

import app.braid.mobile.domain.artifact.ViewBlock
import app.braid.mobile.domain.artifact.ViewColor
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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

    /** As cores e a tabela que o `view-blocks.ts` do web desenha para o mesmo pedido. */
    @Test
    fun `the chat draws with the colours of the web, in order, and its tables with room`() {
        val web =
            Fixtures
                .json("generative-ui")
                .jsonObject
                .getValue("chatBlocks")
                .jsonObject
        val parts =
            web
                .getValue("breakdown")
                .jsonObject
                .getValue("items")
                .jsonArray
                .map { it.jsonObject }
        val slices = parts.map { UiPoint(it.getValue("label").jsonPrimitive.content, it.getValue("weight").jsonPrimitive.double) }

        val drawn = UiBlock.Breakdown(slices, "h").toViewBlock() as ViewBlock.Parts
        val table = UiBlock.Table(listOf("Dia", "Horas"), listOf(listOf("Seg", "1"))).toViewBlock() as ViewBlock.Table

        assertEquals(6, parts.size)
        assertEquals(parts.map { it.getValue("color").jsonPrimitive.content }, drawn.items.map { it.color.code })
        assertEquals(
            web
                .getValue("table")
                .jsonObject
                .getValue("roomy")
                .jsonPrimitive.boolean,
            table.roomy,
        )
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
