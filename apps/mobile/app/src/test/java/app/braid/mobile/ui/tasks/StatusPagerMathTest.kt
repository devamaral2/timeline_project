package app.braid.mobile.ui.tasks

import org.junit.Assert.assertEquals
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
    fun `with anywhere a drag from the middle of the list pages too`() {
        assertEquals(PageDragZone.Row, pageDragZone(x = 195f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP))
        assertEquals(
            PageDragZone.Page,
            pageDragZone(x = 195f, y = 400f, width = width, stripHeight = strip, edge = PAGE_EDGE_DP, anywhere = true),
        )
    }

    @Test
    fun `the strip columns share the width and never go under 44, then the strip scrolls`() {
        assertEquals(97.5f, stripColumnWidth(width = 350f + 40f, count = 4), delta)
        assertEquals(350f / 7f, stripColumnWidth(width = 350f, count = 7), delta)
        // 9 colunas já não cabem a 44: a faixa passa a ser mais larga que a vista.
        assertEquals(44f, stripColumnWidth(width = 350f, count = 9), delta)
        assertEquals(44f, stripColumnWidth(width = 350f, count = 15), delta)
    }

    @Test
    fun `the open column is centred in the view and the offset stops at both ends`() {
        val viewport = 350f
        val column = 44f
        // 15 colunas: a faixa tem 660, sobram 310.
        assertEquals(0f, stripScrollOffset(0, column, viewport, 15), delta)
        assertEquals(0f, stripScrollOffset(3, column, viewport, 15), delta)
        assertEquals(7 * 44f + 22f - 175f, stripScrollOffset(7, column, viewport, 15), delta)
        assertEquals(310f, stripScrollOffset(14, column, viewport, 15), delta)
        // Cabendo, não há deslocamento.
        assertEquals(0f, stripScrollOffset(3, 87.5f, viewport, 4), delta)
    }

    @Test
    fun `content columns split what is left evenly, before the first, between and after the last`() {
        // 3 colunas de 60, margem de 2 de cada lado: ocupam 3 * 64 = 192 de uma vista de 360, sobram 168 em 4 partes de 42.
        val boxes = contentTabBoxes(listOf(60f, 60f, 60f), viewport = 360f, margin = 2f)

        assertEquals(listOf(44f, 150f, 256f), boxes.map { it.left })
        assertEquals(listOf(60f, 60f, 60f), boxes.map { it.width })
        assertEquals(360f, contentStripWidth(listOf(60f, 60f, 60f), 360f, 2f), delta)
    }

    @Test
    fun `content columns take the width of what they carry, not an equal share`() {
        val boxes = contentTabBoxes(listOf(50f, 80f, 62f), viewport = 400f, margin = 2f)

        assertEquals(listOf(50f, 80f, 62f), boxes.map { it.width })
        // Os intervalos entre as caixas são iguais (o espaço que sobra se reparte igual).
        val gaps = boxes.zipWithNext { left, right -> right.left - (left.left + left.width) }
        assertEquals(gaps[0], gaps[1], delta)
        assertEquals(boxes[0].left - 2f, 400f - (boxes[2].left + boxes[2].width) - 2f, delta)
    }

    @Test
    fun `content columns that do not fit sit side by side with 4 between them and the strip grows past the view`() {
        val widths = listOf(100f, 100f, 100f, 100f)
        val boxes = contentTabBoxes(widths, viewport = 350f, margin = 2f)

        assertEquals(listOf(2f, 106f, 210f, 314f), boxes.map { it.left })
        assertEquals(416f, contentStripWidth(widths, 350f, 2f), delta)
    }

    @Test
    fun `the content line follows the open column box and slides between two boxes`() {
        val boxes = contentTabBoxes(listOf(50f, 80f, 62f), viewport = 400f, margin = 2f)

        assertEquals(boxes[1], contentIndicator(1f, boxes))
        val middle = contentIndicator(0.5f, boxes)!!
        assertEquals((boxes[0].left + boxes[1].left) / 2f, middle.left, delta)
        assertEquals(65f, middle.width, delta)
        // Além das pontas o fio fica na primeira ou na última caixa.
        assertEquals(boxes[0], contentIndicator(-0.4f, boxes))
        assertEquals(boxes[2], contentIndicator(2.6f, boxes))
        assertEquals(null, contentIndicator(0f, emptyList()))
    }

    @Test
    fun `the content strip keeps the open column in view and stops at both ends`() {
        val widths = listOf(100f, 100f, 100f, 100f, 100f, 100f)
        val boxes = contentTabBoxes(widths, viewport = 350f, margin = 2f)
        val total = contentStripWidth(widths, 350f, 2f)

        assertEquals(0f, contentScrollOffset(boxes[0], 350f, total), delta)
        assertEquals(boxes[3].left + 50f - 175f, contentScrollOffset(boxes[3], 350f, total), delta)
        assertEquals(total - 350f, contentScrollOffset(boxes[5], 350f, total), delta)
        // Cabendo, não há deslocamento.
        val fitting = contentTabBoxes(listOf(60f, 60f), viewport = 350f, margin = 2f)
        assertEquals(0f, contentScrollOffset(fitting[1], 350f, 350f), delta)
    }
}
