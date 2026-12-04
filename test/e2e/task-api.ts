import { expect, type Page } from "@playwright/test";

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
}

function apiUrl(path: string): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}

/** Cria um projeto do usuário e devolve o id. */
export async function createProjectThroughApi(page: Page, name: string): Promise<string> {
  const response = await page.request.post(apiUrl("/api/projects"), { data: { name } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Cria a tarefa e devolve o id. Com `status`, ela aparece na lista de tarefas; sem, é só agenda. */
export async function createTaskThroughApi(page: Page, fields: ApiTaskFields): Promise<string> {
  const response = await page.request.post(apiUrl("/api/tasks"), {
    data: fields,
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { taskId: string }).taskId;
}

export async function readTaskThroughApi(page: Page, taskId: string): Promise<ApiTask> {
  const response = await page.request.get(apiUrl(`/api/tasks/${taskId}`));
  expect(response.status()).toBe(200);
  return (await response.json()) as ApiTask;
}

/** Muda a tarefa como outra aba faria: lê a revisão de agora e grava com ela. Devolve a revisão nova. */
export async function editTaskThroughApi(page: Page, taskId: string, patch: Partial<ApiTaskFields>): Promise<number> {
  const current = await readTaskThroughApi(page, taskId);
  const response = await page.request.patch(apiUrl(`/api/tasks/${taskId}`), {
    data: { ...patch, expectedRevision: current.revision },
  });
  expect(response.status()).toBe(204);
  return (await readTaskThroughApi(page, taskId)).revision;
}
