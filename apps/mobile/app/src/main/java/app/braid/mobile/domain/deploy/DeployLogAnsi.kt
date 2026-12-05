package app.braid.mobile.domain.deploy

/**
 * As cores do terminal no log da etapa de deploy (ADR 0031), porta literal de `apps/web/src/lib/deploy/ansi.ts`: o texto
 * vira peças (texto com tom, quebra de linha, retorno de carro) e o tom é um dos cinco do tema. Os demais escapes são
 * descartados. Conferida contra a fixture `deploy-log-model` gerada da função TS.
 *
 * O índice anda por `Char` e `code`, como o `charCodeAt` do JS (as duas strings são UTF-16): não troque por pontos de código.
 */
enum class DeployLogTone(
    val code: String,
) {
    Plain("plain"),
    Success("success"),
    Warning("warning"),
    Failure("failure"),
    Dim("dim"),
    ;

    companion object {
        fun fromCode(code: String): DeployLogTone = entries.firstOrNull { it.code == code } ?: error("Tom de log desconhecido: $code")
    }
}

/** Uma peça do texto lido: um trecho com o tom dele, o fim de uma linha ou um retorno de carro (volta ao começo da linha). */
sealed interface AnsiPiece {
    data class Text(
        val text: String,
        val tone: DeployLogTone,
    ) : AnsiPiece

    data object Newline : AnsiPiece

    data object Return : AnsiPiece
}

/** O que o terminal lembra de um trecho para o seguinte: a cor e o esmaecido ligados e o escape (ou retorno de carro) cortado no fim. */
data class AnsiState(
    val color: DeployLogTone? = null,
    val faint: Boolean = false,
    val rest: String = "",
)

data class AnsiRead(
    val pieces: List<AnsiPiece>,
    val state: AnsiState,
)

val INITIAL_ANSI_STATE = AnsiState()

/** Um escape aberto que passa disto sem fechar é descartado, para um log estranho não crescer a memória sem limite. */
private const val MAX_OPEN_ESCAPE = 4096

private const val ESC = '\u001b'
private const val BEL = '\u0007'
private const val DEL_CODE = 0x7f
private const val SPACE_CODE = 0x20

/** As oito cores base (30 a 37 e 90 a 97, na ordem preto, vermelho, verde, amarelo, azul, magenta, ciano, branco). */
private val BASE_TONES: List<DeployLogTone> =
    listOf(
        DeployLogTone.Dim,
        DeployLogTone.Failure,
        DeployLogTone.Success,
        DeployLogTone.Warning,
        DeployLogTone.Plain,
        DeployLogTone.Plain,
        DeployLogTone.Plain,
        DeployLogTone.Plain,
    )

private fun toneOf(state: AnsiState): DeployLogTone = state.color ?: if (state.faint) DeployLogTone.Dim else DeployLogTone.Plain

/**
 * O `Number.parseInt` do JS: espaços à esquerda, sinal opcional e os dígitos do começo ("38:2" lê 38); sem dígito, `null`
 * (o NaN, contra o qual toda comparação é falsa). Passa de 18 dígitos vira o maior Long: nenhum código de cor chega lá.
 */
internal fun jsParseInt(text: String): Long? {
    var index = 0
    while (index < text.length && text[index].isWhitespace()) index += 1
    var negative = false
    if (index < text.length && (text[index] == '-' || text[index] == '+')) {
        negative = text[index] == '-'
        index += 1
    }
    val start = index
    while (index < text.length && text[index] in '0'..'9') index += 1
    if (index == start) return null
    val digits = text.substring(start, index).trimStart('0')
    val value = if (digits.length > 18) Long.MAX_VALUE else digits.ifEmpty { "0" }.toLong()
    return if (negative) -value else value
}

/** Aplica os parâmetros de um `ESC [ ... m`. Cor de 256 e RGB consomem os parâmetros deles; só as 16 primeiras viram tom. */
private fun applySgr(
    state: AnsiState,
    params: String,
): AnsiState {
    var color = state.color
    var faint = state.faint
    val units = if (params.isEmpty()) listOf("0") else params.split(";")
    var index = 0
    while (index < units.size) {
        val unit = units[index]
        val code: Long? = if (unit.isEmpty()) 0L else jsParseInt(unit)
        if (unit.contains(':')) {
            // Forma com subparâmetros (38:2::r:g:b): a unidade inteira é o código; só as cores estendidas importam e são descartadas.
            if (code == 0L) {
                color = null
                faint = false
            }
        } else if (code == 38L || code == 48L || code == 58L) {
            val mode = units.getOrNull(index + 1)?.let(::jsParseInt)
            val extra =
                when (mode) {
                    5L -> 2
                    2L -> 4
                    else -> units.size
                }
            if (code == 38L) {
                val palette = units.getOrNull(index + 2)?.let(::jsParseInt)
                color = if (mode == 5L && palette != null && palette in 0L..15L) BASE_TONES[(palette % 8).toInt()] else null
            }
            index += extra
        } else if (code == 0L) {
            color = null
            faint = false
        } else if (code == 2L) {
            faint = true
        } else if (code == 22L) {
            faint = false
        } else if (code == 39L) {
            color = null
        } else if (code != null && code in 30L..37L) {
            color = BASE_TONES[(code - 30).toInt()]
        } else if (code != null && code in 90L..97L) {
            color = BASE_TONES[(code - 90).toInt()]
        }
        index += 1
    }
    return AnsiState(color = color, faint = faint, rest = "")
}

/** Onde termina o CSI que começa em [from] (logo depois do `ESC [`): o índice do byte final, ou -1 se o trecho acabou antes. */
private fun csiEnd(
    input: String,
    from: Int,
): Int {
    var index = from
    while (index < input.length) {
        val code = input[index].code
        if (code in 0x40..0x7e) return index
        if (code < SPACE_CODE || code > 0x3f) return index - 1 // sequência inválida: descarta o que já leu
        index += 1
    }
    return -1
}

/**
 * Onde termina o controle de texto que começa em [from] (logo depois do introdutor): o último índice dele, ou -1 se não
 * fechou. O OSC (`ESC ]`) fecha em BEL ou `ESC \`; os demais (APC `ESC _`, DCS `ESC P`, SOS `ESC X`, PM `ESC ^`) só em
 * `ESC \`. Nenhum atravessa a linha: descarta o que já leu.
 */
private fun stringEnd(
    input: String,
    from: Int,
    belCloses: Boolean,
): Int {
    for (index in from until input.length) {
        if (belCloses && input[index] == BEL) return index
        if (input[index] == ESC) {
            if (index + 1 >= input.length) return -1
            if (input[index + 1] == '\\') return index + 1
        }
        if (input[index] == '\n') return index - 1 // um OSC não atravessa a linha: descarta o que já leu
    }
    return -1
}

private const val CHARSET_INTRODUCERS = "()*+-./#% "

/**
 * Lê um trecho do log: devolve as peças dele e o estado para o trecho seguinte. Um trecho pode acabar no meio de um
 * escape; o começo dele fica em `state.rest` e é lido junto com o próximo. O retorno de carro seguido de `\n` não conta (é o
 * fim de linha do Windows); sozinho, vira a peça [AnsiPiece.Return].
 */
fun readAnsi(
    state: AnsiState,
    text: String,
): AnsiRead {
    val input = state.rest + text
    val pieces = mutableListOf<AnsiPiece>()
    var current = state.copy(rest = "")
    var run = StringBuilder()
    var runTone = toneOf(current)

    fun flush() {
        if (run.isNotEmpty()) pieces += AnsiPiece.Text(run.toString(), runTone)
        run = StringBuilder()
    }

    fun append(slice: String) {
        val tone = toneOf(current)
        if (tone != runTone) {
            flush()
            runTone = tone
        }
        run.append(slice)
    }

    fun carry(from: Int): AnsiRead =
        AnsiRead(pieces, current.copy(rest = if (input.length - from > MAX_OPEN_ESCAPE) "" else input.substring(from)))

    fun printable(at: Int): Boolean = at < input.length && input[at].code in SPACE_CODE..0x7e

    var index = 0
    var plainFrom = 0
    while (index < input.length) {
        val char = input[index]
        val code = char.code
        val special = char != '\t' && (code < SPACE_CODE || code == DEL_CODE)
        if (!special) {
            index += 1
            continue
        }
        append(input.substring(plainFrom, index))
        if (char == '\n') {
            flush()
            pieces += AnsiPiece.Newline
            index += 1
        } else if (char == '\r') {
            if (index + 1 >= input.length) {
                flush()
                return carry(index)
            }
            if (input[index + 1] != '\n') {
                flush()
                pieces += AnsiPiece.Return
            }
            index += 1
        } else if (char == ESC) {
            if (index + 1 >= input.length) {
                flush()
                return carry(index)
            }
            val next = input[index + 1]
            if (next == '[') {
                val end = csiEnd(input, index + 2)
                if (end == -1) {
                    flush()
                    return carry(index)
                }
                if (input[end] == 'm') current = applySgr(current, input.substring(index + 2, end))
                index = end + 1
            } else if (next == ']' || next == '_' || next == 'P' || next == 'X' || next == '^') {
                // Controle de texto: a carga dele nunca chega à tela, nem partida entre dois trechos.
                val end = stringEnd(input, index + 2, next == ']')
                if (end == -1) {
                    flush()
                    return carry(index)
                }
                index = end + 1
            } else {
                // `ESC c`, `ESC 7`: um byte; `ESC ( B` (escolha de conjunto de caracteres): dois. Só um byte imprimível é consumido:
                // depois de um ESC, um controle (quebra de linha, outro ESC) segue pelo caminho normal.
                val wide = printable(index + 1) && CHARSET_INTRODUCERS.contains(next)
                if (wide && index + 2 >= input.length) {
                    flush()
                    return carry(index)
                }
                index += 1 + (if (printable(index + 1)) 1 else 0) + (if (wide && printable(index + 2)) 1 else 0)
            }
        } else {
            index += 1 // controle de texto (sino, backspace, nulo, DEL): descartado
        }
        plainFrom = index
    }
    append(input.substring(plainFrom))
    flush()
    return AnsiRead(pieces, current)
}
