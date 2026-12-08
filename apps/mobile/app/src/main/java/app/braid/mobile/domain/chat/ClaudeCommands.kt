package app.braid.mobile.domain.chat

import app.braid.mobile.domain.time.AppClock
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Duration
import java.time.Instant
import java.util.Locale

/** Um comando `/` do Claude Code da assinatura (ADR 0037): nativo dele, ou uma skill/comando do usuário ou de um plugin. */
data class ClaudeCommand(
    /** Sem a barra (`compact`, `code-review`, `design:ux-copy`). */
    val name: String,
    val description: String,
    /** O que o comando espera depois do nome (`<arquivo>`); vazio quando não espera nada. */
    val argumentHint: String,
    /** Outros nomes que levam ao mesmo comando. */
    val aliases: List<String> = emptyList(),
)

/**
 * Os nomes que a barra do próprio app atende (os comandos de modo de [parseChatCommand] e os de [ChatCommand]): um comando do
 * Claude Code com um deles nunca aparece, porque a mensagem não chegaria a ele (`APP_SLUGS` do web).
 */
private val APP_SLUGS =
    setOf("hermes", "modelo", "model", "claude", "openai", "openrouter", "app", "assistente", "sair") + ChatCommand.entries.map { it.slug }

/** O `\s` do JS (o Unicode inteiro), que o `\s` da JVM não cobre. */
private const val JS_SPACE = "[\\s\\p{Z}\\uFEFF]"

/** `/^\/\S*\s/` do web: já há um argumento depois do nome. */
private val TYPED_ARGUMENT = Regex("^/[^\\s\\p{Z}\\uFEFF]*$JS_SPACE")

private val JS_SPACE_CHAR = Regex(JS_SPACE)

/** O `trim()` do JS: tira o espaço Unicode e o BOM das pontas. */
private fun jsTrim(text: String): String = text.trim { JS_SPACE_CHAR.matches(it.toString()) }

/** O `toLocaleLowerCase("en")` do web. */
private fun lowerEn(text: String): String = text.lowercase(Locale.ENGLISH)

private fun namesOf(command: ClaudeCommand): List<String> = (listOf(command.name) + command.aliases).map(::lowerEn)

/**
 * Os comandos `/` do Claude Code da assinatura que casam com o nome sendo digitado: pelo começo do nome, de um apelido ou da
 * parte depois do `:` de um comando de plugin. O que bate inteiro vem primeiro. Com um argumento já digitado (`/review 12`) a
 * lista some e o texto vai como mensagem. (`parseClaudeCommand` do web.)
 */
fun parseClaudeCommand(
    input: String,
    commands: List<ClaudeCommand>,
): List<ClaudeCommand> {
    if (!input.startsWith("/") || TYPED_ARGUMENT.containsMatchIn(input)) return emptyList()
    val typed = lowerEn(input.drop(1))
    val matches =
        commands.filter { command ->
            if (lowerEn(command.name) in APP_SLUGS) return@filter false
            namesOf(command).any { name -> name.startsWith(typed) || name.split(":").drop(1).any { it.startsWith(typed) } }
        }
    val exact = { command: ClaudeCommand -> typed in namesOf(command) }
    return matches.filter(exact) + matches.filterNot(exact)
}

/** O nome digitado (sem a barra) é o do comando, ou um apelido dele: enviar manda a mensagem em vez de completar. */
fun isWholeClaudeCommand(
    input: String,
    command: ClaudeCommand,
): Boolean = lowerEn(jsTrim(input).drop(1)) in namesOf(command)

/** O que completar um comando do Claude Code põe no campo: o nome e um espaço, para o argumento. */
fun completedClaudeCommand(command: ClaudeCommand): String = "/${command.name} "

/** Uma linha da lista da barra "/": um comando do app (criar, pesquisar...) ou um do Claude Code da assinatura. */
sealed interface ChatCommandItem {
    data class App(
        val command: ChatCommand,
    ) : ChatCommandItem

    data class Claude(
        val command: ClaudeCommand,
    ) : ChatCommandItem
}

private val PT_BR = Locale.forLanguageTag("pt-BR")

/** Os do app primeiro, depois os do Claude Code; o que bate inteiro com o que foi digitado sobe para o topo (`commandItems` do web). */
fun commandItems(
    prompt: String,
    app: List<ChatCommand>,
    claude: List<ClaudeCommand>,
): List<ChatCommandItem> {
    val items = app.map { ChatCommandItem.App(it) } + claude.map { ChatCommandItem.Claude(it) }
    val typed = jsTrim(prompt).drop(1).lowercase(PT_BR)
    val whole = { item: ChatCommandItem ->
        when (item) {
            is ChatCommandItem.App -> item.command.slug == typed
            is ChatCommandItem.Claude -> isWholeClaudeCommand(prompt, item.command)
        }
    }
    return items.filter(whole) + items.filterNot(whole)
}

/** O que enviar faz com a linha marcada da lista (a primeira). */
sealed interface CommandSubmit {
    /** O comando do app roda, com o texto depois dele. */
    data class Run(
        val command: ChatCommand,
    ) : CommandSubmit

    /** O comando do Claude Code pela metade se completa no campo; quem envia é a pessoa. */
    data class Complete(
        val text: String,
    ) : CommandSubmit

    /** O nome inteiro do comando do Claude Code (ou nenhuma linha): o texto vai como mensagem. */
    data object Send : CommandSubmit
}

/** Enviar com a lista aberta: o comando do app roda; o do Claude Code se completa ou, já digitado inteiro, segue como mensagem. */
fun commandSubmit(
    highlighted: ChatCommandItem?,
    draft: String,
): CommandSubmit =
    when (highlighted) {
        null -> CommandSubmit.Send
        is ChatCommandItem.App -> CommandSubmit.Run(highlighted.command)
        is ChatCommandItem.Claude ->
            if (isWholeClaudeCommand(draft, highlighted.command)) {
                CommandSubmit.Send
            } else {
                CommandSubmit.Complete(completedClaudeCommand(highlighted.command))
            }
    }

/** A API já guarda a lista por cinco minutos; o app lê de novo no mesmo ritmo (uma skill nova aparece sem reabrir o app). */
const val CLAUDE_COMMANDS_TTL_MS = 5 * 60 * 1000L

/**
 * Os comandos `/` do Claude Code da assinatura (ADR 0037), lidos uma vez a cada [ttlMs] (`claude-commands.ts` do web). Quem
 * chega durante uma leitura espera por ela. Uma falha sobe ao chamador, que fica com a lista que já tinha. A lista é da
 * conta que a leu: só o dono da máquina a vê, e outra conta no mesmo aparelho lê a dela.
 */
class ClaudeCommandCatalog(
    private val repository: ChatRepository,
    private val clock: AppClock,
    private val ttlMs: Long = CLAUDE_COMMANDS_TTL_MS,
) {
    private class Read(
        val user: String,
        val commands: List<ClaudeCommand>,
        val at: Instant,
    )

    private val reading = Mutex()
    private var cached: Read? = null

    /**
     * A lista da conta [user]. [current] diz se a sessão que pediu ainda é a do app: a leitura que esperou a vez depois de
     * uma troca de conta não sai (o token seria o de outra), e a que voltou depois de uma troca não fica guardada nem é
     * devolvida (nula nos dois casos).
     */
    suspend fun load(
        user: String,
        current: () -> Boolean,
    ): List<ClaudeCommand>? =
        reading.withLock {
            if (!current()) return@withLock null
            val known = cached
            if (known != null && known.user == user && Duration.between(known.at, clock.now()).toMillis() < ttlMs) {
                return@withLock known.commands
            }
            val commands = repository.claudeCommands()
            if (!current()) return@withLock null
            cached = Read(user, commands, clock.now())
            commands
        }
}
