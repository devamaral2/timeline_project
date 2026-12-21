package app.braid.mobile.domain.computer

/*
 * O teclado do celular virado em teclas do computador. O box tem o teclado americano mais os acentos do
 * `apps/agent-box/src/screen/keymap.ts`, e digita-se como o `smoke-image.mjs` prova: o keysym do caractere, com o Shift onde
 * aquele teclado o pede.
 */

object Keysym {
    const val BACKSPACE = 0xff08
    const val TAB = 0xff09
    const val RETURN = 0xff0d
    const val SHIFT = 0xffe1
    const val DELETE = 0xffff
    const val EURO = 0x20ac
}

/** Uma tecla a apertar e soltar, com o Shift junto quando [shift]. */
data class KeyStroke(
    val keysym: Int,
    val shift: Boolean = false,
) {
    /** Sem o que foi digitado: nada disso vai parar num log. */
    override fun toString() = "KeyStroke"
}

/** Os símbolos da segunda camada: os do teclado americano e os pares sem letra do mapa de acentos. */
private const val SHIFTED = "~!@#\$%^&*()_+{}|:\"<>?º°¡£"

/** A tecla de um caractere, ou nada para o que não se digita (controles fora a tabulação e a quebra de linha). */
fun keyStrokeOf(codePoint: Int): KeyStroke? =
    when {
        codePoint == '\n'.code -> KeyStroke(Keysym.RETURN)
        codePoint == '\t'.code -> KeyStroke(Keysym.TAB)
        Character.isISOControl(codePoint) -> null
        codePoint == '€'.code -> KeyStroke(Keysym.EURO)
        else ->
            KeyStroke(
                keysym = if (codePoint < 0x100) codePoint else 0x01000000 + codePoint,
                shift = Character.isUpperCase(codePoint) || (codePoint < 0x100 && codePoint.toChar() in SHIFTED),
            )
    }

private fun String.codePointList(): List<Int> = codePoints().toArray().toList()

/**
 * O que o teclado do celular escreve, já no computador. O texto que ele ainda compõe (acento morto, sugestão) é digitado na
 * hora, e cada mudança apaga só o que deixou de valer.
 */
class RemoteTyping {
    private var composing = emptyList<Int>()

    fun compose(text: String): List<KeyStroke> {
        val next = text.codePointList()
        var same = 0
        while (same < composing.size && same < next.size && composing[same] == next[same]) same++
        val strokes = List(composing.size - same) { KeyStroke(Keysym.BACKSPACE) } + next.drop(same).mapNotNull(::keyStrokeOf)
        composing = next
        return strokes
    }

    fun commit(text: String): List<KeyStroke> = compose(text).also { finish() }

    /** O que estava em composição fica como está. */
    fun finish() {
        composing = emptyList()
    }

    fun delete(
        before: Int,
        after: Int,
    ): List<KeyStroke> {
        finish()
        return List(before.coerceIn(0, MAX_DELETE)) { KeyStroke(Keysym.BACKSPACE) } +
            List(after.coerceIn(0, MAX_DELETE)) { KeyStroke(Keysym.DELETE) }
    }

    private companion object {
        const val MAX_DELETE = 200
    }
}
