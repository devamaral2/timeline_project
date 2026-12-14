package app.braid.mobile.domain.task

/*
 * As gavetas da lista de Tarefas (ADR 0047): uma por status de pessoa, mais "Sem status" (a tarefa de referência),
 * empilhadas em cascata. Cada gaveta é uma lista simples. Funções puras, conferidas em `TaskTabsTest` contra a fixture,
 * que o gerador confere contra o web (`lib/tasks/task-tabs.ts`).
 */

/** As gavetas, na ordem da tela. [status] é o status que a gaveta reúne; `null` é a Sem status. */
enum class TaskTab(
    /** O nome estável da gaveta: o teste e o `semantics` se entendem por ele. */
    val code: String,
    val title: String,
    val status: TaskStatus?,
    /** Em aberto e Reservadas abrem abertas; as demais, fechadas (`TASK_TABS` do web). */
    val collapsedByDefault: Boolean,
) {
    Open("open", "Em aberto", TaskStatus.Todo, collapsedByDefault = false),
    Reserved("reserved", "Reservadas", TaskStatus.Reserved, collapsedByDefault = false),
    Done("done", "Feitas", TaskStatus.Done, collapsedByDefault = true),
    Cancelled("cancelled", "Canceladas", TaskStatus.Cancel, collapsedByDefault = true),
    NoStatus("no-status", "Sem status", null, collapsedByDefault = true),
}

/**
 * A gaveta de uma tarefa de pessoa. O status que o app não conhece fica à vista, em Em aberto (como o desconhecido ficava
 * em Em aberto). Tarefa de agente não tem gaveta: a lista só mostra tarefas de pessoa.
 */
fun tabOf(card: TaskCard): TaskTab? {
    if (card.actor != TaskActor.Human) return null
    return when (card.status) {
        null -> TaskTab.NoStatus
        TaskStatus.Reserved -> TaskTab.Reserved
        TaskStatus.Done -> TaskTab.Done
        TaskStatus.Cancel -> TaskTab.Cancelled
        else -> TaskTab.Open
    }
}

/** O instante que situa a tarefa na lista: o início ou, na tarefa longa, o prazo. `null` quando ela não tem data. */
private fun taskDate(card: TaskCard) = if (card.longRunning) card.estimatedFinishAt else card.startedAt

/**
 * A ordem de cada gaveta. Em aberto, por data (as atrasadas vêm primeiro por serem as mais antigas; as sem data, no fim);
 * Reservadas, Feitas e Canceladas, pela última alteração, a mais recente em cima; Sem status, por início. O empate fica
 * com a ordem recebida (a ordenação é estável).
 */
fun sortTab(
    tab: TaskTab,
    cards: List<TaskCard>,
): List<TaskCard> =
    when (tab) {
        TaskTab.Open -> cards.sortedWith(compareBy(nullsLast()) { taskDate(it) })
        TaskTab.Reserved, TaskTab.Done, TaskTab.Cancelled -> cards.sortedWith(compareByDescending(nullsFirst()) { it.updatedAt })
        TaskTab.NoStatus -> cards.sortedWith(compareBy(nullsLast()) { it.startedAt })
    }

/** Uma gaveta com as linhas que ela mostra, já na ordem da tela. */
class TaskTabRows(
    val tab: TaskTab,
    val cards: List<TaskCard>,
) {
    val count: Int get() = cards.size
}

/** Reparte as linhas nas cinco gavetas, todas presentes (a tela esconde a vazia), cada uma ordenada. */
fun tabsOf(rows: List<TaskCard>): List<TaskTabRows> {
    val byTab = rows.groupBy { tabOf(it) }
    return TaskTab.entries.map { tab -> TaskTabRows(tab, sortTab(tab, byTab[tab].orEmpty())) }
}
