import type { ArtifactTaskLinkDto, ArtifactType } from "@repo/contracts";
import { dateLineOf, minutesBetween } from "@/lib/tasks/task-detail-format";

/**
 * O que a lista de Notas decide a partir dos artefatos: o rótulo de cada tipo,
 * a ordem dos tipos, o tipo visual (ícone e cor) e as opções de filtro. Fica
 * fora do componente para que o Android copie a regra, linha a linha.
 */

export const ARTIFACT_TYPE_ORDER: readonly ArtifactType[] = [
  "text",
  "news",
  "email_summary",
  "whatsapp_summary",
  "youtube_transcript",
  "food",
  "sleep",
  "training",
  "workout",
  "skill",
  "agent",
  "router",
];

const TYPE_LABELS: Record<ArtifactType, string> = {
  text: "Nota",
  news: "Notícias",
  email_summary: "Resumo de e-mail",
  whatsapp_summary: "Resumo de WhatsApp",
  youtube_transcript: "Transcrição",
  food: "Refeição",
  sleep: "Sono",
  training: "Treino",
  workout: "Exercício",
  skill: "Skill",
  agent: "Agente",
  router: "Roteador",
};

export function artifactTypeLabel(type: ArtifactType): string {
  return TYPE_LABELS[type];
}

/**
 * O tipo que escolhe o ícone da folha: a refeição usa o da tarefa de refeição (`meal`), o treino e o sono os das
 * tarefas de mesmo nome. O exercício tem desenho próprio, diferente do treino.
 */
export function artifactVisualType(type: ArtifactType): string {
  if (type === "food") return "meal";
  return type;
}

/** Os arquivos do Hermes (skill, agente e roteador) são as notas "de agentes"; as demais são as da pessoa. */
const AGENT_TYPES: ReadonlySet<ArtifactType> = new Set<ArtifactType>(["skill", "agent", "router"]);

/** De quem é a nota, para as listas Todos, Você e Agentes do menu da barra inferior. */
export function artifactActor(type: ArtifactType): "human" | "agent" {
  return AGENT_TYPES.has(type) ? "agent" : "human";
}

/**
 * Uma nota de sono vive na noite da tarefa a que pertence: o título é o dia (ou os dois dias) dele e, com fim
 * planejado, quanto durou na agenda. Sem tarefa com início, a nota é só a nota.
 */
export function sleepAgendaOfArtifact(tasks: readonly ArtifactTaskLinkDto[]): { title: string; agendaMinutes: number | null } | null {
  const task = tasks.find((link) => link.startedAt);
  if (!task?.startedAt) return null;
  return {
    title: dateLineOf(task.startedAt, task.estimatedFinishAt),
    agendaMinutes: task.estimatedFinishAt ? minutesBetween(task.startedAt, task.estimatedFinishAt) : null,
  };
}

/** "3 artefatos": a legenda no topo da lista. */
export function artifactCountLabel(count: number): string {
  if (count === 0) return "Nenhum artefato";
  return count === 1 ? "1 artefato" : `${count} artefatos`;
}
