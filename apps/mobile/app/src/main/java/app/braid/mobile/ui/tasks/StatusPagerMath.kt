package app.braid.mobile.ui.tasks

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * As contas do seletor de status (Tarefas e Execuções): a posição fracionária das páginas, a cor que segue o dedo, o ponto onde a
 * página assenta e de onde um arrasto pode começar, mais o cabeçalho "D · Proporção" (título, barras em colunas iguais, tamanho e cor
 * das barras). É o `paint`, o `follow`, o `settle` e o `down` do canvas `StatusATarefas.dc.html` e o
 * `.dl`/`.sg` de `StatusDTarefas.dc.html`, em Kotlin e sem Compose, para a JVM testar. As larguras são em dp; a posição
 * ("position") é em páginas (0 é a primeira, 1 a segunda...), fora de 0..count-1 quando o dedo estica além das pontas.
 */

/** A faixa de cada lado da tela onde um arrasto começa a trocar de status, em dp. */
internal const val PAGE_EDGE_DP = 24f

/**
 * O que o arrasto que começou num ponto faz: na zona [Page] (a faixa e as bordas) ele troca de status assim que anda de lado, antes
 * de qualquer filho; na zona [Content] (o resto do painel) ele é de quem estiver sob o dedo e quiser: a linha com gesto, uma
 * rolagem, um botão. Só se ninguém tomar o arrasto de lado é que ele troca de status ([pageDragStep]).
 */
internal enum class PageDragZone { Page, Content }

/**
 * De onde um arrasto horizontal troca de status sem esperar ninguém: a faixa de glifos ([y] acima de [stripHeight]) ou a menos de
 * [edge] de uma borda da tela (a de largura [width]). Em qualquer outro ponto o arrasto é [PageDragZone.Content]: a linha com
 * paradas fica com o do meio dela, e o vazio do painel (o "Nenhuma tarefa aqui.", o espaço abaixo de uma lista curta até a barra)
 * troca de status. As medidas e o ponto vêm todos na mesma unidade (pixels ou dp).
 */
internal fun pageDragZone(
    x: Float,
    y: Float,
    width: Float,
    stripHeight: Float,
    edge: Float,
): PageDragZone = if (y < stripHeight || x < edge || x > width - edge) PageDragZone.Page else PageDragZone.Content

/** O que fazer com o toque que anda: [Wait] ainda não decidiu, [Take] o arrasto troca de status, [Yield] é de outro (rolagem, linha, filho). */
internal enum class PageDragStep { Wait, Take, Yield }

/**
 * Decide o arrasto a cada movimento. [consumed] é alguém já ter tomado o movimento (a linha com gesto, uma rolagem): o seletor
 * larga. Senão o movimento tem de passar de [slop] e ser mais horizontal que vertical para trocar de status; mais vertical que
 * horizontal deixa a rolagem e o puxar para recarregar inteiros. [dragX] e [dragY] são o que o dedo andou desde que desceu.
 */
internal fun pageDragStep(
    dragX: Float,
    dragY: Float,
    slop: Float,
    consumed: Boolean,
): PageDragStep =
    when {
        consumed -> PageDragStep.Yield
        abs(dragY) > slop && abs(dragY) > abs(dragX) -> PageDragStep.Yield
        abs(dragX) > slop && abs(dragX) >= abs(dragY) -> PageDragStep.Take
        else -> PageDragStep.Wait
    }

/** Até onde o dedo estica além da primeira e da última página: só esta fração do que andou (o elástico). */
internal const val PAGE_RUBBER_BAND = 0.3f

/** A posição que o elástico desenha para a posição crua [raw]: dentro das páginas, ela mesma; fora, só [PAGE_RUBBER_BAND] do excesso. */
internal fun rubberBand(
    raw: Float,
    count: Int,
): Float {
    val last = (count - 1).toFloat()
    return when {
        raw < 0f -> raw * PAGE_RUBBER_BAND
        raw > last -> last + (raw - last) * PAGE_RUBBER_BAND
        else -> raw
    }
}

/**
 * Onde a lista está com o dedo andado [dragPx] (com sinal, para a direita é positivo) desde que o arrasto começou em [base], numa tela
 * de [widthPx]: arrastar para a esquerda avança a página, com o elástico nas pontas.
 */
internal fun pageDragPosition(
    base: Float,
    dragPx: Float,
    widthPx: Float,
    count: Int,
): Float = rubberBand(base - dragPx / widthPx, count)

/** Um arremesso mais rápido que isto (dp por milissegundo, ou 300 dp/s) decide a página; abaixo, vale a mais próxima. */
internal const val PAGE_FLING_DP_PER_MS = 0.3f

/**
 * A página onde a lista assenta ao soltar: a mais próxima de [position] ou, num arremesso para a esquerda ([velocity] menor que
 * -0.3 dp/ms), a seguinte, e para a direita a anterior, nunca fora de 0..count-1. [velocity] é a do dedo, com sinal.
 */
internal fun settleTarget(
    position: Float,
    velocity: Float,
    count: Int,
): Int {
    val target =
        when {
            velocity < -PAGE_FLING_DP_PER_MS -> floor(position).toInt() + 1
            velocity > PAGE_FLING_DP_PER_MS -> ceil(position).toInt() - 1
            else -> Math.round(position)
        }
    return target.coerceIn(0, count - 1)
}

/**
 * O tempo da animação até a página [to] saindo de [from]: [baseMs] mais [stepMs] por página, no máximo [maxMs]. Os três são os
 * tokens `pageSettle`, `pageSettleStep` e `pageSettleMax` de `Motion`, já na escala (300, 90 e 520 ms antes dela).
 */
internal fun settleMs(
    from: Float,
    to: Int,
    baseMs: Int,
    stepMs: Int,
    maxMs: Int,
): Int = min(maxMs.toFloat(), baseMs + abs(to - from) * stepMs).roundToInt()

/** O quanto a coluna [index] está aberta: 1 com a lista nela, 0 a uma página ou mais de distância, linear no meio. */
internal fun activeness(
    position: Float,
    index: Int,
): Float = max(0f, 1f - abs(position - index))

/** O quanto o título do status aparece: `clamp((a - 0,5) · 2)`; só o título mais perto da página aberta se vê, os outros somem antes da metade. */
internal fun titleAlpha(activeness: Float): Float = ((activeness - 0.5f) * 2f).coerceIn(0f, 1f)

/** O quanto o título ainda está abaixo do lugar dele, em dp: `(1 - a) · 10`; ele sobe até 0 conforme abre. */
internal fun titleOffsetDp(activeness: Float): Float = (1f - activeness) * TITLE_RISE_DP

internal const val TITLE_RISE_DP = 10f

/** A barra do segmento tem 4 dp fechada e 8 dp aberta (`4 + 4a`), e a margem de cima (`2 - 2a`) a faz crescer em volta do centro. */
internal fun barHeightDp(activeness: Float): Float = 4f + 4f * activeness

internal fun barTopMarginDp(activeness: Float): Float = 2f - 2f * activeness

/** O quanto da cor do status a barra leva sobre o fundo: `0,28 + 0,72 · a` (a fechada já aparece, a aberta é cheia). */
internal fun barToneFraction(activeness: Float): Float = 0.28f + 0.72f * activeness

/** O vão entre os segmentos, em dp. */
internal const val SEGMENT_GAP_DP = 4f

/**
 * A largura de cada um dos [count] segmentos da barra em [totalDp]: colunas iguais ("D · Proporção" com colunas iguais), o que
 * sobra depois dos [SEGMENT_GAP_DP] entre eles dividido por igual, seja qual for a contagem de cada status.
 */
internal fun segmentWidths(
    count: Int,
    totalDp: Float,
): List<Float> {
    if (count <= 0) return emptyList()
    return List(count) { (totalDp - SEGMENT_GAP_DP * (count - 1)) / count }
}

/*
 * A faixa de largura pelo conteúdo (Artefatos, ADR 0048): cada coluna tem a largura do que leva (o glifo, a contagem e o respiro dos
 * lados) e o espaço que sobra se reparte igual entre as colunas e as pontas (`space-evenly`); sem sobra, a faixa é mais larga que a
 * vista e anda de lado. O fio de baixo acompanha a caixa medida da coluna aberta. As medidas vêm todas na mesma unidade.
 */

/** A margem de cada lado de uma coluna da faixa de conteúdo: 2 dp de cada lado dão os 4 dp entre as colunas quando não sobra espaço. */
internal const val CONTENT_TAB_MARGIN_DP = 2f

/** O respiro dos dois lados do conteúdo de uma coluna da faixa de conteúdo, em dp. */
internal const val CONTENT_TAB_PADDING_DP = 14f

/** A caixa de uma coluna na faixa: onde começa ([left]) e quanto ocupa ([width]). */
internal data class StatusBox(
    val left: Float,
    val width: Float,
)

/** A largura que as colunas de [widths] ocupam, com [margin] de cada lado de cada uma, sem a sobra da vista. */
private fun contentRowWidth(
    widths: List<Float>,
    margin: Float,
): Float = widths.sum() + 2f * margin * widths.size

/** A largura da faixa: a da vista, ou a do que as colunas ocupam se for maior (aí ela anda de lado). */
internal fun contentStripWidth(
    widths: List<Float>,
    viewport: Float,
    margin: Float,
): Float = max(viewport, contentRowWidth(widths, margin))

/**
 * Onde cada coluna de [widths] começa dentro da faixa de largura [viewport]: a sobra se divide em partes iguais antes da primeira, entre
 * as colunas e depois da última (`Arrangement.SpaceEvenly`); sem sobra, as colunas ficam coladas, só com as margens.
 */
internal fun contentTabBoxes(
    widths: List<Float>,
    viewport: Float,
    margin: Float,
): List<StatusBox> {
    if (widths.isEmpty()) return emptyList()
    val gap = max(0f, (viewport - contentRowWidth(widths, margin)) / (widths.size + 1))
    var cursor = gap
    return widths.map { width ->
        val box = StatusBox(cursor + margin, width)
        cursor += margin + width + margin + gap
        box
    }
}

/**
 * O fio sob a faixa de conteúdo: a caixa da coluna aberta e, entre duas colunas, a interpolada entre as duas caixas pela fração da
 * [position]. Além das pontas o fio fica na primeira ou na última caixa (o elástico só mexe a lista).
 */
internal fun contentIndicator(
    position: Float,
    boxes: List<StatusBox>,
): StatusBox? {
    if (boxes.isEmpty()) return null
    val inside = position.coerceIn(0f, (boxes.size - 1).toFloat())
    val low = floor(inside).toInt()
    val high = min(low + 1, boxes.size - 1)
    val fraction = inside - low
    val from = boxes[low]
    val to = boxes[high]
    return StatusBox(from.left + (to.left - from.left) * fraction, from.width + (to.width - from.width) * fraction)
}

/** Onde a faixa de conteúdo para quando [box] fica no meio da vista: de 0 até o que sobra da faixa de largura [total] além da vista. */
internal fun contentScrollOffset(
    box: StatusBox,
    viewport: Float,
    total: Float,
): Float = (box.left + box.width / 2f - viewport / 2f).coerceIn(0f, max(0f, total - viewport))
