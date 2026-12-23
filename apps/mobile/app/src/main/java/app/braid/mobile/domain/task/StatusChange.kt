package app.braid.mobile.domain.task

import java.time.Instant

/** O que o `PATCH` faz com `finishedAt`: não toca, grava a conclusão ou a apaga. */
sealed interface FinishedAtChange {
    data object Unchanged : FinishedAtChange

    data class Set(
        val at: Instant,
    ) : FinishedAtChange

    data object Cleared : FinishedAtChange
}

/**
 * O `PATCH /api/tasks/{id}` que troca o status: a revisão lida, o novo status (`null` é "Sem status": a tarefa volta a ser
 * de referência) e o que acontece com a conclusão.
 */
data class StatusPatch(
    val expectedRevision: Int,
    val status: TaskStatus?,
    val finishedAt: FinishedAtChange,
)

/** A ordem dos quatro status de pessoa no seletor. */
private val HUMAN_STATUS_ORDER = listOf(TaskStatus.Todo, TaskStatus.Reserved, TaskStatus.Done, TaskStatus.Cancel)

/** Os quatro status que o seletor oferece; a tarefa longa e as demais têm os mesmos (ADR 0047). */
@Suppress("UNUSED_PARAMETER")
fun humanStatusOptions(longRunning: Boolean): List<TaskStatus> = HUMAN_STATUS_ORDER

/**
 * As opções da folha de status: os quatro e, por último, "Sem status" (`null`). O domínio recusa a tarefa de referência
 * sem data de início e a tarefa longa sempre tem status; por isso "Sem status" só aparece para a tarefa comum que tem
 * início (toda reservada, que nunca tem data, fica sem ela).
 */
fun statusPickerOptions(
    longRunning: Boolean,
    hasStartDate: Boolean,
): List<TaskStatus?> = humanStatusOptions(longRunning) + if (longRunning || !hasStartDate) emptyList() else listOf(null)

/**
 * Concluir envia `finishedAt` com o instante atual e sair de `done` o envia nulo: a API não grava a conclusão
 * sozinha. A revisão é a do cartão que a tela leu.
 */
fun statusPatch(
    card: TaskCard,
    status: TaskStatus?,
    now: Instant,
): StatusPatch =
    StatusPatch(
        expectedRevision = card.revision,
        status = status,
        finishedAt =
            when {
                status == TaskStatus.Done -> FinishedAtChange.Set(now)
                card.status == TaskStatus.Done -> FinishedAtChange.Cleared
                else -> FinishedAtChange.Unchanged
            },
    )

/** A agendada que espera (o horário ou a ativação da pessoa): nada dela está em andamento. */
fun isAwaitingSchedule(card: TaskCard): Boolean =
    card.kind == TaskKind.Cron &&
        (card.status == TaskStatus.Preparing || card.status == TaskStatus.Queued || card.status == TaskStatus.AwaitingActivation)

/**
 * Há tarefa de agente na fila, executando ou aguardando você? Só ela faz a lista se reler a cada intervalo curto; tarefa de
 * pessoa nunca conta, nem a agendada que só aguarda o horário.
 */
fun hasOpenAgentTask(cards: List<TaskCard>): Boolean =
    cards.any { it.actor == TaskActor.Agent && isOpenAgentStatus(it.status) && !isAwaitingSchedule(it) }
