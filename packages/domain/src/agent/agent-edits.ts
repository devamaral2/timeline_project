import { isFreeTextArtifactType } from "@repo/contracts/artifact-types";
import type { Artifact } from "../artifacts/entities/artifact.entity";
import { ArtifactValidationError } from "../artifacts/errors/artifact.errors";
import type { ArtifactRepository } from "../artifacts/ports/artifact-repository";
import { isRouterArtifactType } from "../artifacts/types/agent-file-data";
import type { FoodData } from "../artifacts/types/food-data";
import type { SleepData } from "../artifacts/types/sleep-data";
import { sleepNightsOf } from "../artifacts/types/sleep-nights";
import type { HumanTaskKind, HumanTaskStatus, TaskPriority } from "../sets";
import type { Task } from "../tasks/entities/task.entity";

/** Onde o lugar dito vira o endereco de um lugar que existe; ausente ou sem resposta, o local fica como foi dito. */
export interface PlaceResolver {
  resolve(said: string): Promise<string | undefined>;
}

/**
 * O que o agente pode mudar numa tarefa. Ausente nao muda; `null` tira o campo (o horario, o fim, a conclusao); o local
 * vazio tira o local. Os valores sao absolutos, nunca relativos ao que havia: por isso repetir a edicao nao muda mais nada.
 */
export interface AgentTaskFields {
  name?: string;
  kind?: HumanTaskKind;
  status?: HumanTaskStatus;
  priority?: TaskPriority;
  description?: string;
  /** Texto livre; vazio tira o local. */
  location?: string;
  startedAt?: Date | null;
  estimatedFinishAt?: Date | null;
  finishedAt?: Date | null;
  tags?: string[];
  longRunning?: boolean;
  /** O projeto para onde a tarefa vai; precisa ser do usuario. */
  projectId?: string;
}

/** O que o agente pode mudar num artefato. Cada campo de conteudo so vale para o tipo a que pertence. */
export interface AgentArtifactFields {
  name?: string;
  tags?: string[];
  projectId?: string;
  /** O texto (markdown) de um artefato de texto livre: nota, noticias, resumos e transcricao. */
  content?: string;
  /** Sono: so o que foi dito entra por cima da noite; `0` e valor. */
  sleep?: Partial<SleepData>;
  /**
   * Alimento: o conteudo calculado pelo servidor (itens, totais e receita), que so quem estimou os nutrientes escreve.
   * O agente nunca escreve numeros: nenhuma ferramenta o expoe.
   */
  generatedFood?: FoodData;
}

const sameTime = (left: Date | undefined, right: Date | undefined) => left?.getTime() === right?.getTime();
const sameList = (left: readonly unknown[], right: readonly unknown[]) => JSON.stringify(left) === JSON.stringify(right);

/** As duas tarefas dizem a mesma coisa? A revisao, a data de edicao e o `data` interno nao contam. */
export function sameTask(left: Task, right: Task): boolean {
  return (
    left.kind === right.kind &&
    left.status === right.status &&
    left.priority === right.priority &&
    left.name === right.name &&
    left.description === right.description &&
    left.location === right.location &&
    sameTime(left.startedAt, right.startedAt) &&
    sameTime(left.estimatedFinishAt, right.estimatedFinishAt) &&
    sameTime(left.finishedAt, right.finishedAt) &&
    sameList(left.tags, right.tags) &&
    left.longRunning === right.longRunning &&
    (left.projectId ?? null) === (right.projectId ?? null) &&
    sameList(left.artifactLinks, right.artifactLinks)
  );
}

/** Os dois artefatos dizem a mesma coisa? */
export function sameArtifact(left: Artifact, right: Artifact): boolean {
  return (
    left.type === right.type &&
    left.name === right.name &&
    sameList(left.tags, right.tags) &&
    (left.projectId ?? null) === (right.projectId ?? null) &&
    JSON.stringify(left.data) === JSON.stringify(right.data)
  );
}

/**
 * A tarefa com as mudancas pedidas, ou `undefined` quando elas nao mudam nada (a repeticao de uma edicao ja feita).
 * O lugar dito passa pelo mapa quando ha quem o procure.
 */
export async function reviseTaskWith(
  task: Task,
  fields: AgentTaskFields,
  places: PlaceResolver | undefined,
  now?: Date,
): Promise<Task | undefined> {
  const said = fields.location?.trim();
  const location = said ? ((await places?.resolve(said)) ?? said) : fields.location === undefined ? undefined : "";
  const revised = task.revise(
    {
      name: fields.name,
      kind: fields.kind,
      status: fields.status,
      priority: fields.priority,
      description: fields.description,
      location: location === undefined ? undefined : location || null,
      startedAt: fields.startedAt,
      estimatedFinishAt: fields.estimatedFinishAt,
      finishedAt: fields.finishedAt,
      tags: fields.tags,
      longRunning: fields.longRunning,
      projectId: fields.projectId,
    },
    now,
  );
  return sameTask(task, revised) ? undefined : revised;
}

/** Os campos do sono que a pessoa pode dizer; o resto do `data` da noite fica. */
function spokenSleep(night: Partial<SleepData>): Partial<SleepData> {
  const spoken: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(night)) {
    if (value !== null && value !== undefined) spoken[key] = value;
  }
  return spoken as Partial<SleepData>;
}

/**
 * O artefato com as mudancas pedidas, ou `undefined` quando elas nao mudam nada. Os erros de regra (global, alimento ainda
 * sendo calculado, tipo errado para o campo) voltam como `ArtifactValidationError`, com a razao.
 */
export async function reviseArtifactWith(
  artifact: Artifact,
  fields: AgentArtifactFields,
  deps: { artifacts: Pick<ArtifactRepository, "listByUserId"> },
): Promise<Artifact | undefined> {
  if (isRouterArtifactType(artifact.type)) {
    throw new ArtifactValidationError("A router artifact is kept by the server and cannot be edited");
  }
  if (fields.content !== undefined && !isFreeTextArtifactType(artifact.type)) {
    throw new ArtifactValidationError(
      `The artifact is of type ${artifact.type}: only free text artifacts (note, news, summaries, transcript) have content`,
    );
  }
  if (fields.sleep !== undefined && artifact.type !== "sleep") {
    throw new ArtifactValidationError(`The artifact is of type ${artifact.type}: only a sleep artifact has sleep fields`);
  }
  if (fields.generatedFood !== undefined && artifact.type !== "food") {
    throw new ArtifactValidationError(`The artifact is of type ${artifact.type}: only a food artifact has food data`);
  }

  let data: unknown;
  if (fields.content !== undefined) data = { body: fields.content };
  if (fields.sleep !== undefined) {
    const spoken = spokenSleep(fields.sleep);
    if (Object.keys(spoken).length > 0) {
      await requireFreeNightDate(artifact, spoken.date, deps.artifacts);
      data = { ...(artifact.data as SleepData), ...spoken };
    }
  }
  if (fields.generatedFood !== undefined) {
    // O conteudo calculado e do servidor: entra por `withGeneratedData`, e nao pela edicao de quem usa o app.
    const generated = artifact.withGeneratedData(fields.generatedFood);
    const renamed = fields.name !== undefined || fields.tags !== undefined || fields.projectId !== undefined;
    const revised = renamed
      ? generated.revise({ name: fields.name, tags: fields.tags, projectId: fields.projectId })
      : generated;
    return sameArtifact(artifact, revised) ? undefined : revised;
  }

  if (fields.name === undefined && fields.tags === undefined && fields.projectId === undefined && data === undefined) {
    return undefined;
  }
  const revised = artifact.revise({ name: fields.name, tags: fields.tags, projectId: fields.projectId, data });
  return sameArtifact(artifact, revised) ? undefined : revised;
}

/**
 * A `date` e a chave da noite (dono, `date`): mudar a data de uma noite para a de OUTRA noite do mesmo dono faria duas
 * noites disputarem a chave. Recusa como erro de validacao.
 */
async function requireFreeNightDate(
  night: Artifact,
  date: string | undefined,
  artifacts: Pick<ArtifactRepository, "listByUserId">,
): Promise<void> {
  if (!night.userId || date === undefined || (night.data as SleepData).date === date) return;
  const taken = sleepNightsOf(await artifacts.listByUserId(night.userId, { types: ["sleep"] }), night.userId).some(
    (other) => other.artifact.id !== night.id && other.date === date,
  );
  if (taken) throw new ArtifactValidationError(`Another sleep night of this owner already has the date ${date}`);
}
