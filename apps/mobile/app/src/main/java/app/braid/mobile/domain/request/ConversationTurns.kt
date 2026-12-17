package app.braid.mobile.domain.request

import app.braid.mobile.domain.task.isOpenAgentStatus

/*
 * Os turnos de uma conversa como o chat os lê: o par de `turnsOf` e `turnView` do web.
 */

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
            cache = cache,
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
        cache = turn.cache,
        entries = turn.trace?.entries.orEmpty(),
        turns = emptyList(),
    )
