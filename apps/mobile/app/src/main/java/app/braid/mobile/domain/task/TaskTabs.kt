package app.braid.mobile.domain.task

/*
 * As abas da lista de Tarefas (ADR 0047, spec "Deslizar com paradas"): uma por status de pessoa, na ordem da tela, cada uma uma
 * lista simples. Funções puras, conferidas em `TaskTabsTest` contra a fixture, que o gerador confere contra o web
 * (`lib/tasks/task-tabs.ts`). A tarefa Sem status não tem aba: ela só aparece na Agenda.
 */

/** As abas, na ordem da tela. [status] é o status que a aba reúne. */
enum class TaskTab(
    /** O nome estável da aba: o teste e o `semantics` se entendem por ele. */
    val code: String,
    val title: String,
    val status: TaskStatus,
) {
    Open("open", "Em aberto", TaskStatus.Todo),
    Reserved("reserved", "Reservadas", TaskStatus.Reserved),
    Done("done", "Feitas", TaskStatus.Done),
    Cancelled("cancelled", "Canceladas", TaskStatus.Cancel),
}

/**
 * A aba de uma tarefa de pessoa: o status dela. O status que o app não conhece fica à vista, em Em aberto (como o desconhecido
 * ficava em Em aberto). Tarefa de agente e tarefa Sem status não têm aba (`null`).
 */
fun tabOf(card: TaskCard): TaskTab? {
    if (card.actor != TaskActor.Human) return null
    return when (card.status) {
        null -> null
        TaskStatus.Reserved -> TaskTab.Reserved
        TaskStatus.Done -> TaskTab.Done
        TaskStatus.Cancel -> TaskTab.Cancelled
        else -> TaskTab.Open
    }
}

/** A aba onde uma linha cai ao ganhar [status]; `null` para Sem status. */
fun tabOfStatus(status: TaskStatus?): TaskTab? = status?.let { target -> TaskTab.entries.firstOrNull { it.status == target } }

/** O instante que situa a tarefa na lista: o início ou, na tarefa longa, o prazo. `null` quando ela não tem data. */
private fun taskDate(card: TaskCard) = if (card.longRunning) card.estimatedFinishAt else card.startedAt

/**
 * A ordem de cada aba. Em aberto, por data (as atrasadas vêm primeiro por serem as mais antigas; as sem data, no fim);
 * Reservadas, Feitas e Canceladas, pela última alteração, a mais recente em cima. O empate fica com a ordem recebida (a
 * ordenação é estável).
 */
fun sortTab(
    tab: TaskTab,
    cards: List<TaskCard>,
): List<TaskCard> =
    when (tab) {
        TaskTab.Open -> cards.sortedWith(compareBy(nullsLast()) { taskDate(it) })
        TaskTab.Reserved, TaskTab.Done, TaskTab.Cancelled -> cards.sortedWith(compareByDescending(nullsFirst()) { it.updatedAt })
    }

/** Uma aba com as linhas que ela mostra, já na ordem da tela. */
class TaskTabRows(
    val tab: TaskTab,
    val cards: List<TaskCard>,
) {
    val count: Int get() = cards.size
}

/** Reparte as linhas nas quatro abas, todas presentes (a vazia continua na faixa, com 0), cada uma ordenada. */
fun tabsOf(rows: List<TaskCard>): List<TaskTabRows> {
    val byTab = rows.groupBy { tabOf(it) }
    return TaskTab.entries.map { tab -> TaskTabRows(tab, sortTab(tab, byTab[tab].orEmpty())) }
}
