package app.braid.mobile.domain.request

import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.formatTime
import java.time.Instant

/*
 * Port de `lib/tasks/chat-conversation.ts`: o que o detalhe da tarefa `chat` mostra da conversa. Conferido contra as
 * fixtures geradas pelas funções do web (`ChatConversationTest`).
 */

/** O tamanho da conversa, o primeiro pedido e como ela anda. */
data class ChatConversation(
    val turnCount: Int,
    /** A primeira mensagem da pessoa, inteira. */
    val firstText: String,
    val firstAt: Instant,
    /** Quando o último turno terminou; nulo enquanto ele roda (a tela diz "agora"). */
    val lastAt: Instant?,
    /** O passo em curso do turno que roda; ausente com o turno terminado. */
    val progress: String?,
)

/**
 * A conversa vista pelo pedido que a API devolve (`kind: "chat"`): `turns` traz os turnos em ordem e o topo espelha o
 * último. Sem `turns`, a conversa é um turno só, o próprio pedido.
 */
fun chatConversationOf(request: AgentRequest): ChatConversation {
    val open = isOpenAgentStatus(request.status)
    val first = request.turns.firstOrNull()
    val last = request.turns.lastOrNull()
    return ChatConversation(
        turnCount = maxOf(request.turns.size, 1),
        firstText = first?.text ?: request.text ?: request.title,
        firstAt = first?.createdAt ?: request.createdAt,
        lastAt = if (open) null else last?.finishedAt ?: request.updatedAt,
        progress = if (open) request.progress else null,
    )
}

/** Só a hora ("07:42") quando é hoje; de outro dia, com o dia ("ontem, 21:12"). */
fun momentOfDay(
    instant: Instant,
    now: Instant,
): String = if (dayKeyOf(instant) == dayKeyOf(now)) formatTime(instant) else whenLabel(instant, now)
