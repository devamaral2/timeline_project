package app.braid.mobile.domain.computer

/** O zoom máximo sobre a tela encaixada na área. */
const val MAX_ZOOM = 6f

/**
 * Onde a imagem do computador ([screenWidth] x [screenHeight]) aparece na área do app: encaixada inteira no zoom 1, centrada no
 * eixo em que sobra espaço e presa às bordas no eixo em que falta.
 */
class ScreenViewport private constructor(
    val viewWidth: Float,
    val viewHeight: Float,
    val screenWidth: Int,
    val screenHeight: Int,
    val zoom: Float,
    val left: Float,
    val top: Float,
) {
    val scale: Float = fit(viewWidth, viewHeight, screenWidth, screenHeight) * zoom

    /** O ponto do computador sob o ponto da área, sempre dentro da tela. */
    fun toScreen(
        x: Float,
        y: Float,
    ): Pair<Int, Int> = pixel(x - left, screenWidth) to pixel(y - top, screenHeight)

    /** A folga cobre o erro da conta em ponto flutuante: 719,9999 é o pixel 720. */
    private fun pixel(
        offset: Float,
        size: Int,
    ) = (offset / scale + 0.001f).toInt().coerceIn(0, size - 1)

    /** Aproxima ou afasta mantendo sob o dedo ([focusX], [focusY]) o mesmo ponto da tela. */
    fun zoomed(
        factor: Float,
        focusX: Float,
        focusY: Float,
    ): ScreenViewport {
        val next = (zoom * factor).coerceIn(1f, MAX_ZOOM)
        val ratio = next / zoom
        return placed(next, focusX - (focusX - left) * ratio, focusY - (focusY - top) * ratio)
    }

    /** Arrasta a imagem; devolve também o quanto ela não pôde andar, que o gesto transforma em rolagem do computador. */
    fun panned(
        dx: Float,
        dy: Float,
    ): Triple<ScreenViewport, Float, Float> {
        val next = placed(zoom, left + dx, top + dy)
        return Triple(next, dx - (next.left - left), dy - (next.top - top))
    }

    private fun placed(
        zoom: Float,
        left: Float,
        top: Float,
    ) = of(viewWidth, viewHeight, screenWidth, screenHeight, zoom, left, top)

    companion object {
        private fun fit(
            viewWidth: Float,
            viewHeight: Float,
            screenWidth: Int,
            screenHeight: Int,
        ) = minOf(viewWidth / screenWidth, viewHeight / screenHeight)

        private fun axis(
            view: Float,
            content: Float,
            wanted: Float,
        ) = if (content <= view) (view - content) / 2 else wanted.coerceIn(view - content, 0f)

        fun of(
            viewWidth: Float,
            viewHeight: Float,
            screenWidth: Int,
            screenHeight: Int,
            zoom: Float = 1f,
            left: Float = 0f,
            top: Float = 0f,
        ): ScreenViewport {
            val scale = fit(viewWidth, viewHeight, screenWidth, screenHeight) * zoom
            return ScreenViewport(
                viewWidth,
                viewHeight,
                screenWidth,
                screenHeight,
                zoom,
                axis(viewWidth, screenWidth * scale, left),
                axis(viewHeight, screenHeight * scale, top),
            )
        }
    }
}
