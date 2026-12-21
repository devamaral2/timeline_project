package app.braid.mobile.domain.computer

import kotlin.math.abs
import kotlin.math.hypot

private const val LEFT_BUTTON = 1
private const val RIGHT_BUTTON = 4
private const val WHEEL_UP = 8
private const val WHEEL_DOWN = 16
private const val WHEEL_LEFT = 32
private const val WHEEL_RIGHT = 64

/** Um dedo na área da tela. */
data class Finger(
    val x: Float,
    val y: Float,
)

/**
 * Os gestos do dedo sobre a tela. Com o controle: toque é clique, toque demorado é o botão direito, arrastar um dedo segura o
 * botão, dois dedos rolam. Dois dedos abrindo ou fechando aproximam a imagem; aproximada, eles a arrastam e só rolam o
 * computador na borda. Sem o controle nada vai ao computador: os dedos só movem e aproximam a imagem.
 *
 * [slop] é o quanto um dedo anda sem deixar de ser um toque, e [wheelStep] o caminho de um passo da roda, em pixels da área.
 */
class ScreenGestures(
    private val slop: Float,
    private val wheelStep: Float,
    private val pointer: (buttons: Int, x: Int, y: Int) -> Unit,
) {
    var viewport: ScreenViewport? = null
    var controlling = false

    private enum class Mode { Idle, Pressed, Dragging, Panning, Pinching, Done }

    private var mode = Mode.Idle
    private var start = Finger(0f, 0f)
    private var last = Finger(0f, 0f)
    private var startSpread = 0f
    private var spread = 0f
    private var zooming = false
    private var wheelX = 0f
    private var wheelY = 0f

    /** Um toque demorado ainda pode virar botão direito? */
    val awaitsLongPress: Boolean get() = mode == Mode.Pressed && controlling

    fun down(finger: Finger) {
        mode = Mode.Pressed
        start = finger
        last = finger
    }

    fun secondDown(
        first: Finger,
        second: Finger,
    ) {
        if (mode == Mode.Dragging) send(0, last)
        mode = Mode.Pinching
        last = middle(first, second)
        startSpread = distance(first, second)
        spread = startSpread
        zooming = false
        wheelX = 0f
        wheelY = 0f
    }

    fun move(fingers: List<Finger>) {
        val finger = fingers.firstOrNull() ?: return
        when (mode) {
            Mode.Pressed ->
                if (distance(start, finger) > slop) {
                    if (controlling) {
                        send(0, start)
                        send(LEFT_BUTTON, start)
                        send(LEFT_BUTTON, finger)
                        mode = Mode.Dragging
                    } else {
                        mode = Mode.Panning
                        pan(finger.x - start.x, finger.y - start.y)
                    }
                    last = finger
                }
            Mode.Dragging -> {
                send(LEFT_BUTTON, finger)
                last = finger
            }
            Mode.Panning -> {
                pan(finger.x - last.x, finger.y - last.y)
                last = finger
            }
            Mode.Pinching -> if (fingers.size >= 2) pinch(fingers[0], fingers[1])
            Mode.Idle, Mode.Done -> Unit
        }
    }

    fun longPress() {
        if (!awaitsLongPress) return
        click(RIGHT_BUTTON, start)
        mode = Mode.Done
    }

    /** Um dos dois dedos saiu: o que resta não vira clique nem arrasto. */
    fun oneOfTwoUp() {
        mode = Mode.Done
    }

    fun up(finger: Finger) {
        when (mode) {
            Mode.Pressed -> if (controlling) click(LEFT_BUTTON, finger)
            Mode.Dragging -> send(0, finger)
            else -> Unit
        }
        mode = Mode.Idle
    }

    fun cancel() {
        if (mode == Mode.Dragging) send(0, last)
        mode = Mode.Idle
    }

    private fun pinch(
        first: Finger,
        second: Finger,
    ) {
        val center = middle(first, second)
        val next = distance(first, second)
        if (!zooming && abs(next - startSpread) > slop * 2) zooming = true
        if (zooming && spread > 0f) viewport = viewport?.zoomed(next / spread, center.x, center.y)
        spread = next
        val (restX, restY) = pan(center.x - last.x, center.y - last.y)
        last = center
        // Durante a aproximação os dedos escorregam: isso não é rolagem.
        if (!zooming && controlling) scroll(restX, restY, center)
    }

    private fun pan(
        dx: Float,
        dy: Float,
    ): Pair<Float, Float> {
        val current = viewport ?: return dx to dy
        val (next, restX, restY) = current.panned(dx, dy)
        viewport = next
        return restX to restY
    }

    /** A rolagem segue o dedo: ele sobe, a página desce. */
    private fun scroll(
        dx: Float,
        dy: Float,
        at: Finger,
    ) {
        wheelX += dx
        wheelY += dy
        while (abs(wheelY) >= wheelStep) {
            click(if (wheelY < 0) WHEEL_DOWN else WHEEL_UP, at)
            wheelY -= if (wheelY < 0) -wheelStep else wheelStep
        }
        while (abs(wheelX) >= wheelStep) {
            click(if (wheelX < 0) WHEEL_RIGHT else WHEEL_LEFT, at)
            wheelX -= if (wheelX < 0) -wheelStep else wheelStep
        }
    }

    private fun click(
        button: Int,
        finger: Finger,
    ) {
        send(0, finger)
        send(button, finger)
        send(0, finger)
    }

    private fun send(
        buttons: Int,
        finger: Finger,
    ) {
        if (!controlling) return
        val (x, y) = viewport?.toScreen(finger.x, finger.y) ?: return
        pointer(buttons, x, y)
    }

    private fun middle(
        first: Finger,
        second: Finger,
    ) = Finger((first.x + second.x) / 2, (first.y + second.y) / 2)

    private fun distance(
        first: Finger,
        second: Finger,
    ) = hypot(first.x - second.x, first.y - second.y)
}
