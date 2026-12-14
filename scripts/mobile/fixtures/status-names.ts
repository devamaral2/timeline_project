/**
 * Os status de pessoa do ADR 0047 (Em aberto, Reservada, Feito, Cancelada, Sem status) para os geradores de fixture.
 * Os nomes e as opções do seletor vêm do web; aqui fica só o nome de status que a fixture de facetas registra por cartão
 * (o web não tem mais a faceta Status, ADR 0047).
 */
import type { HumanTaskStatus } from "../../../packages/contracts/src/tasks/task-types";
import { agentStatusNames } from "../../../apps/web/src/components/tasks/agent-status-names";
import { humanStatusNames, REFERENCE_STATUS_NAME } from "../../../apps/web/src/components/tasks/human-status-names";
import { humanStatusOptions } from "../../../apps/web/src/lib/tasks/task-read-model";

export { humanStatusNames, humanStatusOptions, REFERENCE_STATUS_NAME };

/** Os quatro status de pessoa, na ordem do seletor do web. "Sem status" é a ausência de status. */
export const HUMAN_STATUSES = humanStatusOptions() as readonly HumanTaskStatus[];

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
