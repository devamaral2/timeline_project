import { isChatKind, isScheduledRunKind,type Artifact, type ProjectRef, type Task, type Recurrence } from "../../domain";
import type { TaskCard, TaskRequestLink } from "../../domain/ports";
import type { AgentProfileName, ArtifactType, ModelProvider, ModelSelection, TaskCardDto, TaskDto, TaskRecurrenceDto } from "@repo/contracts";
import { toArtifactDto } from "./artifact.dto";
import { toProjectDto } from "./project.dto";
import { attemptOf, scheduleOf } from "../scheduled-tasks/scheduled-tasks";

function recurrenceOf(task: Task, recurrence: Recurrence | undefined): TaskRecurrenceDto | undefined {
  if (!task.occurrence || !recurrence) return undefined;
  return {
    id: recurrence.id,
    occurrenceOn: task.occurrence.occurrenceOn,
    detached: task.occurrence.detached,
    rule: { ...recurrence.rule },
  };
}

const MODEL_PROVIDERS: readonly string[] = ["anthropic", "openai", "openrouter"];

/** Um provedor que o app conhece, e portanto sabe nomear e desenhar. */
export function isModelProvider(value: unknown): value is ModelProvider {
  return typeof value === "string" && MODEL_PROVIDERS.includes(value);
}
const MODEL_EFFORTS: readonly string[] = ["low", "medium", "high", "max"];

/**
 * Quem responde e o Hermes. Numa conversa (`chat`) vale a rota do primeiro turno (`mode`): o turno em andamento pode ir
 * a outra rota sem a conversa deixar de ser a do assistente da agenda.
 */
function answersAsHermes(task: Task): boolean {
  return isChatKind(task.kind) ? isHermesChat(task) : task.data.route === "hermes";
}

/** A conversa (`chat`) que o Hermes responde: a rota do primeiro turno, `data.mode`. E a unica leitura dele. */
function isHermesChat(task: Task): boolean {
  return task.actor === "agent" && isChatKind(task.kind) && task.data.mode === "hermes";
}

/** A conversa (`chat`) com o Claude Code da maquina da pessoa: a rota do primeiro turno e `local` (ADR 0032). */
function isLocalChat(task: Task): boolean {
  return task.actor === "agent" && isChatKind(task.kind) && task.data.mode === "local";
}

/**
 * A escolha de provedor, modelo e esforco que o pedido levou, gravada em `data.model`. So a tarefa de agente a tem.
 * No Hermes ela nao vale (o Hermes responde com o modelo dele), como no `RequestDto`; um valor que nao e uma escolha
 * inteira e ignorado, para o cartao nunca sair fora do contrato.
 */
function modelChoiceOf(task: Task): ModelSelection | undefined {
  if (task.actor !== "agent" || answersAsHermes(task)) return undefined;
  const stored = task.data.model;
  if (typeof stored !== "object" || stored === null) return undefined;
  const { provider, model, effort } = stored as Record<string, unknown>;
  if (typeof provider !== "string" || !MODEL_PROVIDERS.includes(provider)) return undefined;
  if (typeof model !== "string" || model.length === 0) return undefined;
  if (typeof effort !== "string" || !MODEL_EFFORTS.includes(effort)) return undefined;
  return { provider: provider as ModelSelection["provider"], model, effort: effort as ModelSelection["effort"] };
}

const AGENT_PROFILES: readonly string[] = ["entidades", "refeicoes", "email", "whatsapp", "geral"];

/** O perfil de agente que o ultimo passo da tarefa executou, gravado em `data.stepAgent` quando o passo nasce. */
function profileOf(task: Task): AgentProfileName | undefined {
  if (task.actor !== "agent") return undefined;
  const stored = task.data.stepAgent;
  return typeof stored === "string" && AGENT_PROFILES.includes(stored) ? (stored as AgentProfileName) : undefined;
}

/** O cartao da agenda e da lista de tarefas: o dado como esta gravado, sem rotulos. */
export function toTaskCardDto({ task, project, artifactTypes, recurrence }: TaskCard): TaskCardDto {
  const series = recurrenceOf(task, recurrence);
  const model = modelChoiceOf(task);
  const agent = profileOf(task);
  const scheduled = scheduleOf(task);
  return {
    id: task.id,
    actor: task.actor,
    kind: task.kind,
    ...(task.status ? { status: task.status } : {}),
    priority: task.priority,
    name: task.name,
    description: task.description,
    project: toProjectDto(project),
    ...(task.situation ? { situation: task.situation } : {}),
    ...(task.location ? { location: task.location } : {}),
    startedAt: task.startedAt?.toISOString(),
    estimatedFinishAt: task.estimatedFinishAt?.toISOString(),
    finishedAt: task.finishedAt?.toISOString(),
    longRunning: task.longRunning,
    notifyOffsetsMinutes: [...task.notifyOffsetsMinutes],
    tags: task.tags,
    artifactTypes: artifactTypes as ArtifactType[],
    ...(task.parentId ? { parentTaskId: task.parentId } : {}),
    ...(series ? { recurrence: series } : {}),
    revision: task.revision,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    ...(model ? { model } : {}),
    ...(isHermesChat(task) ? { hermes: true as const } : {}),
    ...(agent ? { agent } : {}),
    ...(isLocalChat(task) ? { local: true as const } : {}),
    ...(scheduled ? { schedule: scheduled.schedule } : {}),
    ...(scheduled?.agent ? { agent: scheduled.agent } : {}),
    ...(isScheduledRunKind(task.kind) ? { attempt: attemptOf(task.data) } : {}),
  };
}

/**
 * `artifacts` sao os artefatos da tarefa em qualquer ordem: a ordem e a das
 * relacoes (`task.artifactLinks`), e um artefato apagado simplesmente nao aparece.
 */
export function toTaskDto(
  task: Task,
  project: ProjectRef,
  artifacts: readonly Artifact[] = [],
  recurrence?: Recurrence,
  requests: readonly TaskRequestLink[] = [],
): TaskDto {
  const byId = new Map(artifacts.map((artifact) => [artifact.id, artifact]));
  const linked = task.artifactLinks.flatMap((link) => {
    const artifact = byId.get(link.artifactId);
    return artifact ? [{ link, artifact }] : [];
  });
  return {
    ...toTaskCardDto({ task, project, artifactTypes: linked.map(({ artifact }) => artifact.type), recurrence }),
    artifacts: linked.map(({ link, artifact }) => ({
      relation: link.relation,
      fromRecurrence: link.fromRecurrence,
      artifact: toArtifactDto(artifact),
    })),
    subtaskIds: [...task.subtaskIds],
    requests: requests.map((link) => ({
      id: link.requestId,
      name: link.name,
      kind: link.kind,
      relation: link.relation,
      at: link.at.toISOString(),
    })),
  };
}
