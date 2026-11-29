package app.braid.mobile.domain.chat

import app.braid.mobile.domain.task.TaskSituation

/**
 * O que um toque num dos dois ícones (Revisada, Guardada) faz com a escolha da conversa: liga o que estava desligado ou, no
 * que estava ligado, desliga os dois (a conversa fica para revisar). Par de `toggledReviewChoice` do web.
 */
fun toggledReviewChoice(
    current: TaskSituation,
    tapped: TaskSituation,
): TaskSituation = if (current == tapped) TaskSituation.ToReview else tapped
