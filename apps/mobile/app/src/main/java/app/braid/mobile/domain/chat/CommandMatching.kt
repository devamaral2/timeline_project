package app.braid.mobile.domain.chat

import java.text.Normalizer
import java.util.Locale

/** O `\s` do JS (o Unicode inteiro), que o `\s` da JVM não cobre. */
internal const val JS_SPACE = "[\\s\\p{Z}\\uFEFF]"

private val JS_SPACE_CHAR = Regex(JS_SPACE)

/** O `trim()` do JS: tira o espaço Unicode e o BOM das pontas. */
internal fun jsTrim(text: String): String = text.trim { JS_SPACE_CHAR.matches(it.toString()) }

private val DIACRITICS = Regex("\\p{InCombiningDiacriticalMarks}")
private val PT_BR = Locale.forLanguageTag("pt-BR")

internal fun fold(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD).replace(DIACRITICS, "").lowercase(PT_BR)

/** O nome digitado depois da barra e, quando já há um espaço, o texto depois dele. */
internal class TypedCommand(
    val name: String,
    /** Nulo enquanto o nome ainda é digitado. */
    val argument: String?,
)

private val COMMAND_SHAPE = Regex("$JS_SPACE*/([^\\s\\p{Z}\\uFEFF]*)($JS_SPACE?)([\\s\\S]*)")

/** `null` sem a barra no começo; o espaço antes dela não conta, como no servidor. */
internal fun typedCommand(input: String): TypedCommand? {
    val (name, space, rest) = COMMAND_SHAPE.matchEntire(input)?.destructured ?: return null
    return TypedCommand(fold(name), if (space.isEmpty()) null else jsTrim(rest))
}

private val NAME_PARTS = Regex("[:_-]")

/** Quanto o digitado casa: 0 o nome inteiro, 1 o começo dele, 2 o começo de uma parte do nome ou de uma palavra do rótulo; `null` se nada. */
internal fun rankOf(
    typed: String,
    names: List<String>,
    label: String,
): Int? {
    val folded = names.map(::fold)
    return when {
        typed in folded -> 0
        folded.any { it.startsWith(typed) } -> 1
        folded.any { name -> name.split(NAME_PARTS).drop(1).any { it.startsWith(typed) } } -> 2
        fold(label).split(" ").any { it.startsWith(typed) } -> 2
        else -> null
    }
}

/** Os que casam, o nome inteiro primeiro, depois os que começam pelo digitado; no empate, a ordem da lista. */
internal fun <T> ranked(
    items: List<T>,
    rank: (T) -> Int?,
): List<T> = items.mapNotNull { item -> rank(item)?.let { it to item } }.sortedBy { it.first }.map { it.second }
