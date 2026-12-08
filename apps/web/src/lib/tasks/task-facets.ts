import type { AgentTaskStatus, HumanTaskStatus, TaskCardDto, TaskKind, TaskPriority } from "@repo/contracts";
import { dayKeyOf, weekOf } from "@repo/timeline";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { humanStatusNames, REFERENCE_STATUS_NAME } from "@/components/tasks/human-status-names";
import { taskPriorityLabels } from "@/components/tasks/task-priority-mark";
import type { FacetDef } from "@/lib/filters/facets";
import { cardIsOverdue } from "./card-text";
import { PRIORITY_ORDER } from "./task-filters";

/**
 * As facetas das tarefas, para a gaveta de filtros da lista de tarefas e da agenda (`lib/filters/facets.ts`).
 * Funções puras: quem chama passa os cartões e o `now`. O executor (Você, Agentes) não está aqui: é o modo de
 * visualização, que o shell guarda e a consulta leva (`lib/tasks/view-mode.ts`).
 */

/** O nome de cada tipo de tarefa na ficha. Tipo que o app ainda não conhece aparece com o código do contrato. */
const KIND_NAMES: Record<TaskKind, string> = {
  common: "Padrão",
  meal: "Refeição",
  training: "Treino",
  sleep: "Sono",
  request: "Pedido",
  chat: "Conversa",
  save_content: "Página guardada",
  save_content_with_transcription: "Vídeo guardado",
  search_request: "Pesquisa",
  build_request: "Construção",
  inquiry_request: "Consulta",
  review_request: "Revisão",
  cron: "Agendada",
  cron_run: "Execução agendada",
  deploy: "Deploy",
  step: "Passo",
};

/** O nome do tipo na ficha e na linha, em português; o código do contrato fica para o detalhe. */
export function taskKindName(kind: TaskKind): string {
  return KIND_NAMES[kind] ?? kind;
}

/** O que o detalhe escreve ao lado do desenho: o código do contrato, salvo o da execução, que não diz nada a quem lê. */
export function taskKindCode(kind: TaskKind): string {
  return kind === "cron_run" ? "execução da cron" : kind;
}

/**
 * O status como a ficha o escreve. Pessoa e agente dividem a mesma ficha quando o nome é o mesmo ("Cancelado"), por
 * isso o valor da faceta é o nome, e não o código.
 */
export function taskStatusFacetValue(card: Pick<TaskCardDto, "actor" | "status">): string {
  if (card.status === undefined) return REFERENCE_STATUS_NAME;
  if (card.actor === "agent") return agentStatusNames[card.status as AgentTaskStatus] ?? card.status;
  return humanStatusNames[card.status as HumanTaskStatus] ?? card.status;
}

/** A ordem das fichas de status: as de pessoa, as de agente e, por último, a tarefa só de agenda. */
const STATUS_ORDER: readonly string[] = [
  ...new Set([...Object.values(humanStatusNames), ...Object.values(agentStatusNames), REFERENCE_STATUS_NAME]),
];

/** O dia que situa a tarefa: o início ou, na tarefa longa, o prazo. `null` quando ela não tem data. */
function taskDayKey(card: TaskCardDto): string | null {
  const instant = card.longRunning ? card.estimatedFinishAt : card.startedAt;
  return instant ? dayKeyOf(instant) : null;
}

/** Hoje, atrasada, nesta semana (de domingo a sábado) ou sem dia. Uma tarefa pode ter mais de um. */
function whenValues(card: TaskCardDto, now: Date): string[] {
  const values: string[] = [];
  const todayKey = dayKeyOf(now);
  const dayKey = taskDayKey(card);
  if (dayKey === null) values.push("none");
  if (dayKey === todayKey) values.push("today");
  if (cardIsOverdue(card, now)) values.push("overdue");
  if (dayKey !== null && weekOf(todayKey).includes(dayKey)) values.push("week");
  return values;
}

/** "Sem dia", e não "Sem data": esse é o nome de um status, que já tem ficha na fileira de cima. */
const WHEN_NAMES: Record<string, string> = { today: "Hoje", overdue: "Atrasadas", week: "Esta semana", none: "Sem dia" };
const OTHER_NAMES: Record<string, string> = { artifact: "Com artefato", recurring: "Recorrente" };

/** Os tipos que a agenda não mostra enquanto "Tipo" não tem escolha: a conversa com a IA. A ficha "Conversa" os traz. */
export const AGENDA_HIDDEN_KINDS: readonly TaskKind[] = ["chat"];

/**
 * As facetas dos cartões dados, na ordem da gaveta, as mesmas na lista de tarefas e na agenda. Sem o `now` (o relógio
 * ainda não montou) não há "Quando". `hiddenKinds` são os tipos escondidos por padrão, que a agenda passa.
 */
export function taskFacetDefs(cards: readonly TaskCardDto[], now?: Date, hiddenKinds?: readonly TaskKind[]): FacetDef<TaskCardDto>[] {
  const projectNames = new Map<string, string>();
  for (const card of cards) projectNames.set(card.project.id, card.project.name);

  const defs: FacetDef<TaskCardDto>[] = [
    { id: "status", label: "Status", valuesOf: (card) => [taskStatusFacetValue(card)], labelOf: (value) => value, order: STATUS_ORDER },
    {
      id: "kind",
      label: "Tipo",
      valuesOf: (card) => [card.kind],
      labelOf: (value) => KIND_NAMES[value as TaskKind] ?? value,
      order: Object.keys(KIND_NAMES),
      ...(hiddenKinds ? { hiddenByDefault: hiddenKinds } : {}),
    },
    { id: "project", label: "Projeto", valuesOf: (card) => [card.project.id], labelOf: (value) => projectNames.get(value) ?? value },
    { id: "tag", label: "Tag", valuesOf: (card) => card.tags, labelOf: (value) => `#${value}` },
    {
      id: "priority",
      label: "Prioridade",
      valuesOf: (card) => [card.priority],
      labelOf: (value) => taskPriorityLabels[value as TaskPriority] ?? value,
      order: PRIORITY_ORDER,
    },
  ];
  if (now) {
    defs.push({
      id: "when",
      label: "Quando",
      valuesOf: (card) => whenValues(card, now),
      labelOf: (value) => WHEN_NAMES[value] ?? value,
      order: Object.keys(WHEN_NAMES),
    });
  }
  defs.push({
    id: "other",
    label: "Outros",
    valuesOf: (card) => [...(card.artifactTypes.length > 0 ? ["artifact"] : []), ...(card.recurrence ? ["recurring"] : [])],
    labelOf: (value) => OTHER_NAMES[value] ?? value,
    order: Object.keys(OTHER_NAMES),
  });
  return defs;
}
