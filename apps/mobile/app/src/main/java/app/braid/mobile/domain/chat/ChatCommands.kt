package app.braid.mobile.domain.chat

import app.braid.mobile.domain.request.AgentTrace
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.RequestRoute
import java.util.Locale

/**
 * Os agentes que respondem o chat: o modelo que a pessoa escolhe (ADR 0019), por modo, e o programa da máquina de origem
 * (ADR 0032), que o chat só lê e nunca é um modo em que se escreve.
 */
enum class ChatAgent(
    val code: String,
    val route: RequestRoute,
    /** O nome no topo do chat e no rastro. */
    val title: String,
) {
    Model("model", RequestRoute.Model, "Modelo"),
    Local("local", RequestRoute.Local, localName(null)),
    ;

    companion object {
        /** O agente de modo que atende a rota, ou `null` na rota por passos e nas que o chat não mostra. */
        fun of(route: RequestRoute): ChatAgent? = entries.firstOrNull { it.route == route }
    }
}

/**
 * Comandos de modo do chat. `/modelo`, `/claude`, `/openai` e `/openrouter` entram no modo modelo (os três últimos já escolhem o provedor; `/modelo` mantém o salvo). Com uma mensagem depois, já a enviam.
 * `/app` volta ao assistente da agenda.
 */
sealed interface ChatModeCommand {
    data class Model(
        val provider: ModelProvider?,
        val text: String?,
    ) : ChatModeCommand

    data object Leave : ChatModeCommand
}

private val AGENT_COMMAND = Regex("/(modelo|claude|openai|openrouter)(?:\\s+([\\s\\S]+))?", RegexOption.IGNORE_CASE)
private val LEAVE_COMMAND = Regex("/(?:app|assistente|sair)", RegexOption.IGNORE_CASE)

/** O provedor que cada comando de modelo já escolhe; `/modelo` não escolhe nenhum e mantém o salvo. */
private val COMMAND_PROVIDERS =
    mapOf(
        "modelo" to null,
        "claude" to ModelProvider.Anthropic,
        "openai" to ModelProvider.OpenAi,
        "openrouter" to ModelProvider.OpenRouter,
    )

/**
 * Lê `/modelo`, `/claude`, `/openai`, `/openrouter` (com ou sem mensagem), `/app`, `/assistente` e `/sair`;
 * qualquer outro texto não é comando.
 */
fun parseChatCommand(text: String): ChatModeCommand? {
    val trimmed = text.trim()
    AGENT_COMMAND.matchEntire(trimmed)?.let { match ->
        val name = match.groupValues[1].lowercase(Locale.ROOT)
        val rest = match.groupValues[2].trim().ifEmpty { null }
        return ChatModeCommand.Model(COMMAND_PROVIDERS[name], rest)
    }
    if (LEAVE_COMMAND.matches(trimmed)) return ChatModeCommand.Leave
    return null
}

/** O segundo passo de um comando, na própria lista: os temas ou os projetos da pessoa. */
enum class CommandChoice { Theme, Project }

/**
 * Os comandos da barra "/" que a própria tela executa, na ordem do contrato (`APP_CHAT_COMMANDS`, ADR 0106; um teste compara os
 * dois). Os que abrem uma tela são ligados em `ChatCommandHandlers`; [Model], [New], [Direct] e [Leave] são do próprio chat.
 */
enum class ChatCommand(
    val code: String,
    val slug: String,
    val label: String,
    val hint: String,
    val aliases: List<String>,
    /** É também um atalho da tela inicial do chat. */
    val shortcut: Boolean = false,
    /** O texto depois dele serve para algo: completar deixa um espaço. */
    val takesText: Boolean = false,
    /** Vai como mensagem, com o texto depois dele: quem o entende é o envio do chat ([parseChatCommand]). */
    val sends: Boolean = false,
    val chooses: CommandChoice? = null,
) {
    Task("task", "tarefa", "Criar tarefa", "Tipo, status, início e término", listOf("task"), shortcut = true, takesText = true),
    Document("note", "nota", "Criar nota", "A primeira linha vira o título", listOf("note"), shortcut = true, takesText = true),
    Search("search", "buscar", "Pesquisar", "Tarefas e artefatos", listOf("search"), shortcut = true, takesText = true),
    Notifications("notifications", "notificacoes", "Notificações", "Avisos recentes e próximos", listOf("notifications"), shortcut = true),
    Settings("settings", "configuracoes", "Configurações", "Tema e conta", listOf("settings"), shortcut = true),
    New("new", "new", "Nova conversa", "A atual continua em Execuções", listOf("nova", "clear"), takesText = true),
    Resume("resume", "resume", "Conversas anteriores", "Abre Execuções para continuar uma delas", listOf("execucoes", "conversas")),
    Model("model", "model", "Escolher o modelo", "Modelo e esforço desta conversa", emptyList()),
    Direct(
        "direct",
        "modelo",
        "Falar direto com o modelo",
        "Sem o Roteador e sem os agentes",
        listOf("claude", "openai", "openrouter"),
        takesText = true,
        sends = true,
    ),
    Leave("leave", "app", "Voltar ao assistente", "Sai da conversa direta com o modelo", listOf("assistente", "sair"), sends = true),
    Theme("theme", "app_theme", "Tema do app", "Claro, Escuro ou Preto", listOf("tema", "theme"), chooses = CommandChoice.Theme),
    Projects("projects", "projects", "Projetos", "Escolha um para abrir", listOf("projetos"), chooses = CommandChoice.Project),
    Providers("providers", "providers", "Provedores", "Chaves e modelos de IA", listOf("provedores")),
    Connections("connections", "connections", "Conexões", "Contas ligadas para os agentes", listOf("conexoes")),
    Agents("agents", "agents", "Agentes", "O que cada um pode usar, e as skills", listOf("agentes", "skills")),
    Computer("computer", "computer", "Computador", "A tela em que o agente trabalha", listOf("computador")),
    Vault("vault", "vault", "Vault", "Chaves dos serviços que os agentes usam", listOf("chaves")),
    Repositories("repositories", "repositories", "Repositórios", "Onde o agente trabalha sozinho", listOf("repositorios")),
    ;

    val names: List<String> get() = listOf(slug) + aliases

    companion object {
        /** Os que o próprio chat executa, sem abrir outra tela. */
        val OfTheChat = setOf(New, Model, Direct, Leave)
    }
}

data class CommandQuery(
    /** Os comandos que ainda casam com o que foi digitado depois da barra. */
    val matches: List<ChatCommand>,
    /** O texto depois do comando (`/tarefa comprar pão` → `comprar pão`). */
    val argument: String,
)

/**
 * Lê o campo do chat como comando do app quando ele começa com "/". Sem barra, ou com um comando que não existe (ou que ainda
 * não tem tela), devolve `null` e o texto segue para a IA.
 */
fun parseCommand(
    input: String,
    available: List<ChatCommand> = ChatCommand.entries,
): CommandQuery? {
    val typed = typedCommand(input) ?: return null
    // O nome inteiro de um comando que não vale nesta conversa (`/modelo` no modo modelo) segue para o envio do chat: a palavra de
    // um rótulo ("Escolher o modelo") não o toma. O começo de outro nome, sim: `/app` ainda completa `/app_theme`.
    val whole = available.filter { typed.name in it.names }
    val unavailable = whole.isEmpty() && ChatCommand.entries.any { typed.name in it.names }
    val matches =
        if (typed.argument == null) {
            ranked(available) { rankOf(typed.name, it.names, if (unavailable) "" else it.label) }
        } else {
            whole
        }
    return if (matches.isEmpty()) null else CommandQuery(matches, typed.argument.orEmpty())
}

/** Os comandos do app nesta conversa: voltar ao assistente só existe no modo modelo, e abrir uma área do app pede uma conta. */
fun appCommandsFor(
    signedIn: Boolean,
    modelMode: Boolean,
    available: List<ChatCommand> = ChatCommand.entries,
): List<ChatCommand> =
    available.filter { command ->
        when (command) {
            ChatCommand.Leave -> modelMode
            ChatCommand.Direct -> !modelMode
            else -> signedIn || command.shortcut || command == ChatCommand.Theme
        }
    }

/** Quem a linha do pedido diz no "Processo": o programa do computador na conversa local, o agente do modo, ou o assistente. */
fun routeTitle(
    route: RequestRoute,
    trace: AgentTrace?,
): String = if (route == RequestRoute.Local) localName(trace?.local) else ChatAgent.of(route)?.title ?: "Assistente"
