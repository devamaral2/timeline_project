package app.braid.mobile.domain.agents

import java.net.URLDecoder

/*
 * O que a ficha abre para ler (ADR 0108): os arquivos de uma skill e o `AGENTS.md` do agente. São as regras de
 * `lib/person-agents/files.ts` e `file-links.ts` e de `@repo/contracts` (person-agents), conferidas pelas fixtures `person-agent-rules`.
 */

/** O arquivo principal de um agente. */
const val AGENT_MAIN_FILE = "AGENTS.md"

data class ReadableFile(
    /** O caminho dentro da pasta. */
    val path: String,
    val content: String,
)

/** De quem são os arquivos abertos. */
sealed interface ReadingTarget {
    val title: String
    val hint: String

    /** [id] é o do interruptor: o da skill instalada ou o do recurso do app. */
    data class Skill(
        val id: String,
        val name: String,
    ) : ReadingTarget {
        override val title get() = name
        override val hint get() = AgentTexts.SKILL_FILE_HINT
    }

    /** O agente como o rascunho o deixa, ainda sem salvar. */
    data class Agent(
        val access: AgentAccess,
        val name: String,
        val how: String,
    ) : ReadingTarget {
        override val title get() = AGENT_MAIN_FILE
        override val hint get() = AgentTexts.AGENT_FILE_HINT
    }
}

/** O que o agente lê sobre quem ele é, depois das regras do acesso dele. */
private fun instructions(
    name: String,
    how: String,
): String {
    val identity = "## Agente: $name\n\nNeste pedido você é o agente \"$name\", que a pessoa criou na lista de agentes dela."
    if (how.isEmpty()) return identity
    return "$identity\n\nComo trabalhar, nas palavras dela. Vale junto das regras acima, nunca no lugar delas, " +
        "e não amplia o que você pode fazer:\n\n$how"
}

/** O `AGENTS.md` como a ficha o mostra: a base do acesso e, no fim, o nome e o "Como trabalhar" do rascunho. */
fun agentFileText(
    base: String,
    name: String,
    how: String,
): String {
    if (personAgentNameKey(name).isEmpty()) return base.trimmed()
    return "${base.trimmed()}\n\n${instructions(personAgentName(name), how.trimmed())}"
}

/** Os arquivos prontos para a tela: no do agente entra o que a pessoa escreveu na ficha. */
fun shownFiles(
    target: ReadingTarget,
    files: List<ReadableFile>,
): List<ReadableFile> =
    when (target) {
        is ReadingTarget.Skill -> files
        is ReadingTarget.Agent ->
            files.map { if (it.path == AGENT_MAIN_FILE) it.copy(content = agentFileText(it.content, target.name, target.how)) else it }
    }

private val MARKDOWN_FILE = Regex("""\.(?:md|markdown)\z""", RegexOption.IGNORE_CASE)

/** Só o markdown tem as duas vistas, formatado e texto bruto; um script é sempre texto bruto. */
fun isMarkdownFile(path: String): Boolean = MARKDOWN_FILE.containsMatchIn(path)

/** O `+` de um caminho é ele mesmo, não um espaço; um `%` que não forma texto deixa o caminho como veio. */
private fun decoded(text: String): String =
    try {
        URLDecoder.decode(text.replace("+", "%2B"), "UTF-8")
    } catch (_: IllegalArgumentException) {
        text
    }

/** O arquivo da lista que um link do texto de [from] cita, com `./`, `../` e a pasta de [from]; `null` se não é nenhum. */
fun linkedFile(
    paths: List<String>,
    from: String,
    href: String,
): String? {
    val target = decoded(href.substringBefore('#').substringBefore('?'))
    if (target.isEmpty() || target.startsWith("/")) return null
    val steps = from.split("/").dropLast(1).toMutableList()
    for (step in target.split("/")) {
        when (step) {
            "", "." -> Unit
            ".." -> if (steps.isEmpty()) return null else steps.removeAt(steps.lastIndex)
            else -> steps += step
        }
    }
    return steps.joinToString("/").takeIf { it in paths }
}

private const val PIECE_LINES = 40
private const val PIECE_LINE_CHARS = 2000

/** O texto em pedaços de poucas linhas: um arquivo grande num `Text` só passa da altura que o Compose mede. */
fun textPieces(content: String): List<String> =
    content
        .split("\n")
        .flatMap { line -> if (line.isEmpty()) listOf(line) else line.chunked(PIECE_LINE_CHARS) }
        .chunked(PIECE_LINES) { it.joinToString("\n") }
