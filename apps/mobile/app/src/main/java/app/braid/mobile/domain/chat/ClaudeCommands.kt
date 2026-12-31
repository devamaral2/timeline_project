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
 * Os nomes que a barra do próprio app atende: um comando do Claude Code com um deles nunca aparece, porque a mensagem não chegaria a
 * ele (`APP_SLUGS` do web). Os da pessoa ficam de fora: com o Claude Code quem os atende é ele (`/compact`).
 */
private val APP_SLUGS = ChatCommand.entries.flatMap { it.names }.toSet()

/** `/^\/\S*\s/` do web: já há um argumento depois do nome. */
private val TYPED_ARGUMENT = Regex("^/[^\\s\\p{Z}\\uFEFF]*$JS_SPACE")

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
