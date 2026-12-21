package app.braid.mobile.ui.computer

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.text.InputType
import android.view.HapticFeedbackConstants
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import androidx.core.content.getSystemService
import app.braid.mobile.domain.computer.Finger
import app.braid.mobile.domain.computer.KeyStroke
import app.braid.mobile.domain.computer.Keysym
import app.braid.mobile.domain.computer.RemoteTyping
import app.braid.mobile.domain.computer.RfbFramebuffer
import app.braid.mobile.domain.computer.ScreenGestures
import app.braid.mobile.domain.computer.ScreenViewport
import app.braid.mobile.domain.computer.keyStrokeOf

/** O caminho do dedo que vale um passo da roda. */
private const val WHEEL_STEP_DP = 40f

/**
 * A imagem do computador, e o dedo e o teclado sobre ela. Só desenha o que já está na memória: não navega, não lê arquivo,
 * não guarda o que se digita e nada daqui vai para log.
 */
@SuppressLint("ViewConstructor")
internal class RemoteScreenView(
    context: Context,
    onPointer: (buttons: Int, x: Int, y: Int) -> Unit,
    private val onType: (List<KeyStroke>) -> Unit,
) : View(context) {
    private val gestures =
        ScreenGestures(
            slop = ViewConfiguration.get(context).scaledTouchSlop.toFloat(),
            wheelStep = WHEEL_STEP_DP * resources.displayMetrics.density,
            pointer = onPointer,
        )
    private val typing = RemoteTyping()
    private var source: RfbFramebuffer? = null
    private var bitmap: Bitmap? = null
    private var revision = -1L
    private val placement = Matrix()
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val longPress =
        Runnable {
            if (gestures.awaitsLongPress) performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            gestures.longPress()
        }

    init {
        isFocusable = true
        isFocusableInTouchMode = true
        // O que se digita no computador não é do preenchimento automático nem da captura de conteúdo do aparelho.
        importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        setOnTouchListener { _, motion -> touch(motion) }
    }

    fun show(
        framebuffer: RfbFramebuffer?,
        revision: Long,
        controlling: Boolean,
    ) {
        if (gestures.controlling && !controlling) {
            removeCallbacks(longPress)
            gestures.cancel()
            typing.finish()
            hideKeyboard()
        }
        gestures.controlling = controlling
        if (framebuffer === source && revision == this.revision) return
        this.revision = revision
        if (framebuffer !== source) {
            source = framebuffer
            bitmap = framebuffer?.let { Bitmap.createBitmap(it.width, it.height, Bitmap.Config.ARGB_8888) }
            place()
        }
        val target = bitmap
        framebuffer?.read { pixels -> target?.setPixels(pixels, 0, framebuffer.width, 0, 0, framebuffer.width, framebuffer.height) }
        invalidate()
    }

    fun showKeyboard() {
        if (!gestures.controlling) return
        requestFocus()
        val keyboard = context.getSystemService<InputMethodManager>() ?: return
        // A vista pode ter ganhado o foco antes do controle, quando ainda não aceitava texto.
        keyboard.restartInput(this)
        keyboard.showSoftInput(this, 0)
    }

    private fun hideKeyboard() {
        context.getSystemService<InputMethodManager>()?.hideSoftInputFromWindow(windowToken, 0)
    }

    /** A imagem na área de agora, mantendo a aproximação quando a tela é a mesma. */
    private fun place() {
        val screen = source ?: return
        if (width == 0 || height == 0) return
        val old = gestures.viewport?.takeIf { it.screenWidth == screen.width && it.screenHeight == screen.height }
        gestures.viewport =
            ScreenViewport.of(
                width.toFloat(),
                height.toFloat(),
                screen.width,
                screen.height,
                old?.zoom ?: 1f,
                old?.left ?: 0f,
                old?.top ?: 0f,
            )
    }

    override fun onSizeChanged(
        w: Int,
        h: Int,
        oldw: Int,
        oldh: Int,
    ) {
        place()
    }

    override fun onDraw(canvas: Canvas) {
        val image = bitmap ?: return
        val viewport = gestures.viewport ?: return
        placement.setScale(viewport.scale, viewport.scale)
        placement.postTranslate(viewport.left, viewport.top)
        canvas.drawBitmap(image, placement, paint)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(longPress)
        super.onDetachedFromWindow()
    }

    private fun touch(motion: MotionEvent): Boolean {
        fun finger(index: Int) = Finger(motion.getX(index), motion.getY(index))
        when (motion.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                gestures.down(finger(0))
                postDelayed(longPress, ViewConfiguration.getLongPressTimeout().toLong())
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                removeCallbacks(longPress)
                if (motion.pointerCount == 2) gestures.secondDown(finger(0), finger(1))
            }
            MotionEvent.ACTION_MOVE -> {
                gestures.move(List(motion.pointerCount, ::finger))
                if (!gestures.awaitsLongPress) removeCallbacks(longPress)
            }
            MotionEvent.ACTION_POINTER_UP -> gestures.oneOfTwoUp()
            MotionEvent.ACTION_UP -> {
                removeCallbacks(longPress)
                gestures.up(finger(0))
                performClick()
            }
            MotionEvent.ACTION_CANCEL -> {
                removeCallbacks(longPress)
                gestures.cancel()
            }
        }
        invalidate()
        return true
    }

    override fun onCheckIsTextEditor() = gestures.controlling

    /**
     * Um teclado sem correção, sugestão nem aprendizado (o que se digita pode ser uma senha) e sem guardar texto: cada coisa
     * escrita vira tecla na hora. O apagar e o Enter chegam como tecla, em [onKeyDown].
     */
    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        if (!gestures.controlling) return null
        outAttrs.inputType =
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        outAttrs.imeOptions =
            EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_FULLSCREEN or
            EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_ACTION_NONE
        typing.finish()
        return object : BaseInputConnection(this, false) {
            override fun commitText(
                text: CharSequence,
                newCursorPosition: Int,
            ) = type(typing.commit(text.toString()))

            override fun setComposingText(
                text: CharSequence,
                newCursorPosition: Int,
            ) = type(typing.compose(text.toString()))

            override fun finishComposingText(): Boolean {
                typing.finish()
                return true
            }

            override fun deleteSurroundingText(
                beforeLength: Int,
                afterLength: Int,
            ) = type(typing.delete(beforeLength, afterLength))

            override fun deleteSurroundingTextInCodePoints(
                beforeLength: Int,
                afterLength: Int,
            ) = deleteSurroundingText(beforeLength, afterLength)

            override fun performEditorAction(actionCode: Int) = type(listOf(KeyStroke(Keysym.RETURN)))
        }
    }

    private fun type(strokes: List<KeyStroke>): Boolean {
        onType(strokes)
        return true
    }

    override fun onKeyDown(
        keyCode: Int,
        key: KeyEvent,
    ): Boolean {
        val stroke =
            when (keyCode) {
                KeyEvent.KEYCODE_DEL -> KeyStroke(Keysym.BACKSPACE)
                KeyEvent.KEYCODE_FORWARD_DEL -> KeyStroke(Keysym.DELETE)
                KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> KeyStroke(Keysym.RETURN)
                KeyEvent.KEYCODE_TAB -> KeyStroke(Keysym.TAB)
                else ->
                    key.unicodeChar
                        .takeIf { it != 0 && it and KeyCharacterMap.COMBINING_ACCENT == 0 }
                        ?.let(::keyStrokeOf)
            }
        if (stroke == null || !gestures.controlling) return super.onKeyDown(keyCode, key)
        typing.finish()
        return type(listOf(stroke))
    }
}
