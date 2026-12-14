package app.braid.mobile.domain.task

import app.braid.mobile.domain.timeline.taskDayKeysOf

/** Tarefas de agente que a agenda nunca mostra (ADR 0021, 0031 e 0036). */
private val OFF_AGENDA_KINDS =
    setOf(TaskKind.Step, TaskKind.SaveContent, TaskKind.SaveContentWithTranscription, TaskKind.Deploy, TaskKind.Cron, TaskKind.CronRun)

/**
 * Um cartão que entra na agenda: tem início, não é tarefa longa nem de um tipo fora da agenda, mesmo quando a resposta o traz.
 * A tarefa de pessoa cancelada sai da agenda (ADR 0047): o servidor já a exclui da consulta, e aqui ela sai também de uma
 * resposta que a traga.
 */
fun TaskCard.isAgendaCard(): Boolean =
    startedAt != null && !longRunning && kind !in OFF_AGENDA_KINDS && !(actor == TaskActor.Human && status == TaskStatus.Cancel)

/**
 * Agrupa e ordena os cartões por dia. Uma tarefa que atravessa a meia-noite
 * aparece no dia em que começou e no dia em que termina; ids repetidos entre
 * páginas valem uma vez; dentro do dia a ordem é início e depois id.
 */
fun agendaTasksByDay(cards: List<TaskCard>): Map<String, List<TaskCard>> {
    val byDay = mutableMapOf<String, MutableList<TaskCard>>()
    val seen = mutableSetOf<String>()
    for (card in cards) {
        if (!seen.add(card.id) || !card.isAgendaCard()) continue
        val startedAt = checkNotNull(card.startedAt)
        for (dayKey in taskDayKeysOf(startedAt, card.estimatedFinishAt)) {
            byDay.getOrPut(dayKey) { mutableListOf() }.add(card)
        }
    }
    return byDay.mapValues { (_, dayCards) ->
        dayCards.sortedWith(compareBy<TaskCard> { it.startedAt }.thenBy { it.id })
    }
}
