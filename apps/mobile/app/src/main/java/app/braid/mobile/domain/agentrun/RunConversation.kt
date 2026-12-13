package app.braid.mobile.domain.agentrun

/*
 * A conversa da execução lida pelo log (`GET /api/agent-runs/{id}/updates`): só as falas (o pedido da pessoa e as respostas do
 * agente) e o texto que o agente ainda escreve. Port da parte de `applyUpdates` de `apps/web/src/lib/agent-runs/timeline.ts`
 * que o `RunConversation` do web usa; as ferramentas, os passos e os avisos (o processo) o app não lê. A saída é conferida pela
 * fixture `run-conversation-model`.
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

/** Uma atualização do log; só o que a conversa lê: `role` e `text` de uma `message`, `delta` de um `text`. */
data class RunUpdate(
    val seq: Long,
    val type: String,
    val role: String? = null,
    val text: String? = null,
    val delta: String? = null,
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
) {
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
