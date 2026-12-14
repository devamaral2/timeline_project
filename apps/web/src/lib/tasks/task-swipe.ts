import type { HumanTaskStatus, TaskCardDto } from "@repo/contracts";

/**
 * O que cada gesto faz numa linha de tarefa (ADR 0047, telas "Gestos"): para a direita, Feito (soltando) ou, segurando, a
 * escolha entre Feito e Cancelar; para a esquerda, Reservar. Reservada devolve a Em aberto para a esquerda; Feita e Cancelada
 * só voltam a Em aberto, para a direita. Funções puras: o `SwipeRow` desenha e a tela grava.
 */

export interface TaskSwipeAction {
  kind: "done" | "reserveTask" | "cancel" | "reopen";
  label: string;
  /** O status para onde a tarefa vai. */
  status: HumanTaskStatus;
  /** A linha volta ao lugar depois de escolher, em vez de sair voando e fechar (a agenda, quando a tarefa fica no dia). */
  returns?: boolean;
}

export interface TaskSwipe {
  toRight: TaskSwipeAction | null;
  toLeft: TaskSwipeAction | null;
  /** As duas escolhas de segurar à direita; só onde Feito é a ação do gesto. */
  hold?: readonly [TaskSwipeAction, TaskSwipeAction];
}

/** Onde a linha está: na lista de tarefas, a que muda de status sai da aba; na agenda, Feito e Em aberto ficam no dia. */
export type TaskSwipeContext = "list" | "agenda";

const ACTIONS = {
  done: { kind: "done", label: "Feito", status: "done" },
  reserve: { kind: "reserveTask", label: "Reservar", status: "reserved" },
  cancel: { kind: "cancel", label: "Cancelar", status: "cancel" },
  reopen: { kind: "reopen", label: "Em aberto", status: "todo" },
} as const satisfies Record<string, TaskSwipeAction>;

export function taskSwipe(card: Pick<TaskCardDto, "status">, context: TaskSwipeContext): TaskSwipe {
  // Na agenda a tarefa que fica no dia (Feito, Em aberto) só tem o glifo trocado: a linha volta ao lugar.
  const staysInDay = (action: TaskSwipeAction): TaskSwipeAction => (context === "agenda" ? { ...action, returns: true } : action);
  const done = staysInDay(ACTIONS.done);
  switch (card.status) {
    case "done":
    case "cancel":
      return { toRight: staysInDay(ACTIONS.reopen), toLeft: null };
    case "reserved":
      return { toRight: done, toLeft: ACTIONS.reopen, hold: [done, ACTIONS.cancel] };
    case "todo":
    case undefined:
      return { toRight: done, toLeft: ACTIONS.reserve, hold: [done, ACTIONS.cancel] };
  }
}

/**
 * O cartão como a lista o mostra logo depois do gesto, antes da releitura: o status novo e, na reservada, sem as datas (o
 * domínio as apaga; a tela só antecipa para a linha chegar à aba certa sem piscar).
 */
export function afterStatusChange(card: TaskCardDto, status: HumanTaskStatus | null, now: Date): TaskCardDto {
  const next: TaskCardDto = { ...card, updatedAt: now.toISOString() };
  if (status === null) delete next.status;
  else next.status = status;
  if (status === "reserved") {
    delete next.startedAt;
    delete next.estimatedFinishAt;
  }
  return next;
}
