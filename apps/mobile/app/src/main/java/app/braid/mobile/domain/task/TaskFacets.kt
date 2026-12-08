package app.braid.mobile.domain.task

import app.braid.mobile.domain.filters.FacetDef
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.weekOf
import java.time.Instant

/*
 * Port de `apps/web/src/lib/tasks/task-facets.ts`: as facetas das tarefas, para a gaveta de filtros da lista de Tarefas
 * e da Agenda (`domain/filters/Facets.kt`). Funções puras, conferidas contra as fixtures geradas pelas funções TS
 * (`FacetsFixturesTest`). O executor (Você, Agentes) não está aqui: é o modo de visualização, que o shell guarda.
 */

/** O nome de cada tipo de tarefa na ficha, na ordem das fichas (a do web, não a do enum). */
private val KIND_NAMES: List<Pair<String, String>> =
    listOf(
        "common" to "Padrão",
        "meal" to "Refeição",
        "training" to "Treino",
        "sleep" to "Sono",
        "request" to "Pedido",
        "chat" to "Conversa",
        "save_content" to "Página guardada",
        "save_content_with_transcription" to "Vídeo guardado",
        "search_request" to "Pesquisa",
        "build_request" to "Construção",
        "inquiry_request" to "Consulta",
        "review_request" to "Revisão",
        "cron" to "Agendada",
        "cron_run" to "Execução agendada",
        "deploy" to "Deploy",
        "step" to "Passo",
    )

/** O nome do tipo em português (`taskKindName` do web), na ficha e na linha; o código do contrato fica para o detalhe. */
fun taskKindName(kind: TaskKind): String = KIND_NAMES.firstOrNull { it.first == kind.code }?.second ?: kind.code

/** O que o detalhe escreve ao lado do desenho (`taskKindCode` do web): o código, salvo o da execução. */
fun taskKindCode(kind: TaskKind): String = if (kind == TaskKind.CronRun) "execução da cron" else kind.code

/**
 * O status como a ficha o escreve. Pessoa e agente dividem a mesma ficha quando o nome é o mesmo ("Cancelado"), por
 * isso o valor da faceta é o nome, e não o código. Um status que o app não conhece fica com o código [TaskStatus.Unknown].
 */
fun taskStatusFacetValue(card: TaskCard): String {
    val status = card.status ?: return REFERENCE_STATUS_NAME
    val name = if (card.actor == TaskActor.Agent) agentStatusName(status) else humanStatusName(status)
    return name ?: status.code
}

/** A ordem das fichas de status: as de pessoa, as de agente e, por último, a tarefa só de agenda. */
val TASK_STATUS_FACET_ORDER: List<String> =
    (HUMAN_STATUS_NAMES.map { it.second } + AGENT_STATUS_NAMES.map { it.second } + REFERENCE_STATUS_NAME).distinct()

/** O dia que situa a tarefa: o início ou, na tarefa longa, o prazo. `null` quando ela não tem data. */
private fun taskDayKey(card: TaskCard): String? {
    val instant = if (card.longRunning) card.estimatedFinishAt else card.startedAt
    return instant?.let(::dayKeyOf)
}

/** Hoje, atrasada, nesta semana (de domingo a sábado) ou sem dia. Uma tarefa pode ter mais de um. */
fun taskWhenValues(
    card: TaskCard,
    now: Instant,
): List<String> {
    val values = mutableListOf<String>()
    val todayKey = dayKeyOf(now)
    val dayKey = taskDayKey(card)
    if (dayKey == null) values += "none"
    if (dayKey == todayKey) values += "today"
    if (cardIsOverdue(card, now)) values += "overdue"
    if (dayKey != null && dayKey in weekOf(todayKey)) values += "week"
    return values
}

private val WHEN_NAMES: List<Pair<String, String>> =
    listOf("today" to "Hoje", "overdue" to "Atrasadas", "week" to "Esta semana", "none" to "Sem dia")
private val OTHER_NAMES: List<Pair<String, String>> = listOf("artifact" to "Com artefato", "recurring" to "Recorrente")

/** A ordem fixa dos níveis de prioridade: a ordem do enum, de urgente a baixa (`PRIORITY_ORDER` do web). */
private val PRIORITY_ORDER: List<String> = TaskPriority.entries.map { it.code }

/** Os tipos que a Agenda não mostra enquanto "Tipo" não tem escolha: a conversa com a IA. A ficha "Conversa" os traz. */
val AGENDA_HIDDEN_KINDS: List<String> = listOf("chat")

/**
 * As facetas dos cartões dados, na ordem da gaveta, as mesmas na lista de Tarefas e na Agenda. Sem o [now] não há
 * "Quando". [hiddenKinds] são os tipos escondidos por padrão, que a Agenda passa.
 */
fun taskFacetDefs(
    cards: List<TaskCard>,
    now: Instant? = null,
    hiddenKinds: List<String> = emptyList(),
): List<FacetDef<TaskCard>> {
    val projectNames = HashMap<String, String>()
    for (card in cards) projectNames[card.project.id] = card.project.name
    val kindNames = KIND_NAMES.toMap()
    val priorityLabels = TaskPriority.entries.associate { it.code to it.label }
    val whenNames = WHEN_NAMES.toMap()
    val otherNames = OTHER_NAMES.toMap()

    val defs = mutableListOf<FacetDef<TaskCard>>()
    defs +=
        FacetDef(
            id = "status",
            label = "Status",
            valuesOf = { listOf(taskStatusFacetValue(it)) },
            labelOf = { it },
            order = TASK_STATUS_FACET_ORDER,
        )
    defs +=
        FacetDef(
            id = "kind",
            label = "Tipo",
            valuesOf = { listOf(it.kind.code) },
            labelOf = { kindNames[it] ?: it },
            order = KIND_NAMES.map { it.first },
            hiddenByDefault = hiddenKinds,
        )
    defs +=
        FacetDef(
            id = "project",
            label = "Projeto",
            valuesOf = { listOf(it.project.id) },
            labelOf = { projectNames[it] ?: it },
        )
    defs += FacetDef(id = "tag", label = "Tag", valuesOf = { it.tags }, labelOf = { "#$it" })
    defs +=
        FacetDef(
            id = "priority",
            label = "Prioridade",
            valuesOf = { listOf(it.priority.code) },
            labelOf = { priorityLabels[it] ?: it },
            order = PRIORITY_ORDER,
        )
    if (now != null) {
        defs +=
            FacetDef(
                id = "when",
                label = "Quando",
                valuesOf = { taskWhenValues(it, now) },
                labelOf = { whenNames[it] ?: it },
                order = WHEN_NAMES.map { it.first },
            )
    }
    defs +=
        FacetDef(
            id = "other",
            label = "Outros",
            valuesOf = { card ->
                listOfNotNull("artifact".takeIf { card.artifactTypes.isNotEmpty() }, "recurring".takeIf { card.recurrence != null })
            },
            labelOf = { otherNames[it] ?: it },
            order = OTHER_NAMES.map { it.first },
        )
    return defs
}
