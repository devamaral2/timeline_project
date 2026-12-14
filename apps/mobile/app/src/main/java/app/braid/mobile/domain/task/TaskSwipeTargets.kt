package app.braid.mobile.domain.task

/*
 * O que cada gesto faz numa tarefa de pessoa (ADR 0047, pranchas "Gestos na lista de tarefas" e "Gestos na agenda"): para a
 * direita e soltar, para a esquerda e soltar, e para a direita e parar além do limite (o "segurar", que abre as escolhas).
 * Função pura, conferida em `TaskSwipeTest`; a lista de Tarefas e a Agenda usam a mesma.
 */

/**
 * Os status a que cada gesto leva. [right] e [left] são `null` quando o lado trava; [hold] são as escolhas que o "segurar" abre,
 * vazio quando a tarefa não segura (então arrastar para a direita só soltando).
 */
data class TaskSwipeTargets(
    val right: TaskStatus?,
    val left: TaskStatus?,
    val hold: List<TaskStatus>,
)

/**
 * Em aberto e Sem status: para a esquerda reserva, para a direita faz Feito, segurando escolhe Feito ou Cancelar. Reservada: para
 * a esquerda devolve a Em aberto (sem data), para a direita faz Feito ou, segurando, Cancelar. Feita e Cancelada: para a direita
 * devolve a Em aberto, para a esquerda nada. Tarefa de agente não desliza (`null`).
 */
fun taskSwipeTargets(card: TaskCard): TaskSwipeTargets? {
    if (card.actor != TaskActor.Human) return null
    val chooseDoneOrCancel = listOf(TaskStatus.Done, TaskStatus.Cancel)
    return when (card.status) {
        TaskStatus.Done, TaskStatus.Cancel -> TaskSwipeTargets(right = TaskStatus.Todo, left = null, hold = emptyList())
        TaskStatus.Reserved -> TaskSwipeTargets(right = TaskStatus.Done, left = TaskStatus.Todo, hold = chooseDoneOrCancel)
        else -> TaskSwipeTargets(right = TaskStatus.Done, left = TaskStatus.Reserved, hold = chooseDoneOrCancel)
    }
}
