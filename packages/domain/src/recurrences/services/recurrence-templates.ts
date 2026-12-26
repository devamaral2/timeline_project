import { dayKeyOf, expandOccurrences, occurrenceWindow, shiftDayKey } from "@repo/timeline";
import type { HumanTaskKind, HumanTaskStatus, TaskPriority } from "../../sets";
import { Task } from "../../tasks/entities/task.entity";
import type { RecurrenceRule } from "../contracts/recurrence-rule";
import type { Recurrence } from "../entities/recurrence.entity";
import { RecurrenceValidationError } from "../errors/recurrence.errors";

/** O que cada ocorrencia copia, ja resolvido. E o que a serie guarda em `template`. */
export interface StoredTemplate {
  kind: HumanTaskKind;
  /** Ausente, cada ocorrencia nasce de referencia. */
  status?: HumanTaskStatus;
  name: string;
  description: string;
  /** Onde cada ocorrencia acontece. Ausente, a serie nao tem local. */
  location?: string;
  tags: string[];
  priority: TaskPriority;
  notifyOffsetsMinutes: number[];
  /** Os mesmos artefatos em todas as ocorrencias, na ordem; cada uma ganha a propria relacao com eles. */
  artifactIds: string[];
  /** A tarefa principal de que cada ocorrencia nasce subtarefa. */
  parentTaskId?: string;
  /** O projeto da serie, onde cada ocorrencia nasce. Ausente, a serie fica em `diario`. */
  projectId?: string;
}

/** O que o agente diz de uma serie nova; o servidor resolve o resto (ver `resolveTemplate`). */
export interface SeriesTemplateInput {
  kind?: HumanTaskKind;
  status?: HumanTaskStatus;
  name: string;
  description?: string;
  location?: string;
  tags?: readonly string[];
  priority?: TaskPriority;
  notifyOffsetsMinutes?: readonly number[];
  parentTaskId?: string;
  projectId?: string;
}

/** Ate onde uma serie nova olha para achar um dia de ensaio. */
const SAMPLE_SEARCH_DAYS = 366 * 4;

/**
 * O primeiro dia em que a regra cai, para montar uma ocorrencia de ensaio. Uma regra que nao cai em dia nenhum (dia 31 de
 * uma serie que termina em abril, por exemplo) nao gera nada, e e melhor recusar do que salvar um fantasma.
 */
export function sampleDayOf(rule: RecurrenceRule): string {
  const [first] = expandOccurrences(rule, rule.startsOn, shiftDayKey(rule.startsOn, SAMPLE_SEARCH_DAYS));
  if (!first) throw new RecurrenceValidationError("The recurrence never happens");
  return first;
}

export function storedTemplateOf(recurrence: Pick<Recurrence, "template">): StoredTemplate {
  const template = recurrence.template as Partial<StoredTemplate>;
  return {
    kind: template.kind ?? "common",
    status: template.status,
    name: template.name ?? "",
    description: template.description ?? "",
    ...(template.location?.trim() ? { location: template.location.trim() } : {}),
    tags: template.tags ?? [],
    priority: template.priority ?? "medium",
    notifyOffsetsMinutes: template.notifyOffsetsMinutes ?? [],
    artifactIds: template.artifactIds ?? [],
    ...(template.parentTaskId ? { parentTaskId: template.parentTaskId } : {}),
    ...(template.projectId ? { projectId: template.projectId } : {}),
  };
}

/**
 * Resolve o template uma vez, com a janela da primeira ocorrencia: o template precisa gerar uma tarefa valida, ou a serie
 * nao e salva. O agente nao cria artefatos da serie: o template guarda os que ela ja tinha (`artifactIds`, so na revisao).
 */
export function resolveTemplate(userId: string, template: SeriesTemplateInput, rule: RecurrenceRule): StoredTemplate {
  const window = occurrenceWindow(rule, sampleDayOf(rule));
  const task = Task.create({
    userId,
    kind: template.kind,
    status: template.status,
    name: template.name,
    description: template.description ?? "",
    location: template.location,
    startedAt: window.startedAt,
    estimatedFinishAt: window.estimatedFinishAt,
    tags: template.tags ? [...template.tags] : [],
    priority: template.priority,
    notifyOffsetsMinutes: template.notifyOffsetsMinutes as never,
    projectId: template.projectId,
  });
  return {
    kind: task.kind as HumanTaskKind,
    ...(task.status ? { status: task.status as HumanTaskStatus } : {}),
    name: task.name,
    description: task.description,
    ...(task.location ? { location: task.location } : {}),
    tags: [...task.tags],
    priority: task.priority,
    notifyOffsetsMinutes: [...task.notifyOffsetsMinutes],
    artifactIds: [],
    ...(template.parentTaskId ? { parentTaskId: template.parentTaskId } : {}),
    ...(typeof task.projectId === "string" ? { projectId: task.projectId } : {}),
  };
}

/** `liveArtifactIds`: os artefatos do template que ainda existem; um apagado some das ocorrencias novas. */
export function buildOccurrence(
  recurrence: Recurrence,
  dayKey: string,
  liveArtifactIds?: ReadonlySet<string>,
  /** Quem criou a ocorrencia: so a primeira de uma serie do agente, que ancora o reenvio da chamada. */
  provenance?: { createdByRunId?: string; idempotencyKey: string },
): Task {
  const template = storedTemplateOf(recurrence);
  const window = occurrenceWindow(recurrence.rule, dayKey);
  return Task.create({
    userId: recurrence.userId,
    kind: template.kind,
    status: template.status,
    name: template.name,
    description: template.description,
    location: template.location,
    startedAt: window.startedAt,
    estimatedFinishAt: window.estimatedFinishAt,
    tags: template.tags,
    priority: template.priority,
    notifyOffsetsMinutes: template.notifyOffsetsMinutes as never,
    // O mesmo artefato em todas as ocorrencias, cada uma com a propria relacao.
    artifactLinks: template.artifactIds
      .filter((artifactId) => !liveArtifactIds || liveArtifactIds.has(artifactId))
      .map((artifactId) => ({ artifactId, relation: "uses" as const, fromRecurrence: true })),
    occurrence: { recurrenceId: recurrence.id, occurrenceOn: dayKey, detached: false },
    origin: recurrence.origin,
    ...(provenance ?? {}),
  });
}

/** Hoje, no fuso da regra: o dia a partir do qual "futuro" comeca para ela. */
export function todayOf(rule: RecurrenceRule, now: Date): string {
  return dayKeyOf(now, rule.timeZone);
}
