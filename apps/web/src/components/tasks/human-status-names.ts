import type { HumanTaskStatus } from "@repo/contracts";

/** Os quatro nomes de status de pessoa (no glifo, na escolha de status e nos gestos). ADR 0047. */
export const humanStatusNames: Record<HumanTaskStatus, string> = {
  todo: "Em aberto",
  reserved: "Reservada",
  done: "Feito",
  cancel: "Cancelada",
};

/** O nome da tarefa de pessoa sem status (a de referência): ela só marca um horário na agenda. */
export const REFERENCE_STATUS_NAME = "Sem status";
