package app.braid.mobile.domain.chat

import app.braid.mobile.domain.agenda.FreeWindow

/** De onde vem um comando da pessoa: da conversa (`/compact`), de uma skill ou de um servidor MCP. */
enum class PersonCommandSource(
    val code: String,
    /** O título do grupo na lista. */
    val group: String,
) {
    Chat("chat", "Conversa"),
    Skill("skill", "Skills"),
    Mcp("mcp", "MCPs"),
}

/** Um agente que tem o comando. */
data class CommandAgent(
    val id: String,
    val name: String,
    val icon: String,
)

/**
 * Um comando que vai como mensagem e o servidor entende (`GET /api/requests/commands`, ADR 0106). [agents] são os que têm a skill
 * ou o MCP: só um deles atende a mensagem. Vazio quando o comando não é de um agente.
 */
data class PersonCommand(
    /** Sem a barra. */
    val name: String,
    val aliases: List<String>,
    val source: PersonCommandSource,
    val label: String,
    val description: String,
    /** O que escrever depois do nome. */
    val argumentHint: String,
    val agents: List<CommandAgent>,
) {
    val names: List<String> get() = listOf(name) + aliases
}

/** Quem recebe a próxima mensagem: os agentes (pelo Roteador), um modelo, o Claude Code da assinatura ou um modelo do computador. */
enum class CommandReader { Agents, Model, Claude, Local }

/**
 * Os comandos da pessoa que [reader] entende. As skills e os servidores MCP são dos agentes; os da conversa valem também com um
 * modelo, e o Claude Code e o modelo do computador têm os deles.
 */
fun personCommandsFor(
    commands: List<PersonCommand>,
    reader: CommandReader,
): List<PersonCommand> =
    commands.filter { reader == CommandReader.Agents || (reader == CommandReader.Model && it.source == PersonCommandSource.Chat) }

/** Os que casam com o nome sendo digitado; com um texto já depois dele a lista some e a mensagem vai como está. */
fun parsePersonCommand(
    input: String,
    commands: List<PersonCommand>,
): List<PersonCommand> {
    val typed = typedCommand(input)?.takeIf { it.argument == null } ?: return emptyList()
    return ranked(commands) { rankOf(typed.name, it.names, it.label) }
}

/** O comando da pessoa que abre a mensagem já com o nome inteiro: é dele que o campo mostra quem vai atender. */
fun personCommandOf(
    input: String,
    commands: List<PersonCommand>,
): PersonCommand? = typedCommand(input)?.let { typed -> commands.firstOrNull { command -> command.names.any { fold(it) == typed.name } } }

/** "Vai para Programador", ou para um de vários; vazio quando o comando não é de um agente. */
fun commandOwnersText(agents: List<CommandAgent>): String {
    val names = agents.map { it.name }
    return when (names.size) {
        0 -> ""
        1 -> "Vai para ${names.single()}"
        else -> "Vai para um destes: ${names.dropLast(1).joinToString(", ")} ou ${names.last()}"
    }
}

private val COMMAND_NAME = Regex("^/[^\\s\\p{Z}\\uFEFF/]+(?=$JS_SPACE|$)")

/**
 * A mensagem com a janela livre anexada. Um comando (`/tdd ...`) continua no começo dela, que é onde o servidor o procura: a
 * janela entra entre ele e o pedido. Vale também para o que a lista não mostra, para o servidor poder dizer por que ninguém o atende.
 */
fun messageWithWindow(
    window: FreeWindow,
    text: String,
): String {
    val typed = jsTrim(text)
    val name = COMMAND_NAME.find(typed)?.value ?: return requestWithWindow(window, typed)
    val request = jsTrim(typed.drop(name.length))
    return if (request.isEmpty()) name else "$name ${requestWithWindow(window, request)}"
}
