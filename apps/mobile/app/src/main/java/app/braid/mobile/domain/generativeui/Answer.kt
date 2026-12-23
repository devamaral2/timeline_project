package app.braid.mobile.domain.generativeui

/*
 * Onde termina o texto e começa a tela numa resposta do agente (ADR 0073). Port de `packages/generative-ui/src/answer.ts`,
 * conferido pela fixture `generative-ui`.
 */

sealed interface AnswerPart {
    val source: String

    data class Markdown(
        override val source: String,
    ) : AnswerPart

    data class Screen(
        override val source: String,
    ) : AnswerPart
}

private val opening = Regex("^ {0,3}```[\\s]*openui(?:-lang)?[\\s]*$", RegexOption.IGNORE_CASE)
private val closing = Regex("^ {0,3}```[\\s]*$")

/** Qualquer outra cerca: o que está dentro dela é código, mesmo que fale de OpenUI. */
private val otherFence = Regex("^ {0,3}(`{3,}|~{3,}).*$")

/** A resposta em pedaços, na ordem: markdown e telas. Um pedaço só com espaços não entra. */
fun splitAnswer(answer: String): List<AnswerPart> {
    val parts = mutableListOf<AnswerPart>()
    val lines = mutableListOf<String>()
    var screen = false
    var codeFence: String? = null

    fun flush() {
        val source = lines.joinToString("\n").trim()
        if (source.isNotEmpty()) parts += if (screen) AnswerPart.Screen(source) else AnswerPart.Markdown(source)
        lines.clear()
    }

    for (line in answer.split(Regex("\r?\n"))) {
        if (screen) {
            if (closing.matches(line)) {
                flush()
                screen = false
            } else {
                lines += line
            }
            continue
        }
        val open = codeFence
        if (open == null && opening.matches(line)) {
            flush()
            screen = true
            continue
        }
        otherFence.matchEntire(line)?.groupValues?.get(1)?.let { fence ->
            when {
                open == null -> codeFence = fence
                fence.first() == open.first() && fence.length >= open.length && line.trim() == fence -> codeFence = null
            }
        }
        lines += line
    }
    flush()
    return parts
}

/** Só o texto da resposta, sem as telas: para onde não cabe desenhar (uma linha de resumo). */
fun answerText(answer: String): String = splitAnswer(answer).filterIsInstance<AnswerPart.Markdown>().joinToString("\n\n") { it.source }
