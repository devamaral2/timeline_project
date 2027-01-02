import {
  EXTERNAL_WRITE_STATUSES, type ExternalWriteCardDto, MACHINE_OSES, MACHINE_REQUEST_ACTIONS, type MachineModelSpec, MODEL_EFFORTS, PERSON_AGENT_ICONS,
  PERSON_AGENT_KINDS, PERSON_AGENT_ORIGINS,
} from "@repo/contracts";
import { ROLES } from "@repo/contracts/agent-runs";
import { DATA_ORIGINS } from "@repo/contracts/data-origin";
import { CUSTOM_PROVIDER_APIS } from "@repo/contracts/providers";
import { c, defineTable, type RowOf } from "@repo/sqlite";
import {
  ARTIFACT_ARTIFACT_RELATIONS,
  ARTIFACT_TYPES,
  PRIORITIES,
  RECURRENCE_FREQS,
  TASK_ARTIFACT_RELATIONS,
  TASK_KINDS,
  TASK_STATUSES,
  TASK_TASK_RELATIONS,
} from "../../sets";
import type { ExternalWriteTarget } from "../../external-writes/ports/write-request-store";

/**
 * As tabelas da API como o codigo as le e grava. O DDL mora nas migrations (`packages/domain/migrations`); aqui fica so a
 * forma de cada linha: a chave do dominio (o nome da coluna e o `snake_case` dela) e o codec do tipo.
 */

export const projects = defineTable("projects", {
  id: c.text,
  userId: c.text,
  name: c.text,
  personal: c.boolean,
  /** A marca em uso: o glifo, se a pessoa o escolheu, e o matiz (`null` na neutra). */
  glyph: c.text,
  glyphChosen: c.boolean,
  hue: c.integer.nullable(),
  /** So a cor escolhida; `null` e a automatica. */
  color: c.text.nullable(),
  description: c.text,
  /** O repositorio do GitHub, `dono/nome` (ADR 0103). */
  repository: c.text.nullable(),
  createdByRunId: c.text.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

// O catalogo da marca do projeto (ADR 0034): semeado e mudado so por migration, o mesmo para todos.
export const projectGlyphCategories = defineTable("project_glyph_categories", {
  id: c.text,
  label: c.text,
  position: c.integer,
});

export const projectGlyphs = defineTable("project_glyphs", {
  id: c.text,
  categoryId: c.text,
  label: c.text,
  paths: c.json<string[]>(),
  position: c.integer,
  /** O lugar no sorteio automatico, a partir de 0; `null` no glifo que so entra por escolha. */
  autoPosition: c.integer.nullable(),
});

export const projectColors = defineTable("project_colors", {
  id: c.text,
  label: c.text,
  hue: c.integer.nullable(),
  position: c.integer,
});

export const recurrences = defineTable("recurrences", {
  id: c.text,
  revision: c.integer,
  userId: c.text,
  projectId: c.text,
  freq: c.oneOf(RECURRENCE_FREQS),
  intervalCount: c.integer,
  byWeekday: c.integer.nullable().named("byweekday"),
  byMonthDay: c.integer.nullable().named("bymonthday"),
  byMonth: c.integer.nullable().named("bymonth"),
  timeOfDay: c.timeOfDay,
  durationMinutes: c.integer.nullable(),
  timeZone: c.text,
  startsOn: c.day,
  endsOn: c.day.nullable(),
  template: c.json<unknown>(),
  materializedThrough: c.day.nullable(),
  /** De onde veio o conteudo (ADR 0082). */
  origin: c.oneOf(DATA_ORIGINS),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const recurrenceExceptions = defineTable("recurrence_exceptions", {
  recurrenceId: c.text,
  occurrenceOn: c.day,
  createdAt: c.timestamp,
});

export const tasks = defineTable("tasks", {
  id: c.text,
  revision: c.integer,
  userId: c.text,
  projectId: c.text,
  kind: c.oneOf(TASK_KINDS),
  status: c.oneOf(TASK_STATUSES).nullable(),
  priority: c.oneOf(PRIORITIES),
  name: c.text,
  description: c.text,
  location: c.text.nullable(),
  startedAt: c.timestamp.nullable(),
  estimatedFinishAt: c.timestamp.nullable(),
  finishedAt: c.timestamp.nullable(),
  notifyOffsetsMinutes: c.json<number[]>(),
  recurrenceId: c.text.nullable(),
  occurrenceOn: c.day.nullable(),
  recurrenceDetached: c.boolean,
  longRunning: c.boolean,
  data: c.json<unknown>(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
  deletedAt: c.timestamp.nullable(),
  /** A execucao de agente que criou a tarefa: id logico de outro banco (`agents.db`), sem chave estrangeira. */
  createdByRunId: c.text.nullable(),
  /** A chave de idempotencia da criacao, unica por usuario onde existe. */
  idempotencyKey: c.text.nullable(),
  /** De onde veio o conteudo (ADR 0082). */
  origin: c.oneOf(DATA_ORIGINS),
});

export const artifacts = defineTable("artifacts", {
  id: c.text,
  revision: c.integer,
  userId: c.text.nullable(),
  type: c.oneOf(ARTIFACT_TYPES),
  schemaVersion: c.integer,
  name: c.text,
  data: c.json<unknown>(),
  derived: c.boolean,
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
  deletedAt: c.timestamp.nullable(),
  model: c.json<{ provider: string; model: string }>().nullable(),
  /** Nulo so no artefato global (ADR 0028). */
  projectId: c.text.nullable(),
  /** A execucao de agente que criou o artefato: id logico de outro banco (`agents.db`), sem chave estrangeira. */
  createdByRunId: c.text.nullable(),
  /** A chave de idempotencia da criacao, unica por usuario onde existe; o artefato global nao tem. */
  idempotencyKey: c.text.nullable(),
  /** Quando a pessoa salvou o artefato para ver depois (ADR 0048); nulo, ele nao esta em Salvos. */
  bookmarkedAt: c.timestamp.nullable(),
  /** De onde veio o conteudo (ADR 0082). */
  origin: c.oneOf(DATA_ORIGINS),
});

/** Os tipos de artefato da pessoa (ADR 0074). O registro e um artefato `custom`, que aponta para ca em `data.typeId`. */
export const artifactTypes = defineTable("artifact_types", {
  id: c.text,
  revision: c.integer,
  userId: c.text,
  name: c.text,
  icon: c.text,
  hue: c.real,
  fields: c.json<unknown>(),
  layout: c.json<unknown>(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
  createdByRunId: c.text.nullable(),
  idempotencyKey: c.text.nullable(),
  /** De onde veio o tipo (ADR 0082). */
  origin: c.oneOf(DATA_ORIGINS),
});

export const tags = defineTable("tags", {
  id: c.text,
  userId: c.text,
  name: c.text,
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const taskTags = defineTable("task_tags", {
  taskId: c.text,
  tagId: c.text,
});

export const artifactTags = defineTable("artifact_tags", {
  artifactId: c.text,
  tagId: c.text,
});

export const taskTaskRelation = defineTable("task_task_relation", {
  fromTaskId: c.text,
  toTaskId: c.text,
  relation: c.oneOf(TASK_TASK_RELATIONS),
  createdAt: c.timestamp,
});

export const taskArtifactRelation = defineTable("task_artifact_relation", {
  taskId: c.text,
  artifactId: c.text,
  relation: c.oneOf(TASK_ARTIFACT_RELATIONS),
  position: c.integer.nullable(),
  fromRecurrence: c.boolean,
  createdAt: c.timestamp,
});

export const artifactArtifactRelation = defineTable("artifact_artifact_relation", {
  fromArtifactId: c.text,
  toArtifactId: c.text,
  relation: c.oneOf(ARTIFACT_ARTIFACT_RELATIONS),
  createdAt: c.timestamp,
});

export const idempotencyKeys = defineTable("idempotency_keys", {
  userId: c.text,
  scope: c.text,
  key: c.text,
  requestHash: c.text,
  response: c.json<unknown>().nullable(),
  createdAt: c.timestamp,
});

/** Os agentes da pessoa (spec #509); o removido fica com `removedAt` quando e um dos prontos. */
export const personAgents = defineTable("person_agents", {
  id: c.text,
  userId: c.text,
  kind: c.oneOf(PERSON_AGENT_KINDS),
  origin: c.oneOf(PERSON_AGENT_ORIGINS).nullable(),
  name: c.text,
  nameKey: c.text,
  icon: c.oneOf(PERSON_AGENT_ICONS),
  whenToUse: c.text,
  howToWork: c.text,
  access: c.oneOf(ROLES).nullable(),
  modelProvider: c.text.nullable(),
  modelId: c.text.nullable(),
  modelEffort: c.oneOf(MODEL_EFFORTS).nullable(),
  modelFast: c.boolean,
  modelUltracode: c.boolean,
  modelNoDataCollection: c.boolean,
  features: c.json<string[]>().nullable(),
  programs: c.json<string[]>().nullable(),
  skills: c.json<string[]>(),
  position: c.integer,
  removedAt: c.timestamp.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

/** As skills que a pessoa instalou do GitHub (ADR 0097) ou escreveu (ADR 0110), com os textos em `files`. */
export const personSkills = defineTable("person_skills", {
  id: c.text,
  userId: c.text,
  name: c.text,
  description: c.text,
  source: c.text,
  path: c.text,
  commitSha: c.text,
  treeSha: c.text,
  onlyWhenAsked: c.boolean,
  needsComputer: c.boolean,
  files: c.json<Record<string, string>>(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

/** As APIs personalizadas da pessoa (ADR 0098). A chave de cada uma e a de `vault_keys` com o `name` igual ao `id`. */
export const customProviders = defineTable("custom_providers", {
  id: c.text,
  userId: c.text,
  name: c.text,
  baseUrl: c.text,
  api: c.oneOf(CUSTOM_PROVIDER_APIS),
  authHeader: c.boolean,
  models: c.json<unknown[]>(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

/** As maquinas da pessoa (spec #501): o relato do app e o ultimo sinal; ligada ou desligada se calcula ao ler. */
export const machines = defineTable("machines", {
  userId: c.text,
  id: c.text,
  name: c.text,
  os: c.oneOf(MACHINE_OSES),
  appVersion: c.text,
  programs: c.json<unknown[]>(),
  /** Os modelos do ultimo relato (ticket #532). */
  models: c.json<unknown[]>(),
  /** O ultimo numero de pedido de longe dado a esta maquina. */
  requestSeq: c.integer,
  /** Os ids dos projetos com uma pasta neste computador (ADR 0103). */
  linkedProjects: c.json<string[]>(),
  lastSeenAt: c.timestamp,
  createdAt: c.timestamp,
});

/** O pedido de longe de baixar ou parar um modelo (ticket #532): um por modelo, o ultimo vale. */
export const machineModelRequests = defineTable("machine_model_requests", {
  userId: c.text,
  machineId: c.text,
  modelId: c.text,
  id: c.integer,
  action: c.oneOf(MACHINE_REQUEST_ACTIONS),
  model: c.json<MachineModelSpec>().nullable(),
  requestedAt: c.timestamp,
});

/** O modelo padrao da pessoa: no maximo uma linha por pessoa. */
export const modelPreferences = defineTable("model_preferences", {
  userId: c.text,
  defaultProvider: c.text,
  defaultModel: c.text,
  defaultEffort: c.oneOf(MODEL_EFFORTS),
  defaultFast: c.boolean,
  defaultUltracode: c.boolean,
  defaultNoDataCollection: c.boolean,
  updatedAt: c.timestamp,
});

/** As permissoes de escrita num servico externo com a chave da pessoa (spec #569, ADR 0095). */
export const externalWritePermissions = defineTable("external_write_permissions", {
  userId: c.text,
  service: c.text,
  operation: c.text,
  target: c.text,
  createdBy: c.text,
  createdAt: c.timestamp,
  publicDestination: c.boolean.nullable(),
});

/** Os pedidos de aprovacao dessas escritas. */
export const externalWriteRequests = defineTable("external_write_requests", {
  id: c.text,
  userId: c.text,
  runId: c.text,
  threadId: c.text,
  toolCallId: c.text,
  service: c.text,
  tool: c.text,
  operation: c.text,
  destination: c.json<ExternalWriteTarget>().nullable(),
  allowable: c.boolean,
  args: c.text,
  digest: c.text,
  card: c.json<ExternalWriteCardDto>(),
  origin: c.oneOf(["model", "tool"]),
  status: c.oneOf(EXTERNAL_WRITE_STATUSES),
  detail: c.text.nullable(),
  claim: c.text.nullable(),
  leaseUntil: c.timestamp.nullable(),
  createdAt: c.timestamp,
  expiresAt: c.timestamp,
  decidedAt: c.timestamp.nullable(),
  finishedAt: c.timestamp.nullable(),
  continuedAt: c.timestamp.nullable(),
  pinned: c.text.nullable(),
});

export type ProjectRow = RowOf<typeof projects.columns>;
export type RecurrenceRow = RowOf<typeof recurrences.columns>;
export type TaskRow = RowOf<typeof tasks.columns>;
export type ArtifactRow = RowOf<typeof artifacts.columns>;
export type ArtifactTypeRow = RowOf<typeof artifactTypes.columns>;

/** O nome do projeto pessoal de cada usuario (o CHECK `projects_personal_name` tem o mesmo). */
export const PERSONAL_PROJECT_NAME = "diario";
/** O projeto padrao das acoes de IA (ADR 0045): criado na primeira necessidade, como um projeto comum da pessoa. */
export const GENERAL_PROJECT_NAME = "Geral";
