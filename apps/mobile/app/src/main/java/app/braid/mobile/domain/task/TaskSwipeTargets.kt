package app.braid.mobile.domain.task

/*
 * O que cada parada do gesto faz numa tarefa de pessoa (ADR 0047, spec "Deslizar com paradas"): para a direita, a primeira
 * parada é Feito e a segunda, Cancelar; para a esquerda, Reservar. Reservada devolve a Em aberto para a esquerda; Feita e
 * Cancelada só voltam a Em aberto, para a direita. Função pura, conferida em `TaskSwipeTargetsTest` contra a fixture gerada
 * do `taskSwipe` do web; a lista de Tarefas e a Agenda usam a mesma.
 */

/** Onde a linha está: na lista de Tarefas, a que muda de status sai da aba; na Agenda, Feito e Em aberto ficam no dia. */
enum class TaskSwipeContext { Tasks, Agenda }

/** Uma parada: o status para onde a tarefa vai, o nome dela e se a linha fica onde está depois da ação (a Agenda). */
data class TaskSwipeStop(
    val status: TaskStatus,
    val label: String,
    val stays: Boolean = false,
)

/** As paradas de cada lado; `null` onde não há ação (o lado cede um pouco e mais nada). */
data class TaskSwipeTargets(
    val right: TaskSwipeStop?,
    /** A segunda parada da direita (Cancelar); só onde Feito é a primeira. */
    val rightSecond: TaskSwipeStop?,
    val left: TaskSwipeStop?,
)

private val DONE = TaskSwipeStop(TaskStatus.Done, "Feito")
private val RESERVE = TaskSwipeStop(TaskStatus.Reserved, "Reservar")
private val CANCEL = TaskSwipeStop(TaskStatus.Cancel, "Cancelar")
private val REOPEN = TaskSwipeStop(TaskStatus.Todo, "Em aberto")

/**
 * Em aberto e Sem status: para a esquerda reserva, na primeira parada da direita faz Feito e na segunda Cancelar. Reservada:
 * para a esquerda devolve a Em aberto, na direita Feito e Cancelar. Feita e Cancelada: para a direita devolve a Em aberto, para
 * a esquerda nada. Na Agenda o Feito e o "voltar a Em aberto" deixam a linha no dia. Tarefa de agente não desliza (`null`).
 */
fun taskSwipeTargets(
    card: TaskCard,
    context: TaskSwipeContext = TaskSwipeContext.Tasks,
): TaskSwipeTargets? {
    if (card.actor != TaskActor.Human) return null
    val inAgenda = context == TaskSwipeContext.Agenda
    val done = if (inAgenda) DONE.copy(stays = true) else DONE
    return when (card.status) {
        TaskStatus.Done, TaskStatus.Cancel ->
            TaskSwipeTargets(right = if (inAgenda) REOPEN.copy(stays = true) else REOPEN, rightSecond = null, left = null)
        TaskStatus.Reserved -> TaskSwipeTargets(right = done, rightSecond = CANCEL, left = REOPEN)
        else -> TaskSwipeTargets(right = done, rightSecond = CANCEL, left = RESERVE)
    }
}
