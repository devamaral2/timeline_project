/**
 * Os status de pessoa do ADR 0047 (Em aberto, Reservada, Feito, Cancelada, Sem status), escritos aqui por uma razão só:
 * o Android e o web saem da mesma spec ao mesmo tempo, e os módulos do web que ainda guardam os sete status antigos
 * (`human-status-names`, a faceta de status de `task-facets`, `humanStatusOptions`) mudam na branch do web. Os geradores
 * que dependem deles usam esta cópia; quando o web mudar, troque estes imports pelos do web e apague este arquivo.
 */
import type { HumanTaskStatus } from "../../../packages/contracts/src/tasks/task-types";
import { agentStatusNames } from "../../../apps/web/src/components/tasks/agent-status-names";
import { taskFacetDefs as webTaskFacetDefs } from "../../../apps/web/src/lib/tasks/task-facets";

/** Os quatro status de pessoa, na ordem do seletor. "Sem status" é a ausência de status. */
export const HUMAN_STATUSES = ["todo", "reserved", "done", "cancel"] as const satisfies readonly HumanTaskStatus[];

export const humanStatusNames: Record<(typeof HUMAN_STATUSES)[number], string> = {
  todo: "Em aberto",
  reserved: "Reservada",
  done: "Feito",
  cancel: "Cancelada",
};

/** O nome da tarefa de pessoa sem status: a de referência, que só marca um horário na agenda. */
export const REFERENCE_STATUS_NAME = "Sem status";

/** Os status que o seletor oferece: os quatro, para a tarefa longa e para as demais. */
export function humanStatusOptions(): readonly string[] {
  return HUMAN_STATUSES;
}

interface StatusCard {
  actor: string;
  status?: string;
}

/** O status como a ficha o escreve: o nome, não o código. Pessoa e agente dividem a ficha quando o nome é o mesmo. */
export function taskStatusFacetValue(card: StatusCard): string {
  if (card.status === undefined) return REFERENCE_STATUS_NAME;
  if (card.actor === "agent") return (agentStatusNames as Record<string, string>)[card.status] ?? card.status;
  return (humanStatusNames as Record<string, string>)[card.status] ?? card.status;
}

/** A ordem das fichas de status: as de pessoa, as de agente e, por último, a tarefa sem status. */
export const STATUS_FACET_ORDER: readonly string[] = [
  ...new Set([...Object.values(humanStatusNames), ...Object.values(agentStatusNames), REFERENCE_STATUS_NAME]),
];

/** As facetas do web, com a de status trocada pela dos cinco status. */
export function taskFacetDefs(...args: Parameters<typeof webTaskFacetDefs>): ReturnType<typeof webTaskFacetDefs> {
  return webTaskFacetDefs(...args).map((def) =>
    def.id === "status"
      ? { ...def, valuesOf: (card) => [taskStatusFacetValue(card)], order: STATUS_FACET_ORDER }
      : def,
  );
}
