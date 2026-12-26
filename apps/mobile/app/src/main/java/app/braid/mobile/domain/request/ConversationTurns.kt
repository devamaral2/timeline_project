package app.braid.mobile.domain.request

import app.braid.mobile.domain.task.TaskStatus
import app.braid.mobile.domain.task.isOpenAgentStatus
import app.braid.mobile.domain.task.isSuccessAgentStatus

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
            runId = runId,
            agent = agent,
            answeredBy = answeredBy,
            options = options,
            draft = draft,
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
        scheduledTasks = turn.scheduledTasks,
        message = turn.message,
        errorCode = turn.errorCode,
        progress = turn.progress,
        trace = turn.trace,
        cache = turn.cache,
        entries = turn.trace?.entries.orEmpty(),
        turns = emptyList(),
        turnId = turn.id,
        runId = turn.runId,
        agent = turn.agent,
        answeredBy = turn.answeredBy,
        options = turn.options,
        draft = turn.draft,
    )

/** A vista do turno que o topo da conversa descreve agora; sem os turnos, o próprio pedido (par de `currentTurnView` do web). */
fun AgentRequest.currentTurn(): AgentRequest = turns.firstOrNull { it.id == turnId }?.let(::asTurn) ?: this

/**
 * O turno parou numa pergunta do agente (ADR 0046): a execução `awaiting_user` chega à API de pedidos como `waiting`, com a
 * pergunta na mensagem. Para o chat a vez é da pessoa: o turno sai do acompanhamento, a pergunta entra como a fala do agente
 * e a mensagem seguinte da conversa é a resposta. `waiting` sem mensagem (um turno que ainda espera algo) segue aberto.
 * Par de `asksUser` do web.
 */
fun asksUser(
    status: TaskStatus?,
    message: String?,
): Boolean = status == TaskStatus.Waiting && !message.isNullOrBlank()

/** O turno ainda anda: o chat segue relendo e a linha de status mostra o passo. Parado numa pergunta, não anda. */
fun isTurnRunning(
    status: TaskStatus?,
    message: String?,
): Boolean = isOpenAgentStatus(status) && !asksUser(status, message)

/** O turno terminou com uma fala do agente: a resposta, ou a pergunta que ele fez à pessoa. */
fun isTurnAnswered(
    status: TaskStatus?,
    message: String?,
): Boolean = isSuccessAgentStatus(status) || asksUser(status, message)
