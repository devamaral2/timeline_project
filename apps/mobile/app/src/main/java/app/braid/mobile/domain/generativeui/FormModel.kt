package app.braid.mobile.domain.generativeui

/*
 * As regras do formulário gerado: ler os campos do programa e montar a mensagem. Port de
 * `apps/web/src/components/generative-ui/form-model.ts`, conferido pela fixture `generative-ui`.
 */

enum class UiFieldType { Text, Number, Choice, Date }

data class UiField(
    val type: UiFieldType,
    val label: String,
    val initial: String = "",
    val required: Boolean = false,
    val options: List<String> = emptyList(),
    val many: Boolean = false,
    val withTime: Boolean = false,
    val unit: String = "",
)

/** Os campos de `Form`, na ordem; um filho que não é campo cai fora. */
internal fun fieldsOf(value: UiValue): List<UiField> =
    nodes(value).mapNotNull { node ->
        val label = node.arg(0).text()
        when (node.name) {
            "TextField" -> UiField(UiFieldType.Text, label, node.arg(1).text(), required = node.arg(2).isTrue())
            "NumberField" ->
                UiField(UiFieldType.Number, label, node.arg(1).text(), unit = node.arg(2).text(), required = node.arg(3).isTrue())
            "ChoiceField" ->
                UiField(
                    type = UiFieldType.Choice,
                    label = label,
                    options =
                        node
                            .arg(1)
                            .items()
                            .map { it.text() }
                            .filter { it.isNotEmpty() }
                            .distinct(),
                    initial = node.arg(2).text(),
                    many = node.arg(3).isTrue(),
                )
            "DateField" ->
                UiField(
                    UiFieldType.Date,
                    label,
                    node.arg(1).text(),
                    withTime = node.arg(2).isTrue(),
                    required = node.arg(3).isTrue(),
                )
            else -> null
        }
    }

private fun UiValue.isTrue(): Boolean = this is UiValue.Flag && value

/** O rótulo na tela: o app marca o opcional e diz a unidade, a menos que o rótulo já a diga. */
fun fieldLabel(field: UiField): String {
    val label = field.label + if (field.required) "" else " (opcional)"
    return if (field.unit.isEmpty() || field.label.contains(field.unit, ignoreCase = true)) label else "$label, em ${field.unit}"
}

/** O valor de um campo: um texto só, menos na escolha de várias, que guarda uma por posição. */
fun initialValue(field: UiField): List<String> =
    if (field.type != UiFieldType.Choice) listOf(field.initial) else listOf(field.initial).filter { it in field.options }

private val day = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$")
private const val TIME_LENGTH = 5

/** O valor como a pessoa o escreveria: a data em dd/mm/aaaa, as escolhas separadas por vírgula. Vazio quando falta. */
fun readableValue(
    field: UiField,
    value: List<String>,
): String {
    val text = value.joinToString(", ").trim()
    return when (field.type) {
        UiFieldType.Text, UiFieldType.Choice -> text
        UiFieldType.Number -> {
            val number = numberIn(text.replaceFirst(",", ".")) ?: return ""
            plainNumber(number).replace(".", ",") + if (field.unit.isEmpty()) "" else " ${field.unit}"
        }
        UiFieldType.Date -> {
            val time = text.substringAfter('T', "")
            val match = day.matchEntire(text.substringBefore('T'))
            if (match == null || (field.withTime && time.isEmpty())) return ""
            val (year, month, date) = match.destructured
            "$date/$month/$year" + if (field.withTime) " às ${time.take(TIME_LENGTH)}" else ""
        }
    }
}

/** Falta: o obrigatório vazio, e o que foi escrito mas não se lê (um número com letras, um dia sem a hora). */
fun isMissing(
    field: UiField,
    value: List<String>,
): Boolean {
    if (readableValue(field, value).isNotEmpty()) return false
    val touched = field.type != UiFieldType.Choice && value.joinToString("").replaceFirst("T", "").isNotBlank()
    return field.required || touched
}

/** A mensagem que o formulário envia: a intenção e uma linha por campo preenchido. */
fun formMessage(
    intent: String,
    answers: List<Pair<UiField, List<String>>>,
): String {
    val lines =
        answers.mapNotNull { (field, value) ->
            readableValue(field, value).ifEmpty { null }?.let { "- ${field.label}: $it" }
        }
    val opening = intent.trimEnd { it.isWhitespace() || it == ':' || it == '.' } + if (lines.isEmpty()) "." else ":"
    return (listOf(opening) + lines).joinToString("\n")
}
