import { expect, type Page } from "@playwright/test";
import { fromApp, webUrl } from "./web-url";

/**
 * Prepara e muda tarefas pela API, com a sessão do próprio usuário logado (o mesmo caminho que o app usa, pelo
 * cookie do contexto da página). Serve para montar o cenário sem repetir a tela de criação e para fazer a "outra
 * aba" que muda a tarefa enquanto a tela do teste continua com a versão velha.
 */

export interface ApiTaskFields {
  name: string;
  description?: string;
  priority?: "urgent" | "high" | "medium" | "low";
  status?: "todo" | "toDefine" | "doing" | "inHold" | "done" | "cancel" | "missed";
  tags?: string[];
  projectId?: string;
  /** Cria a tarefa já como subtarefa desta. */
  parentTaskId?: string;
  startedAt?: string;
  estimatedFinishAt?: string;
}

export interface ApiTask {
  id: string;
  revision: number;
  name: string;
  description?: string;
  status?: string;
  tags: string[];
  subtaskIds: string[];
}

/** Cria um projeto do usuário e devolve o id. */
export async function createProjectThroughApi(page: Page, name: string): Promise<string> {
  const response = await page.request.post(webUrl("/api/projects"), { headers: fromApp(), data: { name } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Cria a tarefa e devolve o id. Com `status`, ela aparece na lista de tarefas; sem, é só agenda. */
export async function createTaskThroughApi(page: Page, fields: ApiTaskFields): Promise<string> {
  const response = await page.request.post(webUrl("/api/tasks"), {
    data: fields,
    headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { taskId: string }).taskId;
}

export async function readTaskThroughApi(page: Page, taskId: string): Promise<ApiTask> {
  const response = await page.request.get(webUrl(`/api/tasks/${taskId}`));
  expect(response.status()).toBe(200);
  return (await response.json()) as ApiTask;
}

/** Muda a tarefa como outra aba faria: lê a revisão de agora e grava com ela. Devolve a revisão nova. */
export async function editTaskThroughApi(page: Page, taskId: string, patch: Partial<ApiTaskFields>): Promise<number> {
  const current = await readTaskThroughApi(page, taskId);
  const response = await page.request.patch(webUrl(`/api/tasks/${taskId}`), {
    headers: fromApp(),
    data: { ...patch, expectedRevision: current.revision },
  });
  expect(response.status()).toBe(204);
  return (await readTaskThroughApi(page, taskId)).revision;
}

/** A regra de uma série, como a API recebe: `byWeekday` é o bitmask (bit 0 = domingo); datas são dias civis `YYYY-MM-DD` no `timeZone`. */
export interface ApiRecurrenceRule {
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  byWeekday?: number;
  byMonthDay?: number;
  byMonth?: number;
  timeOfDay: string;
  durationMinutes?: number;
  timeZone: string;
  startsOn: string;
  endsOn?: string;
}

/** Cria uma série (a regra e a tarefa que cada ocorrência copia) e devolve o id. As ocorrências nascem quando a agenda é lida. */
export async function createRecurrenceThroughApi(
  page: Page,
  rule: ApiRecurrenceRule,
  template: Pick<ApiTaskFields, "name" | "description" | "priority" | "status" | "tags" | "projectId">,
): Promise<string> {
  const response = await page.request.post(webUrl("/api/recurrences"), {
    data: { ...rule, template },
    headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { recurrenceId: string }).recurrenceId;
}

export interface ApiArtifact {
  id: string;
  revision: number;
  name: string;
  type: string;
  tags: string[];
  data: { body: string };
}

export async function readArtifactThroughApi(page: Page, artifactId: string): Promise<ApiArtifact> {
  const response = await page.request.get(webUrl(`/api/artifacts/${artifactId}`));
  expect(response.status()).toBe(200);
  return (await response.json()) as ApiArtifact;
}

/** Cria uma nota de texto (artefato) do usuário e devolve o id. */
export async function createNoteThroughApi(page: Page, name: string, body: string): Promise<string> {
  const response = await page.request.post(webUrl("/api/artifacts"), {
    data: { name, type: "text", data: { body } },
    headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { artifactId: string }).artifactId;
}
