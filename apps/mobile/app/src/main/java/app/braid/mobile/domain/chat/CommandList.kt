package app.braid.mobile.domain.chat

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.settings.ThemeChoice

/** Uma escolha do segundo passo de um comando: um tema ou um projeto da pessoa. */
data class CommandOption(
    val value: String,
    val label: String,
    val aliases: List<String> = emptyList(),
)

/** Os temas que `/app_theme` oferece, com os nomes que valem depois dele (`CHAT_THEME_OPTIONS`). */
val THEME_OPTIONS =
    listOf(
        CommandOption(ThemeChoice.Light.code, "Claro", listOf("claro")),
        CommandOption(ThemeChoice.Dark.code, "Escuro", listOf("escuro")),
        CommandOption(ThemeChoice.Black.code, "Preto", listOf("preto")),
    )

/** O que a lista diz quando nenhum tema casa com o digitado. */
val NO_THEME_TEXT = "Nenhum tema com esse nome: ${THEME_OPTIONS.joinToString(", ") { it.label }}."

/** Uma linha da lista da barra "/". */
sealed interface ChatCommandItem {
    /** O título do grupo da linha. */
    val group: String

    data class App(
        val command: ChatCommand,
    ) : ChatCommandItem {
        override val group get() = "App"
    }

    data class Option(
        val command: ChatCommand,
        val option: CommandOption,
    ) : ChatCommandItem {
        override val group get() = command.label
    }

    data class Person(
        val command: PersonCommand,
    ) : ChatCommandItem {
        override val group get() = command.source.group
    }

    data class Claude(
        val command: ClaudeCommand,
    ) : ChatCommandItem {
        override val group get() = "Claude Code"
    }
}

/** Os projetos da pessoa para o `/projects`, e a leitura deles. */
data class CommandProjects(
    val status: Status = Status.Loading,
    val items: List<Project> = emptyList(),
) {
    enum class Status(
        /** O que a lista diz sem nenhuma linha. */
        val text: String,
    ) {
        Loading("Carregando os projetos…"),
        Ready("Nenhum projeto com esse nome."),
        Failed("Não deu para carregar os projetos."),
    }
}

data class CommandSources(
    val app: List<ChatCommand>,
    val person: List<PersonCommand> = emptyList(),
    val claude: List<ClaudeCommand> = emptyList(),
    val projects: List<Project> = emptyList(),
)

/** O comando com escolhas que já está inteiro no campo (`/app_theme `): a lista mostra as escolhas dele. */
fun choosingCommand(
    input: String,
    app: List<ChatCommand> = ChatCommand.entries,
): ChatCommand? {
    val typed = typedCommand(input)?.takeIf { it.argument != null } ?: return null
    return app.firstOrNull { it.chooses != null && typed.name in it.names }
}

/** As escolhas de um comando com o texto já digitado depois dele. O que não existe não vira outro: a lista fica vazia e diz por quê. */
private fun optionsOf(
    command: ChatCommand,
    argument: String,
    projects: List<Project>,
): List<CommandOption> {
    val typed = fold(argument)
    if (command.chooses == CommandChoice.Project) {
        return ranked(projects.map { CommandOption(it.id, it.name) }) { rankOf(typed, listOf(it.label), it.label) }
    }
    return ranked(THEME_OPTIONS) { rankOf(typed, listOf(it.value, it.label) + it.aliases, it.label) }
}

/**
 * As linhas da lista para o que está no campo, por grupo: os do app, os da conversa, as skills, os servidores MCP e os do Claude
 * Code. O grupo do comando digitado inteiro sobe para o topo, para enviar valer por ele. (`commandItems` do web.)
 */
fun commandItems(
    input: String,
    sources: CommandSources,
): List<ChatCommandItem> {
    val query = parseCommand(input, sources.app)
    choosingCommand(input, sources.app)?.let { choosing ->
        return optionsOf(choosing, query?.argument.orEmpty(), sources.projects).map { ChatCommandItem.Option(choosing, it) }
    }
    val person = parsePersonCommand(input, sources.person).map { ChatCommandItem.Person(it) }
    val groups =
        listOf(query?.matches.orEmpty().map { ChatCommandItem.App(it) }) +
            PersonCommandSource.entries.map { source -> person.filter { it.command.source == source } } +
            listOf(parseClaudeCommand(input, sources.claude).map { ChatCommandItem.Claude(it) })
    val (whole, partial) = groups.partition { group -> group.firstOrNull()?.let { isWholeCommand(input, it) } == true }
    return (whole + partial).flatten()
}

/** O nome digitado (sem a barra) é o da linha, ou um apelido dela. */
fun isWholeCommand(
    input: String,
    item: ChatCommandItem,
): Boolean {
    val names =
        when (item) {
            is ChatCommandItem.Claude -> return isWholeClaudeCommand(input, item.command)
            is ChatCommandItem.Option -> return false
            is ChatCommandItem.App -> item.command.names
            is ChatCommandItem.Person -> item.command.names
        }
    val typed = typedCommand(jsTrim(input))?.name
    return names.any { fold(it) == typed }
}

/** O campo com a linha completada: um espaço no fim quando ainda se escreve algo depois do comando. */
fun completedCommand(item: ChatCommandItem): String =
    when (item) {
        is ChatCommandItem.Option -> "/${item.command.slug} ${item.option.label}"
        is ChatCommandItem.App -> "/${item.command.slug}${if (item.command.takesText || item.command.chooses != null) " " else ""}"
        is ChatCommandItem.Person -> "/${item.command.name} "
        is ChatCommandItem.Claude -> "/${item.command.name} "
    }

/** O que tocar numa linha, ou enviar com ela marcada, faz. */
sealed interface CommandSubmit {
    /** O comando do app roda, com o texto depois dele ou a escolha feita. */
    data class Run(
        val command: ChatCommand,
        val argument: String,
    ) : CommandSubmit

    /** A linha se completa no campo; quem envia é a pessoa. */
    data class Complete(
        val text: String,
    ) : CommandSubmit

    /** O texto vai como mensagem. */
    data object Send : CommandSubmit

    /** Nada a fazer: um tema ou um projeto que não existe não vira mensagem. */
    data object Stay : CommandSubmit
}

/** O toque numa linha: o comando do app roda, ou mostra as escolhas dele; o que vai como mensagem se completa. */
fun commandTap(
    item: ChatCommandItem,
    draft: String,
): CommandSubmit =
    when {
        item is ChatCommandItem.Option -> CommandSubmit.Run(item.command, item.option.value)
        item is ChatCommandItem.App && item.command.chooses == null ->
            CommandSubmit.Run(item.command, parseCommand(draft)?.argument.orEmpty())
        else -> CommandSubmit.Complete(completedCommand(item))
    }

/** Enviar com a lista aberta vale pela linha marcada; o comando da mensagem, já digitado inteiro, segue como mensagem. */
fun commandSubmit(
    highlighted: ChatCommandItem?,
    draft: String,
): CommandSubmit {
    if (highlighted == null) return if (choosingCommand(draft) == null) CommandSubmit.Send else CommandSubmit.Stay
    val isMessage = highlighted is ChatCommandItem.Person || highlighted is ChatCommandItem.Claude
    return if (isMessage && isWholeCommand(draft, highlighted)) CommandSubmit.Send else commandTap(highlighted, draft)
}

/** O que `/modelo` e `/app` mandam: digitados inteiros, com o que veio depois deles; escolhidos na lista, só o nome. */
fun sentCommand(
    command: ChatCommand,
    draft: String,
): String = if (isWholeCommand(draft, ChatCommandItem.App(command))) draft else "/${command.slug}"
