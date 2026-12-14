package app.braid.mobile.domain.task

/*
 * As abas da lista de Tarefas (ADR 0047): uma por status de pessoa, mais "Sem status" (a tarefa de referência). Cada aba é
 * uma lista simples, sem gavetas. Funções puras, conferidas em `TaskTabsTest`. Não há função do web para conferir (o web
 * as escreve ao mesmo tempo, pela mesma spec): a regra de aba e a ordem são as de `.scratch/tarefas-status/README.md`.
 */

/** As abas, na ordem da tela. [status] é o status que a aba reúne; `null` é a aba Sem status. */
enum class TaskTab(
    /** O nome estável da aba: o teste e o `semantics` se entendem por ele. */
    val code: String,
    val title: String,
    val status: TaskStatus?,
) {
    Open("open", "Em aberto", TaskStatus.Todo),
    Reserved("reserved", "Reservadas", TaskStatus.Reserved),
    Done("done", "Feitas", TaskStatus.Done),
    Cancelled("cancelled", "Canceladas", TaskStatus.Cancel),
    NoStatus("no-status", "Sem status", null),
}

/**
 * A aba de uma tarefa de pessoa. O status que o app não conhece fica à vista, em Em aberto (como o desconhecido ficava
 * em Em aberto). Tarefa de agente não tem aba: a lista só mostra tarefas de pessoa.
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
 * A ordem de cada aba. Em aberto, por data (as atrasadas vêm primeiro por serem as mais antigas; as sem data, no fim);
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

/** Uma aba com as linhas que ela mostra, já na ordem da tela. */
class TaskTabRows(
    val tab: TaskTab,
    val cards: List<TaskCard>,
) {
    val count: Int get() = cards.size
}

/** Reparte as linhas nas cinco abas, todas presentes (vazias também: a contagem diz zero), cada uma ordenada. */
fun tabsOf(rows: List<TaskCard>): List<TaskTabRows> {
    val byTab = rows.groupBy { tabOf(it) }
    return TaskTab.entries.map { tab -> TaskTabRows(tab, sortTab(tab, byTab[tab].orEmpty())) }
}
