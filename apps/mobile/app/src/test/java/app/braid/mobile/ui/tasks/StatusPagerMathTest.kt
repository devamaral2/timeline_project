package app.braid.mobile.ui.tasks

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * As contas do seletor de status "D · Proporção": de onde um arrasto troca de página, o elástico, onde a lista assenta, o título, a
 * barra e a cor que seguem o dedo. Escritas à mão contra os canvas `StatusATarefas.dc.html` e `StatusDTarefas.dc.html` (o web
 * ainda não expõe um helper para o gerador de fixtures conferir).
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
    fun `a row without a gesture takes the press, not the drag that starts on it`() {
        // O clique de uma linha toma o toque que desce; a linha com gesto e a rolagem tomam o movimento.
        assertFalse(change(x = 100f, wasPressed = false, consumed = true).takenByChild())
        assertFalse(change(x = 140f, wasPressed = true, consumed = false).takenByChild())
        assertTrue(change(x = 140f, wasPressed = true, consumed = true).takenByChild())
    }

    private fun change(
        x: Float,
        wasPressed: Boolean,
        consumed: Boolean,
    ) = PointerInputChange(
        id = PointerId(1),
        uptimeMillis = 16,
        position = Offset(x, 400f),
        pressed = true,
        previousUptimeMillis = 0,
        previousPosition = Offset(100f, 400f),
        previousPressed = wasPressed,
        isInitiallyConsumed = consumed,
    )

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
    fun `only the title of the open status shows, the others fade out before half way`() {
        assertEquals(1f, titleAlpha(1f), delta)
        assertEquals(0.5f, titleAlpha(0.75f), delta)
        assertEquals(0f, titleAlpha(0.5f), delta)
        assertEquals(0f, titleAlpha(0.2f), delta)
        assertEquals(0f, titleAlpha(0f), delta)
    }

    @Test
    fun `the title rises 10 dp as it opens`() {
        assertEquals(0f, titleOffsetDp(1f), delta)
        assertEquals(5f, titleOffsetDp(0.5f), delta)
        assertEquals(10f, titleOffsetDp(0f), delta)
    }

    @Test
    fun `the bar grows from 4 to 8 dp around its centre`() {
        assertEquals(4f, barHeightDp(0f), delta)
        assertEquals(6f, barHeightDp(0.5f), delta)
        assertEquals(8f, barHeightDp(1f), delta)
        assertEquals(2f, barTopMarginDp(0f), delta)
        assertEquals(1f, barTopMarginDp(0.5f), delta)
        assertEquals(0f, barTopMarginDp(1f), delta)
        // O centro fica parado: margem + metade da altura = 4 dp.
        for (a in listOf(0f, 0.3f, 1f)) assertEquals(4f, barTopMarginDp(a) + barHeightDp(a) / 2f, delta)
    }

    @Test
    fun `the bar takes 28 percent of the status colour closed and all of it open`() {
        assertEquals(0.28f, barToneFraction(0f), delta)
        assertEquals(0.64f, barToneFraction(0.5f), delta)
        assertEquals(1f, barToneFraction(1f), delta)
    }

    @Test
    fun `the segments are equal columns, whatever the counts`() {
        // 350 dp, três vãos de 4: sobram 338 para quatro colunas.
        val widths = segmentWidths(4, 350f)
        assertEquals(List(4) { 338f / 4f }, widths)
        assertEquals(350f - 12f, widths.sum(), delta)
    }

    @Test
    fun `one column takes the whole width and no column means no widths`() {
        assertEquals(listOf(350f), segmentWidths(1, 350f))
        assertEquals(emptyList<Float>(), segmentWidths(0, 350f))
    }

    @Test
    fun `content columns start at what they carry and grow by the same share of what is left`() {
        // Naturais de 60, 80 e 100 numa vista de 360 com 4 entre elas: ocupam 240 + 8 = 248, sobram 112, 37,33 para cada.
        val widths = contentColumnWidths(listOf(60f, 80f, 100f), viewport = 360f, gap = 4f)

        assertEquals(listOf(97.333f, 117.333f, 137.333f), widths.map { Math.round(it * 1000f) / 1000f })
        // O que cada uma cresce é igual, e a fileira preenche a vista inteira.
        assertEquals(widths[0] - 60f, widths[2] - 100f, delta)
        assertEquals(360f, widths.sum() + 2 * 4f, delta)
        assertEquals(360f, contentStripWidth(widths, 360f, 4f), delta)
    }

    @Test
    fun `content columns that do not fit do not grow, sit 4 apart and the strip grows past the view`() {
        val naturals = listOf(100f, 100f, 100f, 100f)
        val widths = contentColumnWidths(naturals, viewport = 350f, gap = 4f)
        val boxes = contentTabBoxes(widths, gap = 4f)

        assertEquals(naturals, widths)
        assertEquals(listOf(0f, 104f, 208f, 312f), boxes.map { it.left })
        assertEquals(412f, contentStripWidth(widths, 350f, 4f), delta)
        // Sem nenhuma coluna não há larguras.
        assertEquals(emptyList<Float>(), contentColumnWidths(emptyList(), 350f, 4f))
    }

    @Test
    fun `the segment spans the whole column, so the boxes touch the gaps and nothing is left over`() {
        val widths = contentColumnWidths(listOf(50f, 80f, 62f), viewport = 400f, gap = 4f)
        val boxes = contentTabBoxes(widths, gap = 4f)

        assertEquals(0f, boxes.first().left, delta)
        assertEquals(400f, boxes.last().left + boxes.last().width, delta)
        assertEquals(listOf(4f, 4f), boxes.zipWithNext { left, right -> right.left - (left.left + left.width) })
    }

    @Test
    fun `the content strip keeps the open column in view and stops at both ends`() {
        val widths = listOf(100f, 100f, 100f, 100f, 100f, 100f)
        val boxes = contentTabBoxes(widths, gap = 4f)
        val total = contentStripWidth(widths, 350f, 4f)

        assertEquals(0f, contentScrollOffset(boxes[0], 350f, total), delta)
        assertEquals(boxes[3].left + 50f - 175f, contentScrollOffset(boxes[3], 350f, total), delta)
        assertEquals(total - 350f, contentScrollOffset(boxes[5], 350f, total), delta)
        // Cabendo, não há deslocamento.
        val fitting = contentTabBoxes(contentColumnWidths(listOf(60f, 60f), 350f, 4f), gap = 4f)
        assertEquals(0f, contentScrollOffset(fitting[1], 350f, 350f), delta)
    }

    @Test
    fun `on a strip that scrolls sideways a drag on the bars is the strip's, but the edges and the title still page`() {
        val top = 44f

        fun zone(
            x: Float,
            y: Float,
        ) = pageDragZone(x = x, y = y, width = width, stripHeight = strip + top, edge = PAGE_EDGE_DP, scrollingStripTop = top)

        assertEquals(PageDragZone.Strip, zone(195f, top))
        assertEquals(PageDragZone.Strip, zone(195f, top + 30f))
        assertEquals(PageDragZone.Strip, zone(24f, top + 30f))
        // A borda da tela e o título (acima das barras) seguem trocando de página; o painel é do conteúdo.
        assertEquals(PageDragZone.Page, zone(10f, top + 30f))
        assertEquals(PageDragZone.Page, zone(380f, top + 30f))
        assertEquals(PageDragZone.Page, zone(195f, 20f))
        assertEquals(PageDragZone.Content, zone(195f, strip + top))
        assertEquals(PageDragZone.Content, zone(195f, 400f))
    }
}
