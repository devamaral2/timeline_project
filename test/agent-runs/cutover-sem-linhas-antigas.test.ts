import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { RequestDto } from "@repo/contracts";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { type ApiWorkerSeam, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * O corte da criacao dos pedidos (S22b da #352), de ponta a ponta na costura API + worker: nenhuma rota de criacao abre o
 * pedido do armazenamento antigo. `POST /api/requests`, `/model`, `/edit`, `/voice`, `/hermes` e `/api/ai/config/edit-request`
 * (e o alimento que nasce pela rota de artefatos) nao deixam no `app.db` nenhuma tarefa de agente (`actor = 'agent'`: pedido,
 * passo, `build_request`, conversa) nem job da fila antiga, nem antes de o worker rodar nem depois de ele terminar; tudo o que
 * nasce esta no `agents.db`. O dono e a pasta das skills sao os da API de teste (`AGENT_CONFIG_OWNER_USER_ID`, `AGENT_FILES_DIR`).
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
let stopMock: () => void;
const OWNER = "seam-owner";
const DONE = ["completed", "failed", "cancelled", "interrupted"];
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } as const;

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam({ leaseMs: 6000, apiEnv: { ANTHROPIC_API_KEY: "sk-test-key" } });
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  await seam?.close();
  stopMock?.();
});

const post = <T = unknown>(user: string, path: string, body: unknown) => seam.call<T>(user, "POST", path, body);
const rows = <T>(sql: string) => seam.appDb.query<T>(sql).then((result) => result.rows);

/** O `app.db` nao guarda nada da maquina antiga: nem tarefa de agente (pedido, passo, construcao) nem job. */
async function appDbHoldsNoLegacyRequest(): Promise<void> {
  expect(await rows("SELECT id, kind FROM tasks WHERE actor = 'agent'")).toEqual([]);
  expect(await rows("SELECT id, kind FROM tasks WHERE kind IN ('build_request', 'chat', 'step', 'request')")).toEqual([]);
  expect(await rows("SELECT id, kind FROM jobs")).toEqual([]);
}

test("cada rota de criacao abre so a execucao do agents.db, antes e depois de o worker rodar", async () => {
  const user = "cutover-user-1";
  const skill = "hermes/skills/cutover/SKILL.md";
  // A skill do dono, para a rota de edicao de arquivo achar o que editar (a API a le pelo watcher da pasta).
  mkdirSync(join(seam.dir, "hermes/skills/cutover"), { recursive: true });
  writeFileSync(join(seam.dir, skill), "---\nname: cutover\ndescription: Skill cutover\n---\n# cutover\n");
  let fileEdit = await post<RequestDto>(OWNER, "/api/ai/config/edit-request", { path: skill, request: "mais curto", clientMessageId: "c-4" });
  await until(async () => (fileEdit = await post<RequestDto>(OWNER, "/api/ai/config/edit-request", { path: skill, request: "mais curto", clientMessageId: "c-4" })).status !== 404, 20_000, "a API ler a skill");

  const chat = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: "agente-rapido cutover", clientMessageId: "c-1" });
  const model = await post<RequestDto>(user, "/api/requests/model", { userId: user, text: "oi", clientMessageId: "c-2", model: haiku });
  const voice = await post<{ requestId: string }>(user, "/api/requests/voice", { transcript: "voz-http-tarefa 1: comecei a estudar", clientMessageId: "c-3" });
  const edit = await post<{ requestId: string }>(user, "/api/requests/edit", { userId: user, text: "urgente", entityType: "task", entityId: "01ARZ3NDEKTSV4RRFFQ69G5FAX" });
  const food = await post<{ artifactId: string }>(user, "/api/artifacts", { type: "food", data: { inputText: "alimento-http-arroz cutover" } });
  const hermes = await post(user, "/api/requests/hermes", { userId: user, text: "oi", clientMessageId: "c-5" });

  expect([chat.status, model.status, voice.status, edit.status, food.status, fileEdit.status]).toEqual([202, 202, 202, 202, 201, 202]);
  expect(hermes.status).toBe(404);
  await appDbHoldsNoLegacyRequest();
  // Tudo o que nasceu esta no agents.db: um turno de chat, um de modelo, a fala, a edicao, o alimento e a edicao da skill.
  expect((await agents.runs.list(user, { limit: 100 })).map((run) => run.kind).sort()).toEqual(
    ["chat-turn", "chat-turn", "entity-edit", "food-generation", "voice"],
  );
  expect((await agents.runs.list(OWNER, { limit: 100 })).map((run) => run.kind)).toEqual(["agent-file-edit"]);

  await seam.startWorker({ http: true });
  const finished = async (id: string, owner = user) => {
    await until(async () => DONE.includes((await seam.call<RequestDto>(owner, "GET", `/api/requests/${id}`)).json.status), 30_000, `o pedido ${id}`);
  };
  await finished(chat.json.requestId);
  await finished(voice.json.requestId);
  await finished(edit.json.requestId);
  await finished(fileEdit.json.id, OWNER);
  await until(async () => (await agents.runs.list(user, { kind: "food-generation" })).every((run) => run.status !== "queued" && run.status !== "running"), 30_000, "o alimento");

  await appDbHoldsNoLegacyRequest();
});
