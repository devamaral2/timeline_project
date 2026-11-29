import type { HumanTaskStatus } from "@repo/contracts";

/** Os sete nomes de status de pessoa (no glifo, na escolha de status e nas fichas de filtro). */
export const humanStatusNames: Record<HumanTaskStatus, string> = {
  todo: "A fazer",
  toDefine: "Sem data",
  doing: "Em curso",
  inHold: "Em espera",
  done: "Feito",
  cancel: "Cancelado",
  missed: "Não realizado",
};

/** O nome da tarefa de pessoa sem status: ela só marca um horário na agenda. */
export const REFERENCE_STATUS_NAME = "Só agenda";
