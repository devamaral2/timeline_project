package app.braid.mobile.domain.generativeui

/*
 * A leitura de um programa em OpenUI Lang, só na parte que o app ensina ao agente: atribuições (`nome = ...`), componentes
 * com argumentos por posição, listas, referências (também para a frente), textos, números, lógicos e `null`. O web usa o
 * parser da OpenUI (`@openuidev/lang-core`); a fixture `generative-ui` confere que os dois leem as mesmas árvores.
 */

sealed interface UiValue {
    data class Str(
        val text: String,
    ) : UiValue

    data class Num(
        val value: Double,
    ) : UiValue

    data class Flag(
        val value: Boolean,
    ) : UiValue

    data class Items(
        val values: List<UiValue>,
    ) : UiValue

    /** Um componente; [args] segue a ordem do vocabulário e não guarda os vazios do fim. */
    data class Node(
        val name: String,
        val args: List<UiValue>,
    ) : UiValue {
        fun arg(index: Int): UiValue = args.getOrElse(index) { Absent }
    }

    data class Reference(
        val name: String,
    ) : UiValue

    data object Absent : UiValue
}

/** Cada componente do vocabulário (`packages/generative-ui/src/components.ts`) e quantos argumentos, os primeiros, são obrigatórios. */
val UiVocabulary: Map<String, Int> =
    mapOf(
        "Panel" to 1,
        "Section" to 2,
        "Text" to 1,
        "Note" to 1,
        "Stats" to 1,
        "Stat" to 2,
        "BarChart" to 2,
        "LineChart" to 2,
        "Breakdown" to 1,
        "Slice" to 2,
        "Meter" to 3,
        "Schedule" to 1,
        "ScheduleItem" to 2,
        "Table" to 2,
        "Options" to 1,
        "Option" to 2,
        "Buttons" to 1,
        "Button" to 1,
        "Link" to 2,
        "Form" to 2,
        "TextField" to 1,
        "NumberField" to 1,
        "ChoiceField" to 2,
        "DateField" to 1,
    )

/** A tela do programa (`root = Panel([...])`), com as referências resolvidas; `null` quando não há uma que se leia. */
fun parseProgram(source: String): UiValue.Node? {
    val statements =
        splitStatements(source)
            .mapNotNull { statement ->
                val match = assignment.find(statement) ?: return@mapNotNull null
                match.groupValues[1] to ExpressionReader(statement, match.range.last + 1).read()
            }.toMap()
    return (resolve(UiValue.Reference("root"), statements, emptySet()) as? UiValue.Node)?.takeIf { it.name == "Panel" }
}

private val assignment = Regex("^\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*=")

/** Uma atribuição por linha; uma quebra dentro de parênteses, colchetes ou texto continua a mesma. */
private fun splitStatements(source: String): List<String> {
    val statements = mutableListOf<String>()
    val current = StringBuilder()
    var depth = 0
    var inString = false
    var escaped = false
    for (char in source) {
        if (char == '\n' && depth <= 0 && !inString) {
            statements += current.toString()
            current.clear()
            depth = 0
            continue
        }
        current.append(char)
        when {
            escaped -> escaped = false
            inString && char == '\\' -> escaped = true
            char == '"' -> inString = !inString
            inString -> Unit
            char == '(' || char == '[' -> depth++
            char == ')' || char == ']' -> depth--
        }
    }
    statements += current.toString()
    return statements
}

/** Troca cada referência pelo valor dela e tira o que não se desenha: nome desconhecido, obrigatório que falta, volta em círculo. */
private fun resolve(
    value: UiValue,
    statements: Map<String, UiValue>,
    open: Set<String>,
): UiValue =
    when (value) {
        is UiValue.Reference ->
            statements[value.name]?.takeIf { value.name !in open }?.let { resolve(it, statements, open + value.name) }
                ?: UiValue.Absent
        is UiValue.Items ->
            UiValue.Items(value.values.map { resolve(it, statements, open) }.filterNot { it is UiValue.Absent })
        is UiValue.Node -> {
            val args = value.args.map { resolve(it, statements, open) }.dropLastWhile { it is UiValue.Absent }
            val required = UiVocabulary[value.name]
            if (required == null || args.size < required || args.take(required).any { it is UiValue.Absent }) {
                UiValue.Absent
            } else {
                UiValue.Node(value.name, args)
            }
        }
        else -> value
    }

/** Uma expressão a partir de [index]. O texto que acaba no meio (resposta cortada) fecha onde parou. */
private class ExpressionReader(
    private val text: String,
    private var index: Int,
) {
    fun read(): UiValue {
        skipSpace()
        val char = text.getOrNull(index) ?: return UiValue.Absent
        return when {
            char == '"' -> UiValue.Str(string())
            char == '[' -> UiValue.Items(sequence(']'))
            char == '-' || char.isDigit() -> number()
            char.isLetter() || char == '_' -> word()
            else -> {
                index++
                UiValue.Absent
            }
        }
    }

    private fun skipSpace() {
        while (index < text.length && text[index].isWhitespace()) index++
    }

    private fun sequence(close: Char): List<UiValue> {
        index++
        val values = mutableListOf<UiValue>()
        while (true) {
            skipSpace()
            val char = text.getOrNull(index)
            when (char) {
                null -> return values
                close -> {
                    index++
                    return values
                }
                ',' -> index++
                else -> values += read()
            }
        }
    }

    private fun string(): String {
        index++
        val out = StringBuilder()
        while (index < text.length) {
            val char = text[index++]
            if (char == '"') break
            if (char != '\\') {
                out.append(char)
                continue
            }
            when (val escape = text.getOrNull(index++)) {
                null -> Unit
                'n' -> out.append('\n')
                't' -> out.append('\t')
                'r' -> out.append('\r')
                'u' -> {
                    val code = text.substring(index, minOf(index + UNICODE_DIGITS, text.length)).toIntOrNull(HEX)
                    if (code != null) out.append(code.toChar())
                    index = minOf(index + UNICODE_DIGITS, text.length)
                }
                else -> out.append(escape)
            }
        }
        return out.toString()
    }

    private fun number(): UiValue {
        val start = index++
        while (index < text.length &&
            (text[index].isDigit() || text[index] in ".eE" || (text[index] in "+-" && text[index - 1] in "eE"))
        ) {
            index++
        }
        return text.substring(start, index).toDoubleOrNull()?.let(UiValue::Num) ?: UiValue.Absent
    }

    private fun word(): UiValue {
        val start = index
        while (index < text.length && (text[index].isLetterOrDigit() || text[index] == '_')) index++
        val name = text.substring(start, index)
        if (text.getOrNull(index) == '(') return UiValue.Node(name, sequence(')'))
        return when (name) {
            "true" -> UiValue.Flag(true)
            "false" -> UiValue.Flag(false)
            "null" -> UiValue.Absent
            else -> UiValue.Reference(name)
        }
    }

    private companion object {
        const val UNICODE_DIGITS = 4
        const val HEX = 16
    }
}
