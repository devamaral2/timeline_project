package app.braid.mobile.domain.agentrun

/*
 * A conversa da execução lida pelo log (`GET /api/agent-runs/{id}/updates`): só as falas (o pedido da pessoa e as respostas do
 * agente) e o texto que o agente ainda escreve. Port da parte de `applyUpdates` de `apps/web/src/lib/agent-runs/timeline.ts`
 * que o `RunConversation` do web usa; os passos e o processo o app não lê. Do computador lê o que a conversa mostra: se a
 * execução usa a tela, se espera a pessoa devolvê-la e o estado da ligação (`computer.state`). A saída é conferida pelas fixtures
 * `run-conversation-model` e `computer-run-model`.
 */

enum class RunRole(
    val code: String,
    val label: String,
) {
    User("user", "Pedido"),
    Assistant("assistant", "Agente"),
    ;

    companion object {
        fun fromCode(code: String?): RunRole? = entries.firstOrNull { it.code == code }
    }
}

/** O computador que a execução pediu, enquanto há o que dizer. */
enum class RunComputerState(
    val code: String,
) {
    Waking("waking"),
    Waiting("waiting"),
    StartFailed("start_failed"),
}

data class RunComputer(
    val state: RunComputerState,
    val awake: Int? = null,
    val max: Int? = null,
)

/**
 * Uma atualização do log; só o que a conversa lê: `role` e `text` de uma `message`, `delta` de um `text`, [usesScreen] de um
 * `tool.started`, e [state], [awake] e [max] de um `screen.wait` ou `computer.state`.
 */
data class RunUpdate(
    val seq: Long,
    val type: String,
    val role: String? = null,
    val text: String? = null,
    val delta: String? = null,
    val usesScreen: Boolean = false,
    val state: String? = null,
    val awake: Int? = null,
    val max: Int? = null,
)

/** `GET /api/agent-runs/{id}/updates`: uma página depois do cursor. */
data class RunUpdatesPage(
    val items: List<RunUpdate>,
    val cursor: Long,
    val finished: Boolean,
)

data class RunMessage(
    val seq: Long,
    val role: RunRole,
    val text: String,
)

/** Uma fala como a tela a mostra; [draft] é o texto que o agente ainda escreve (com o cursor). */
data class RunTurn(
    val role: RunRole,
    val text: String,
    val draft: Boolean = false,
)

/**
 * A conversa até o [cursor]. [pending] é o rascunho do agente: a mensagem dele, quando chega, traz o texto inteiro do turno e o
 * rascunho some.
 */
data class RunConversation(
    val cursor: Long = 0,
    val messages: List<RunMessage> = emptyList(),
    val pending: String = "",
    /** A execução chamou uma ferramenta da tela do computador. */
    val usesScreen: Boolean = false,
    /** Uma ferramenta da tela espera a pessoa devolver o controle. */
    val waitingScreen: Boolean = false,
    val computer: RunComputer? = null,
) {
    /** O aviso do computador: enquanto a execução anda, e depois só o de que ele não ligou. */
    fun computerNotice(active: Boolean): RunComputer? = computer?.takeIf { active || it.state == RunComputerState.StartFailed }

    /** O atalho para a tela vale enquanto a execução que a usa ainda roda. */
    fun screenShortcut(active: Boolean): Boolean = active && (usesScreen || waitingScreen)

    /** Aplica as atualizações em ordem; as que o cursor já passou (a página e o stream se sobrepõem) são ignoradas. */
    fun apply(updates: List<RunUpdate>): RunConversation = updates.fold(this) { state, update -> state.applyOne(update) }

    private fun applyOne(update: RunUpdate): RunConversation {
        if (update.seq <= cursor) return this
        val moved = copy(cursor = update.seq)
        return when (update.type) {
            "message" -> {
                val role = RunRole.fromCode(update.role) ?: return moved
                moved.copy(
                    messages = messages + RunMessage(update.seq, role, update.text.orEmpty()),
                    pending = if (role == RunRole.Assistant) "" else pending,
                )
            }
            "text" -> moved.copy(pending = pending + update.delta.orEmpty())
            "message.discarded", "run.finished" -> moved.copy(pending = "")
            "tool.started" -> if (update.usesScreen) moved.copy(usesScreen = true) else moved
            "screen.wait" -> moved.copy(waitingScreen = update.state == "waiting")
            "computer.state" ->
                moved.copy(
                    computer =
                        RunComputerState.entries
                            .firstOrNull { it.code == update.state }
                            ?.let { RunComputer(it, update.awake, update.max) },
                )
            else -> moved
        }
    }

    companion object {
        val Empty = RunConversation()
    }
}

/**
 * As falas da conversa. [prompt] entra quando o log não traz a fala da pessoa (a execução abriu por fora do chat); o rascunho
 * do agente fica no fim.
 */
fun RunConversation.turns(prompt: String = ""): List<RunTurn> {
    val asked = messages.any { it.role == RunRole.User }
    return buildList {
        if (!asked && prompt.isNotEmpty()) add(RunTurn(RunRole.User, prompt))
        messages.forEach { add(RunTurn(it.role, it.text)) }
        if (pending.isNotEmpty()) add(RunTurn(RunRole.Assistant, pending, draft = true))
    }
}

/** O tamanho da página do log que o app pede: o mesmo do web. */
const val RUN_UPDATES_PAGE_SIZE = 200

/** Lê o log inteiro pelas páginas, a partir do cursor de [from]: recarregar reconstrói tudo, e a releitura segue de onde parou. */
suspend fun AgentRunRepository.readConversation(
    runId: String,
    from: RunConversation = RunConversation.Empty,
): RunConversation {
    var conversation = from
    while (true) {
        val page = updates(runId, conversation.cursor, RUN_UPDATES_PAGE_SIZE)
        conversation = conversation.apply(page.items)
        if (page.items.size < RUN_UPDATES_PAGE_SIZE) return conversation
    }
}

/** Lê o log de uma execução a partir do que já se tem: o chat acompanha por ele o computador do turno. */
fun interface RunLog {
    suspend fun read(
        runId: String,
        from: RunConversation,
    ): RunConversation

    companion object {
        /** Sem log: nada se sabe do computador. */
        val None = RunLog { _, from -> from }
    }
}
