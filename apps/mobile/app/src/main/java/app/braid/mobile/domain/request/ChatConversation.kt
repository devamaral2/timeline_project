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

/** Um modelo que respondeu na conversa, pelo provedor dele; [hermes] quando quem o usou foi o Hermes. */
data class ConversationModel(
    val provider: ModelProvider,
    val model: String,
    val hermes: Boolean,
)

/**
 * Os modelos da conversa: cada combinação de Hermes (ou não), provedor e modelo uma vez, na ordem em que apareceu nos
 * turnos. O turno de que só se sabe o provedor fica de fora: provedor não é modelo.
 */
fun modelsOf(request: AgentRequest): List<ConversationModel> =
    request.turns
        .mapNotNull { turn -> turn.answeredBy?.let { by -> by.model?.let { ConversationModel(by.provider, it, by.hermes) } } }
        .distinct()

/** Só a hora ("07:42") quando é hoje; de outro dia, com o dia ("ontem, 21:12"). */
fun momentOfDay(
    instant: Instant,
    now: Instant,
): String = if (dayKeyOf(instant) == dayKeyOf(now)) formatTime(instant) else whenLabel(instant, now)

/**
 * Os turnos de uma conversa como o chat os lê: `turns` em ordem (o topo espelha o último) ou, num pedido sem eles, o próprio
 * pedido como um turno só (par de `turnsOf` do web).
 */
fun AgentRequest.conversationTurns(): List<RequestTurn> {
    if (turns.isNotEmpty()) return turns
    return listOf(
        RequestTurn(
            id = id,
            text = text ?: title,
            createdAt = createdAt,
            finishedAt = if (isOpenAgentStatus(status)) null else updatedAt,
            route = route,
            status = status,
            steps = steps,
            entities = entities,
            message = message,
            errorCode = errorCode,
            progress = progress,
            trace = trace,
        ),
    )
}

/**
 * O turno como um pedido: a identidade da conversa com o que o turno fez, que é o que a caixa de processo e o
 * acompanhamento do chat leem (par de `turnView` do web).
 */
fun AgentRequest.asTurn(turn: RequestTurn): AgentRequest =
    copy(
        route = turn.route,
        status = turn.status,
        text = turn.text,
        steps = turn.steps,
        entities = turn.entities,
        message = turn.message,
        errorCode = turn.errorCode,
        progress = turn.progress,
        trace = turn.trace,
        entries = turn.trace?.entries.orEmpty(),
        turns = emptyList(),
    )
