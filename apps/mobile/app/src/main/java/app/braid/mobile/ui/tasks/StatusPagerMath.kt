package app.braid.mobile.ui.tasks

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * As contas do seletor de status (Tarefas e Execuções): a posição fracionária das páginas, a cor que segue o dedo, o ponto onde a
 * página assenta e de onde um arrasto pode começar, mais o cabeçalho "D · Proporção" (título, barras proporcionais, tamanho e cor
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

/** A largura mínima de um segmento e o vão entre eles, em dp. */
internal const val SEGMENT_MIN_DP = 44f
internal const val SEGMENT_GAP_DP = 4f

/**
 * A largura de cada segmento da barra de proporção em [totalDp]: o `flex: <contagem> 1 44px` do canvas. Todo segmento parte de
 * [SEGMENT_MIN_DP] (uma contagem 0 fica com isso) e o que sobra depois dos vãos divide-se pelas contagens. Se nem os mínimos
 * cabem, todos encolhem igual. Sem nenhuma contagem não há quem cresça e cada segmento fica no mínimo, como no CSS.
 */
internal fun segmentWidths(
    counts: List<Int>,
    totalDp: Float,
): List<Float> {
    if (counts.isEmpty()) return emptyList()
    val room = totalDp - SEGMENT_GAP_DP * (counts.size - 1)
    val free = room - SEGMENT_MIN_DP * counts.size
    if (free < 0f) return counts.map { room / counts.size }
    val sum = counts.sumOf { it.coerceAtLeast(0) }
    if (sum == 0) return counts.map { SEGMENT_MIN_DP }
    return counts.map { SEGMENT_MIN_DP + free * it.coerceAtLeast(0) / sum }
}
