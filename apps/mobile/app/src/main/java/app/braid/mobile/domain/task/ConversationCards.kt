package app.braid.mobile.domain.task

import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.RequestRoute

/*
 * As conversas na lista de Tarefas (S31c e S31b, spec 346). Depois do corte as conversas do `agents.db` já não são tarefa e não
 * saem de `GET /api/tasks/tracked`: a lista as lê de `GET /api/requests` e as desenha como a linha de agente de sempre (tipo
 * `chat`). A cópia, no app, de `conversation-cards.ts` do web.
 */

/** A conversa da lista de pedidos como a linha de agente da lista de Tarefas; o id é o da conversa. */
fun AgentRequest.toConversationCard(): TaskCard =
    TaskCard(
        id = id,
        actor = TaskActor.Agent,
        kind = TaskKind.Chat,
        status = status,
        name = title,
        startedAt = createdAt,
        estimatedFinishAt = null,
        longRunning = false,
        tags = emptyList(),
        revision = 0,
        project = project,
        situation = situation,
        model = model,
        local = route == RequestRoute.Local,
    )

/**
 * A lista de Tarefas: as tarefas de pessoa acompanhadas e as conversas dos [requests] (só as `chat`, e só as de nome que casa
 * com a [query], porque a lista de pedidos não tem busca). A tarefa de agente que sobrou no app.db não entra: o cartão `chat`
 * antigo, fora da janela dos 50 pedidos mais novos, deixa a lista (abre ainda pelo endereço da tarefa). As conversas vêm antes:
 * são o que a pessoa mexeu por último.
 */
fun withConversations(
    tracked: List<TaskCard>,
    requests: List<AgentRequest>,
    query: String,
): List<TaskCard> {
    val shown = requests.filter { it.kind == TaskKind.Chat && nameMatchesSearch(it.title, query) }.map { it.toConversationCard() }
    return shown + tracked.filter { it.actor != TaskActor.Agent }
}
