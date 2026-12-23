import { createHash } from "node:crypto";
import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import type { RunOriginPort } from "@repo/agents/store";
import type { DataOrigin } from "@repo/contracts/data-origin";
import type { AgentChangesResult, AgentTouched, AgentWorkspace, ArtifactModel } from "@repo/domain";
import type { RunUpdatesPort, TouchedEntity } from "./run-updates-port";
import {
  ARTIFACT_EDIT_SCHEMA,
  NEW_NOTE_SCHEMA,
  NEW_SERIES_SCHEMA,
  NEW_TASK_SCHEMA,
  SERIES_EDIT_SCHEMA,
  SLEEP_SCHEMA,
  TASK_EDIT_SCHEMA,
  TASK_FIELD_SCHEMA,
  WORKOUTS_SCHEMA,
} from "./tool-schemas";
import {
  BODY_MAX,
  NAME_MAX,
  objectList,
  optionalInstant,
  optionalLimit,
  optionalTags,
  optionalText,
  parseArtifactEdit,
  parseArtifactUpdate,
  parseNewSeries,
  parseNewTask,
  parseNote,
  parseSeriesEdit,
  parseTaskEdit,
  parseTaskUpdate,
  onlyKeys,
  required,
  type Params,
} from "./tool-arguments";

/**
 * A chave de idempotencia de uma escrita do agente, derivada so de `runId` e `toolCallId` (e da posicao, quando uma
 * chamada grava mais de uma coisa). E um sha256 em hexadecimal: deterministica, sem o tamanho do `toolCallId` do provedor
 * e dentro do limite da coluna. Quem repete a chamada (o retry, o worker atrasado) chega na mesma chave.
 */
export function agentWriteKey(runId: string, toolCallId: string, slot = 0): string {
  return createHash("sha256").update(slot === 0 ? `${runId}:${toolCallId}` : `${runId}:${toolCallId}:${slot}`).digest("hex");
}

export interface DomainCapabilityOptions {
  /** O que o agente pode fazer em `app.db`: os casos de uso do dominio, ja montados sobre os repositorios. */
  workspace: AgentWorkspace;
  /** O usuario da execucao: o agente nunca age sobre os dados de outro. */
  userId: string;
  runId: string;
  /** O projeto da execucao: o padrao do que o agente cria. */
  projectId?: string;
  /** A IA que escreve, para marcar os artefatos que ela cria. */
  model?: ArtifactModel;
  /**
   * Onde cada ferramenta registra o que tocou (`entity.touched`). Ausente, a capability grava no `app.db` do mesmo jeito e nao
   * registra nada: o handler de cada fluxo liga o store do `agents.db` aqui.
   */
  updates?: RunUpdatesPort;
  /**
   * A classe da execucao (ADR 0082): o que ela escreve a herda, e reler um registro `tool` a marca. O conteudo devolvido ja
   * entra no modelo dentro da moldura, como o de toda ferramenta (ADR 0080).
   */
  origins: RunOriginPort;
}

function text(value: string, details: unknown = null) {
  return { content: [{ type: "text" as const, text: value }], details };
}

/**
 * A capability de dominio do produto, montada no worker e injetada no runtime de `packages/agents` (que nao conhece o
 * produto): consultar e criar tarefas e artefatos em `app.db`. Cada criacao grava `created_by_run_id` e a chave de
 * idempotencia derivada de `runId` e `toolCallId`, e repetir a chamada devolve o que ja foi criado. O `userId` e o da
 * execucao e nao e argumento de ferramenta nenhuma.
 */
export function createDomainCapability(options: DomainCapabilityOptions): AgentCapability {
  const { workspace, userId, runId } = options;

  /** Registra o que a chamada tocou, na criacao e tambem na repeticao dela: e o que sobrevive a um worker que caiu no meio. */
  const record = async (toolCallId: string, entities: readonly TouchedEntity[]) => {
    if (entities.length > 0) await options.updates?.recordTouched({ runId, toolCallId, entities });
  };
  const keyFor = (toolCallId: string) => (slot: number) => agentWriteKey(runId, toolCallId, slot);
  /** O que vai aparecer no resultado: um registro `tool` entre eles marca a execucao antes de o modelo o ler. */
  const seen = async (records: readonly { origin: DataOrigin }[]) => {
    if (records.some((entry) => entry.origin === "tool")) await options.origins.markOutsideRead();
  };

  const listTasks: AnyAgentTool = {
    name: "list_tasks",
    label: "List tasks",
    description: "Lists the user's tracked tasks, newest first. Filter by words in the name and by project.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Words that must appear in the task name." },
        projectId: { type: "string", description: "Only tasks of this project." },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
    execute: async (_toolCallId, params: Params) => {
      const found = await workspace.findTasks({
        userId,
        text: optionalText(params, "text", NAME_MAX),
        projectId: optionalText(params, "projectId", 128),
        limit: optionalLimit(params),
      });
      await seen(found);
      const lines = found.map((task) => `${task.id} | ${task.name} | ${task.status ?? "reference"} | origin: ${task.origin}`);
      return text(found.length ? lines.join("\n") : "No tasks found.", { count: found.length });
    },
  };

  const listArtifacts: AnyAgentTool = {
    name: "list_artifacts",
    label: "List artifacts",
    description: "Lists the user's saved artifacts (notes and content), newest first. Filter by words in the name and by project.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Words that must appear in the artifact name." },
        projectId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
    execute: async (_toolCallId, params: Params) => {
      const found = await workspace.findArtifacts({
        userId,
        text: optionalText(params, "text", NAME_MAX),
        projectId: optionalText(params, "projectId", 128),
        limit: optionalLimit(params),
      });
      await seen(found);
      const lines = found.map((artifact) => `${artifact.id} | ${artifact.name} | ${artifact.type} | origin: ${artifact.origin}`);
      return text(found.length ? lines.join("\n") : "No artifacts found.", { count: found.length });
    },
  };

  const createTask: AnyAgentTool = {
    name: "create_task",
    label: "Create task",
    description:
      "Creates a to-do task for the user. Calling it again with the same tool call never creates a second task: the task that exists is returned.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "What has to be done." },
        description: { type: "string" },
        projectId: { type: "string", description: "The project of the task. Omit to use the project of this run." },
        startedAt: { type: "string", description: "When it starts, ISO 8601 with offset." },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["name"],
    },
    execute: async (toolCallId, params: Params) => {
      const { task, replayed } = await workspace.createTask({
        userId,
        runId,
        idempotencyKey: agentWriteKey(runId, toolCallId),
        projectId: optionalText(params, "projectId", 128) ?? options.projectId,
        name: required(params, "name", NAME_MAX),
        description: optionalText(params, "description", BODY_MAX),
        startedAt: optionalInstant(params, "startedAt"),
        tags: optionalTags(params),
        origin: await options.origins.current(),
      });
      await seen([task]);
      await record(toolCallId, [{ kind: "task", id: task.id, operation: "create", linkedTo: [] }]);
      return text(`${replayed ? "The task already existed" : "Task created"}: ${task.id} | ${task.name}`, {
        taskId: task.id,
        replayed,
      });
    },
  };

  const createArtifact: AnyAgentTool = {
    name: "create_artifact",
    label: "Create artifact",
    description:
      "Saves a note or piece of content for the user as a Markdown artifact. Calling it again with the same tool call never creates a second artifact: the one that exists is returned.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The title of the artifact." },
        body: { type: "string", description: "The content, in Markdown." },
        projectId: { type: "string", description: "The project of the artifact. Omit to use the project of this run." },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["name", "body"],
    },
    execute: async (toolCallId, params: Params) => {
      const { artifact, replayed } = await workspace.createArtifact({
        userId,
        runId,
        idempotencyKey: agentWriteKey(runId, toolCallId),
        projectId: optionalText(params, "projectId", 128) ?? options.projectId,
        name: required(params, "name", NAME_MAX),
        body: required(params, "body", BODY_MAX),
        tags: optionalTags(params),
        model: options.model,
        origin: await options.origins.current(),
      });
      await seen([artifact]);
      await record(toolCallId, [{ kind: "artifact", id: artifact.id, artifactType: artifact.type, operation: "create", linkedTo: [] }]);
      return text(`${replayed ? "The artifact already existed" : "Artifact created"}: ${artifact.id} | ${artifact.name}`, {
        artifactId: artifact.id,
        replayed,
      });
    },
  };


  const updateTask: AnyAgentTool = {
    name: "update_task",
    label: "Update task",
    description:
      "Changes fields of one of the user's tasks. Every field is the value the task must end up with (not a delta), so calling it again with the same arguments changes nothing. Omit a field to keep it; null clears startedAt, estimatedFinishAt and finishedAt; an empty location clears the location. It cannot delete a task.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The id of the task, from list_tasks." },
        ...TASK_FIELD_SCHEMA,
      },
      required: ["id"],
      additionalProperties: false,
    },
    execute: async (toolCallId, params: Params) => {
      const { id, ...fields } = parseTaskUpdate(params);
      const { task, changed } = await workspace.updateTask({ userId, id, ...fields, origin: await options.origins.current() });
      await seen([task]);
      await record(toolCallId, [{ kind: "task", id: task.id, operation: "update", linkedTo: [] }]);
      return text(`${changed ? "Task updated" : "The task already had these values"}: ${task.id} | ${task.name}`, {
        taskId: task.id,
        changed,
      });
    },
  };

  const updateArtifact: AnyAgentTool = {
    name: "update_artifact",
    label: "Update artifact",
    description:
      "Changes one of the user's artifacts. name, tags and projectId work on every type. content (Markdown) only on free text artifacts: note, news, email or WhatsApp summary and YouTube transcript. sleep (only the fields to change; 0 is a value) only on a sleep artifact. workouts (the complete list that remains; the server names each workout and sums the calories) only on a training artifact. Food nutrients are calculated by the server and cannot be written here; skill and agent artifacts point to files and only take name, tags and projectId. Values are absolute, so repeating the call changes nothing. It cannot delete an artifact.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The id of the artifact, from list_artifacts." },
        name: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        projectId: { type: "string" },
        content: { type: "string", description: "The whole new text, in Markdown." },
        sleep: SLEEP_SCHEMA,
        workouts: WORKOUTS_SCHEMA,
      },
      required: ["id"],
      additionalProperties: false,
    },
    execute: async (toolCallId, params: Params) => {
      const { id, ...fields } = parseArtifactUpdate(params);
      const { artifact, changed } = await workspace.updateArtifact({ userId, id, ...fields, origin: await options.origins.current() });
      await seen([artifact]);
      await record(toolCallId, [
        { kind: "artifact", id: artifact.id, artifactType: artifact.type, operation: "update", linkedTo: [] },
      ]);
      return text(`${changed ? "Artifact updated" : "The artifact already had these values"}: ${artifact.id} | ${artifact.name}`, {
        artifactId: artifact.id,
        changed,
      });
    },
  };

  const applyChanges: AnyAgentTool = {
    name: "apply_changes",
    label: "Apply changes",
    description:
      "Creates and edits several tasks and artifacts in ONE atomic step: either everything is saved or nothing is. Use it whenever the pieces belong together: a meal task (kind meal) is saved with its food already linked (foods = what was eaten, as the user said; foodName = the short title), a note is saved linked to a task (taskIndex = position of a task created in this same call, or taskId = a task that exists). A task with subtaskOf is a subtask of the task at that position. Name the project with project (an existing one or a new one, created in the same step). series creates recurring tasks and seriesEdits changes a series from today on. A note that only holds a YouTube link becomes a transcription request of that video (one video per call). Calling it again with the same tool call never duplicates anything. There is no way to delete.",
    parameters: {
      type: "object",
      properties: {
        tasks: { type: "array", maxItems: 50, items: NEW_TASK_SCHEMA, description: "New tasks, in order." },
        notes: { type: "array", maxItems: 50, items: NEW_NOTE_SCHEMA, description: "New notes (Markdown artifacts)." },
        taskEdits: { type: "array", maxItems: 50, items: TASK_EDIT_SCHEMA },
        artifactEdits: { type: "array", maxItems: 50, items: ARTIFACT_EDIT_SCHEMA },
        series: { type: "array", maxItems: 50, items: NEW_SERIES_SCHEMA, description: "New recurring series." },
        seriesEdits: { type: "array", maxItems: 50, items: SERIES_EDIT_SCHEMA, description: "Changes to existing series." },
      },
      additionalProperties: false,
    },
    execute: async (toolCallId, params: Params) => {
      onlyKeys(params, ["tasks", "notes", "taskEdits", "artifactEdits", "series", "seriesEdits"], "apply_changes");
      const tasks = objectList(params, "tasks").map((item, index) => parseNewTask(item, `tasks[${index}]`));
      const notes = objectList(params, "notes").map((item, index) => parseNote(item, `notes[${index}]`));
      const taskEdits = objectList(params, "taskEdits").map((item, index) => parseTaskEdit(item, `taskEdits[${index}]`));
      const artifactEdits = objectList(params, "artifactEdits").map((item, index) =>
        parseArtifactEdit(item, `artifactEdits[${index}]`),
      );
      const series = objectList(params, "series").map((item, index) => parseNewSeries(item, `series[${index}]`));
      const seriesEdits = objectList(params, "seriesEdits").map((item, index) => parseSeriesEdit(item, `seriesEdits[${index}]`));
      if (tasks.length + notes.length + taskEdits.length + artifactEdits.length + series.length + seriesEdits.length === 0) {
        throw new Error("apply_changes: nothing to change, give at least one task, note, series or edit");
      }
      const result = await workspace.applyChanges({
        userId,
        runId,
        writeKey: keyFor(toolCallId),
        projectId: options.projectId,
        model: options.model,
        tasks,
        notes,
        taskEdits,
        artifactEdits,
        series,
        seriesEdits,
        origin: await options.origins.current(),
      });
      await seen(result.touched);
      await record(toolCallId, result.touched.map(withoutName));
      return text(describeChanges(result), {
        replayed: result.replayed,
        taskIds: result.taskIds,
        noteIds: result.noteIds,
        seriesIds: result.seriesIds,
        seriesEditedIds: result.seriesEditedIds,
        createdProjects: result.createdProjects,
      });
    },
  };

  return {
    name: "domain",
    tools: [listTasks, listArtifacts, createTask, createArtifact, updateTask, updateArtifact, applyChanges],
    instruction: [
      "You work on the user's own timeline: their tasks and saved artifacts.",
      "Use list_tasks and list_artifacts to look before you create, so you do not repeat what already exists.",
      "Use create_task for one thing to do and create_artifact for one note to keep.",
      "Use apply_changes when pieces belong together (a meal with its food, a note on a task, subtasks, a new project with its tasks) or when you change many things at once: it saves them all or none. A repeating thing (every Monday, every month) is a series, not many tasks.",
      "Use update_task and update_artifact to change what exists; look it up first, and never invent an id. Nothing can be deleted.",
    ].join(" "),
  };
}

function withoutName({ name: _name, origin: _origin, ...entity }: AgentTouched): TouchedEntity {
  return entity;
}

function describeChanges(result: AgentChangesResult): string {
  const lines = result.touched.map((entity) => {
    const linked = entity.linkedTo.map((other) => `${other.kind} ${other.id}`).join(", ");
    return `${entity.operation === "create" ? "created" : "updated"} ${entity.kind} ${entity.id} | ${entity.name} | origin: ${entity.origin}${linked ? ` (linked to ${linked})` : ""}`;
  });
  // A serie nao e uma linha: a ocorrencia dela e. Os ids das series e dos projetos novos vao junto, para o passo seguinte.
  for (const id of result.seriesIds) lines.push(`created series ${id} (its first occurrence is listed above)`);
  for (const id of result.seriesEditedIds) lines.push(`updated series ${id}`);
  for (const project of result.createdProjects) lines.push(`created project ${project.id} | ${project.name}`);
  const head = result.replayed ? "These changes were already saved" : "Changes saved";
  return lines.length ? `${head}:\n${lines.join("\n")}` : `${head}: nothing needed to change.`;
}
