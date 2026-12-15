package app.braid.mobile.ui.tasks

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * As contas do seletor de status "1 · Glifos": de onde um arrasto troca de página, o elástico, onde a lista assenta, o fio e a
 * cor que seguem o dedo. Escritas à mão contra o canvas `StatusATarefas.dc.html` (o web ainda não expõe um helper para o gerador
 * de fixtures conferir).
 */
class StatusPagerMathTest {
    private val delta = 0.001f

    private val width = 390f
    private val strip = 52f

    @Test
    fun `a drag that starts on the strip pages`() {
        assertEquals(PageDragZone.Page, pageDragZone(x = 195f, y = 20f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
    }

    @Test
    fun `a drag that starts within 24 of either screen edge pages`() {
        assertEquals(PageDragZone.Page, pageDragZone(x = 10f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        assertEquals(PageDragZone.Page, pageDragZone(x = 23.9f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        assertEquals(PageDragZone.Page, pageDragZone(x = 380f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        assertEquals(PageDragZone.Page, pageDragZone(x = 366.1f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
    }

    @Test
    fun `a drag that starts in the rest of the panel waits for whoever is under the finger`() {
        assertEquals(PageDragZone.Content, pageDragZone(x = 24f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        assertEquals(PageDragZone.Content, pageDragZone(x = 195f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        assertEquals(PageDragZone.Content, pageDragZone(x = 366f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        // O primeiro pixel abaixo da faixa já é do painel.
        assertEquals(PageDragZone.Content, pageDragZone(x = 195f, y = 52f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        // O vazio abaixo de uma lista curta, até a barra, também.
        assertEquals(PageDragZone.Content, pageDragZone(x = 195f, y = 800f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
    }

    @Test
    fun `a sideways move past the slop that nobody took turns the page`() {
        assertEquals(PageDragStep.Take, pageDragStep(dragX = -20f, dragY = 3f, slop = 8f, consumed = false))
        assertEquals(PageDragStep.Take, pageDragStep(dragX = 9f, dragY = 0f, slop = 8f, consumed = false))
        // Na diagonal exata o horizontal ainda ganha.
        assertEquals(PageDragStep.Take, pageDragStep(dragX = 12f, dragY = -12f, slop = 8f, consumed = false))
    }

    @Test
    fun `a move that a row or a scroll already took is left to it`() {
        assertEquals(PageDragStep.Yield, pageDragStep(dragX = -40f, dragY = 0f, slop = 8f, consumed = true))
        assertEquals(PageDragStep.Yield, pageDragStep(dragX = 0f, dragY = 40f, slop = 8f, consumed = true))
    }

    @Test
    fun `a vertical move scrolls and a small one waits`() {
        assertEquals(PageDragStep.Yield, pageDragStep(dragX = 4f, dragY = 20f, slop = 8f, consumed = false))
        assertEquals(PageDragStep.Wait, pageDragStep(dragX = 5f, dragY = 3f, slop = 8f, consumed = false))
        assertEquals(PageDragStep.Wait, pageDragStep(dragX = 8f, dragY = 0f, slop = 8f, consumed = false))
        // Mais de lado que de cima, mas ainda dentro da folga: espera.
        assertEquals(PageDragStep.Wait, pageDragStep(dragX = 7f, dragY = 7.5f, slop = 8f, consumed = false))
    }

    @Test
    fun `inside the pages the position is raw, past the ends only 30 percent of the stretch shows`() {
        assertEquals(1.5f, rubberBand(1.5f, 4), delta)
        assertEquals(0f, rubberBand(0f, 4), delta)
        assertEquals(3f, rubberBand(3f, 4), delta)
        assertEquals(-0.3f, rubberBand(-1f, 4), delta)
        assertEquals(3.3f, rubberBand(4f, 4), delta)
    }

    @Test
    fun `dragging left advances the page by the width of the screen and stretches past the last`() {
        // Metade da largura para a esquerda, saindo da primeira página.
        assertEquals(0.5f, pageDragPosition(base = 0f, dragPx = -195f, widthPx = 390f, count = 4), delta)
        // Para a direita na primeira página só estica.
        assertEquals(-0.15f, pageDragPosition(base = 0f, dragPx = 195f, widthPx = 390f, count = 4), delta)
        // Além da última: 3 + (4 - 3) * 0,3.
        assertEquals(3.3f, pageDragPosition(base = 3f, dragPx = -390f, widthPx = 390f, count = 4), delta)
    }

    @Test
    fun `slow releases settle on the nearest page`() {
        assertEquals(1, settleTarget(position = 1.4f, velocity = 0f, count = 4))
        assertEquals(2, settleTarget(position = 1.6f, velocity = 0.1f, count = 4))
        assertEquals(2, settleTarget(position = 1.5f, velocity = -0.3f, count = 4))
    }

    @Test
    fun `a fast fling to the left goes to the next page and to the right to the previous one`() {
        assertEquals(2, settleTarget(position = 1.1f, velocity = -0.5f, count = 4))
        assertEquals(1, settleTarget(position = 1.9f, velocity = 0.5f, count = 4))
        // Parado exatamente numa página, o arremesso ainda anda uma.
        assertEquals(2, settleTarget(position = 1f, velocity = -0.4f, count = 4))
        assertEquals(1, settleTarget(position = 2f, velocity = 0.4f, count = 4))
    }

    @Test
    fun `the settle target never leaves the pages`() {
        assertEquals(0, settleTarget(position = -0.2f, velocity = 0.9f, count = 4))
        assertEquals(0, settleTarget(position = -0.2f, velocity = 0f, count = 4))
        assertEquals(3, settleTarget(position = 3.2f, velocity = -0.9f, count = 4))
        assertEquals(3, settleTarget(position = 3.2f, velocity = 0f, count = 4))
    }

    @Test
    fun `the settle takes the base plus a step per page, up to the maximum`() {
        // Os tempos de Motion, antes e depois da escala de 0,25: 300, 90 e 520 viram 75, 23 e 130.
        assertEquals(300, settleMs(from = 2f, to = 2, baseMs = 300, stepMs = 90, maxMs = 520))
        assertEquals(390, settleMs(from = 1f, to = 2, baseMs = 300, stepMs = 90, maxMs = 520))
        assertEquals(435, settleMs(from = 1.5f, to = 3, baseMs = 300, stepMs = 90, maxMs = 520))
        assertEquals(520, settleMs(from = 0f, to = 3, baseMs = 300, stepMs = 90, maxMs = 520))
        assertEquals(98, settleMs(from = 0f, to = 1, baseMs = 75, stepMs = 23, maxMs = 130))
        assertEquals(130, settleMs(from = 0f, to = 3, baseMs = 75, stepMs = 23, maxMs = 130))
    }

    @Test
    fun `a column is as open as the list is close to it`() {
        assertEquals(1f, activeness(position = 2f, index = 2), delta)
        assertEquals(0.75f, activeness(position = 1.25f, index = 1), delta)
        assertEquals(0.25f, activeness(position = 1.25f, index = 2), delta)
        assertEquals(0f, activeness(position = 1.25f, index = 3), delta)
        assertEquals(0f, activeness(position = 0f, index = 1), delta)
        // O elástico antes da primeira: ela fica um pouco menos aberta.
        assertEquals(0.8f, activeness(position = -0.2f, index = 0), delta)
    }

    @Test
    fun `the open glyph grows by a tenth`() {
        assertEquals(1f, glyphScale(0f), delta)
        assertEquals(1.05f, glyphScale(0.5f), delta)
        assertEquals(1.1f, glyphScale(1f), delta)
    }

    @Test
    fun `the line sits under the open column at 32 dp`() {
        val first = statusIndicator(position = 0f, count = 4)
        assertEquals(0.125f, first.center, delta)
        assertEquals(32f, first.width, delta)

        val third = statusIndicator(position = 2f, count = 4)
        assertEquals(0.625f, third.center, delta)
        assertEquals(32f, third.width, delta)
    }

    @Test
    fun `the line stretches to 50 dp half way between two columns and follows the finger`() {
        val middle = statusIndicator(position = 1.5f, count = 4)
        assertEquals(0.5f, middle.center, delta)
        assertEquals(50f, middle.width, delta)

        // A um quarto do caminho: 32 + 18 · sin(π / 4).
        val quarter = statusIndicator(position = 1.25f, count = 4)
        assertEquals(0.4375f, quarter.center, delta)
        assertEquals(32f + 18f * 0.70710678f, quarter.width, delta)
    }

    @Test
    fun `past the ends the line follows the stretched position at 32 dp`() {
        val before = statusIndicator(position = -0.25f, count = 4)
        assertEquals(0.0625f, before.center, delta)
        assertEquals(32f, before.width, delta)

        val after = statusIndicator(position = 3.5f, count = 4)
        assertEquals(1f, after.center, delta)
        assertEquals(32f, after.width, delta)
    }
}
