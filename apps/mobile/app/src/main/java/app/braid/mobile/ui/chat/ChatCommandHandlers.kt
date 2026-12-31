package app.braid.mobile.ui.chat

import androidx.compose.runtime.Immutable
import app.braid.mobile.domain.chat.ChatCommand

/**
 * O que cada comando do chat que abre uma tela faz, ligado em `AppNavHost`. Só os comandos com tela aparecem na barra "/" e nos
 * atalhos da tela inicial, com os que o próprio chat executa ([ChatCommand.OfTheChat]). O texto depois do comando, ou a escolha
 * feita na lista (o tema, o id do projeto), chega como argumento.
 */
@Immutable
class ChatCommandHandlers(
    private val handlers: Map<ChatCommand, (argument: String) -> Unit> = emptyMap(),
) {
    /** Os comandos que existem, na ordem do web. */
    val available: List<ChatCommand> = ChatCommand.entries.filter { it in handlers || it in ChatCommand.OfTheChat }

    /** Os atalhos da tela inicial. */
    val shortcuts: List<ChatCommand> = available.filter { it.shortcut }

    fun run(
        command: ChatCommand,
        argument: String,
    ) {
        handlers[command]?.invoke(argument)
    }
}
