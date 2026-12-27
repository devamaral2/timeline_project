import { sanitizeEntries } from "@repo/sanitizer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase, type AgentRun } from "@repo/agents/store";
import type { ProjectDto, RequestDto, ThreadSituation } from "@repo/contracts";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { requestSchema } from "@repo/contracts/schemas";
import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AgentsStoreRuntimeClient } from "../../../infrastructure/agents/agents-store.runtime-client";
import { AgentsStoreRequestSource } from "./agents-store-request-source";
import { entityKey, type EntityDescription, type RequestAppData } from "./ports";
import { DETAIL_TURN_LIMIT, LIST_UPDATE_LIMIT, RequestReadModel } from "./request-read-model";

/**
 * O modelo de leitura sobre um `agents.db` de verdade (as conversas, as execucoes e o log escritos como o worker os
 * escreve) e um `app.db` falso (so o que o modelo le dele). Cada cenario compara o `RequestDto` inteiro com o JSON que
 * os clientes recebem, e todo `RequestDto` passa pelo `requestSchema` estrito do contrato, o mesmo que valida os fixtures
 * do Android (`scripts/mobile/fixtures/{chat,agent-request}.ts`).
 */
const USER = "user-1";
const START = Date.UTC(2026, 8, 14, 14, 48, 0);

const PERSONAL: ProjectDto = { id: "project-personal", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };
const WORK: ProjectDto = { id: "project-work", name: "timeline_project", personal: false, glyph: "sun", glyphChosen: false, hue: 227 };

let dir: string;
let store: AgentsStore;
let clock: number;
const ids = new Map<string, string>();
let created: Map<string, { tasks: string[]; artifacts: string[] }>;
let described: Map<string, EntityDescription>;
let model: RequestReadModel;

const app: RequestAppData = {
  project: async (_user, projectId) => (projectId === WORK.id ? WORK : PERSONAL),
  createdByRun: async (_user, runId) => created.get(runId) ?? { tasks: [], artifacts: [] },
  describe: async (_user, refs) => new Map(refs.flatMap((ref) => {
    const found = described.get(entityKey(ref));
    return found ? [[entityKey(ref), found] as const] : [];
  })),
  machine: async (_user, id) => (id === "machine-1" ? { id, name: "mesa-linux", online: true } : undefined),
};

const tick = (ms = 1000) => {
  clock += ms;
};

/** Troca os ids gerados (ULID) por nomes estaveis, tambem dentro de textos como `<id>-request`. */
function stable(value: unknown): unknown {
  let json = JSON.stringify(value);
  for (const [id, name] of ids) json = json.split(id).join(name);
  return JSON.parse(json);
}

const name = (id: string, label: string): string => {
  ids.set(id, label);
  return id;
};

/** Um `RequestDto` valido para o contrato dos clientes; o `parse` estrito recusa campo que nao e dele. */
function contract(dto: RequestDto): RequestDto {
  expect(requestSchema.parse(dto)).toEqual(dto);
  return dto;
}

const text = (value: string) => ({ type: "message", payload: { message: { role: "assistant", content: [{ type: "text", text: value }] } } });
const toolCallMessage = (value: string, id: string, tool: string) => ({
  type: "message",
  payload: { message: { role: "assistant", content: [{ type: "text", text: value }, { type: "toolCall", id, name: tool }] } },
});

/** Um worker que pega o job do tipo, escreve o log e (com `outcome`) o fecha. */
async function work(
  runId: string,
  kind: string,
  updates: Array<{ type: string; payload?: unknown }>,
  outcome?: Parameters<AgentsStore["jobs"]["complete"]>[1],
): Promise<void> {
  const [job] = await store.jobs.claim([kind], 1);
  if (!job || job.runId !== runId) throw new Error(`o job de ${runId} nao foi o primeiro da fila`);
  const fence = { jobId: job.id, fencingToken: job.fencingToken };
  tick();
  await store.log.append(runId, sanitizeEntries(updates), fence);
  if (outcome) {
    tick();
    await store.jobs.complete(fence, outcome);
  }
}

async function startTurn(conversationId: string, turnId: string, payload: unknown, label: string): Promise<AgentRun> {
  tick();
  const { run } = await store.enqueueTurn(conversationId, { userId: USER, turnId, payload });
  name(run.id, label);
  return run;
}

const outline = (dto: RequestDto) => ({
  ...dto,
  ...(dto.trace ? { trace: outlineOf(dto.trace) } : {}),
  // O `runId` de cada turno tem teste proprio: aqui sairia como um ULID solto no meio dos nomes estaveis.
  ...(dto.turns
    ? { turns: dto.turns.map(({ runId: _runId, ...turn }) => ({ ...turn, ...(turn.trace ? { trace: outlineOf(turn.trace) } : {}) })) }
    : {}),
});
const outlineOf = (trace: NonNullable<RequestDto["trace"]>) => ({
  route: trace.route,
  status: trace.status,
  entries: trace.entries.map((entry) => `${entry.kind}:${entry.label}:${entry.status}`),
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "request-compat-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  clock = START;
  store = new AgentsStore(openUpToDateAgentsDatabase(path), { now: () => new Date(clock) });
  ids.clear();
  created = new Map();
  described = new Map();
  model = new RequestReadModel(new AgentsStoreRequestSource(store), app);
});
afterEach(() => {
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("a tarefa agendada que o turno criou (o cartão do chat)", () => {
  test("o turno diz qual foi e se ainda aguarda ativação, como está na hora da leitura; o turno sem tarefa não traz o campo", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Agenda", projectId: WORK.id });
    name(conversation.id, "CONV");
    const run = await startTurn(conversation.id, "msg-1", { text: "todo dia às 7h", route: "model" }, "RUN1");
    const created = await store.schedules.createLimited({
      userId: USER, author: "agent", origin: "model", maxActive: 20, maxPending: 20,
      agent: { name: "Resumo dos e-mails", config: { instruction: "resuma" } }, schedule: {}, nextRunAt: null, meta: { createdByRunId: run.id },
    });
    if (created.outcome !== "created") throw new Error("nao criou");
    await work(run.id, "chat-turn", [text("Criei a tarefa.")], { status: "succeeded", result: {} });

    const read = async () => {
      const lookup = await model.get(USER, conversation.id);
      if (!lookup.found) throw new Error("pedido sumiu");
      return contract(lookup.request);
    };

    const card = { id: created.schedule.agentId, name: "Resumo dos e-mails", awaitingActivation: true };
    expect((await read()).scheduledTasks).toEqual([card]);
    expect((await read()).turns?.[0]?.scheduledTasks).toEqual([card]);

    await store.schedules.activate(created.schedule.agentId, USER, { maxActive: 20, nextRun: () => new Date(clock + 3_600_000) });
    expect((await read()).turns?.[0]?.scheduledTasks).toEqual([{ ...card, awaitingActivation: false }]);

    const other = await startTurn(conversation.id, "msg-2", { text: "obrigada", route: "model" }, "RUN2");
    await work(other.id, "chat-turn", [text("De nada.")], { status: "succeeded", result: {} });
    const after = await read();
    expect(after.turns?.[1]?.scheduledTasks).toBeUndefined();
    expect(after.scheduledTasks).toBeUndefined();
  });
});

describe("execucao cujo conteudo de fora saiu pelo prazo (#540)", () => {
  test("a conversa abre como antes (rastro, resposta e gasto) e a lista de atualizacoes mostra a marca no lugar do resultado", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Ler o e-mail", projectId: WORK.id });
    name(conversation.id, "CONV");
    const run = await startTurn(conversation.id, "msg-1", { text: "Leia o e-mail", route: "steps" }, "RUN1");
    const toolMessage = { role: "toolResult", toolCallId: "c1", toolName: "read_email", content: [{ type: "text", text: "corpo do e-mail" }], details: { raw: "corpo do e-mail" }, isError: false };
    await work(run.id, "chat-turn", [
      { type: "routing.decision", payload: { destination: "agent", confidence: 1, answers: {}, latencyMs: 1, model: null, source: "forced" } },
      toolCallMessage("Vou ler.", "c1", "read_email"),
      { type: "tool.started", payload: { toolCallId: "c1", name: "read_email", args: { id: "m1" } } },
      { type: "tool.finished", payload: { toolCallId: "c1", name: "read_email", isError: false } },
      { type: "message", payload: { message: toolMessage } },
      { type: "usage", payload: { provider: "openrouter", model: "google/gemini-4-neon", inputTokens: 1200, outputTokens: 300, costUsd: 0.0012 } },
      text("O e-mail pede o relatório."),
    ], { status: "succeeded", result: { ok: true } });
    const open = async () => {
      const lookup = await model.get(USER, conversation.id);
      if (!lookup.found) throw new Error("conversa sumiu");
      return contract(lookup.request);
    };
    const before = await open();

    const purged = await store.log.removeOutsideContent({ finishedBefore: new Date(clock + 1), fromOutside: (tool) => tool === "read_email", mark: "[removido]", limit: 5 });

    expect(purged).toEqual({ runs: 1, results: 1 });
    expect(await open()).toEqual(before);
    const { updates } = await new AgentsStoreRuntimeClient(store).readUpdates(USER, run.id, 0, 100);
    const messages = updates.filter((update) => update.type === "message").map((update) => parseAgentRunUpdateData(update.type, update.data)?.data);
    expect(messages).toContainEqual({ role: "tool", text: "[removido]", toolName: "read_email", isError: false });
    expect(JSON.stringify(updates)).not.toContain("corpo do e-mail");
  });
});

describe("conversa pela rota por passos", () => {
  test("o turno que terminou bem: passos, registros, rastro inteiro e a conversa espelhando o turno", async () => {
    const { conversation } = await store.conversations.create({
      userId: USER, title: "Criar a reunião de sexta", projectId: WORK.id, meta: { skipReview: true },
    });
    name(conversation.id, "CONV");
    const run = await startTurn(conversation.id, "msg-1", { text: "Criar a reunião de sexta", route: "steps", context: { screen: "agenda" } }, "RUN1");
    described.set("task:task-new", { name: "Reunião de sexta" });
    described.set("artifact:art-new", { name: "Pauta da reunião", artifactType: "text" });
    created.set(run.id, { tasks: ["task-new"], artifacts: ["art-new"] });
    await work(run.id, "chat-turn", [
      { type: "routing.decision", payload: { destination: "write", confidence: 0.93, answers: { write: { choice: "yes", confidence: 0.93, probability: 0.9 } }, latencyMs: 850, model: "jev-1", source: "jev" } },
      { type: "step.started", payload: { id: "s1", agent: "entity", label: "Criando registros", status: "running" } },
      { type: "entity.touched", payload: { kind: "task", id: "task-new", operation: "create", linkedTo: [] } },
      { type: "entity.touched", payload: { kind: "artifact", id: "art-new", operation: "create", linkedTo: [{ kind: "task", id: "task-new" }] } },
      { type: "step.finished", payload: { id: "s1", agent: "entity", label: "Criando registros", status: "completed" } },
      { type: "usage", payload: { provider: "openrouter", model: "google/gemini-4-neon", inputTokens: 1200, outputTokens: 300, costUsd: 0.0012 } },
      { type: "answered.by", payload: { provider: "openrouter", model: "google/gemini-4-neon", effort: "medium" } },
      text("Criei a tarefa para sexta às 10h."),
    ], { status: "succeeded", result: { ok: true } });

    const lookup = await model.get(USER, conversation.id);

    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    expect(stable(contract(lookup.request))).toMatchInlineSnapshot(`
      {
        "bookmarked": false,
        "cache": {
          "cacheReadTokens": 0,
          "cacheWrite1hTokens": 0,
          "cacheWriteTokens": 0,
          "cachedTokens": 0,
          "costUsd": 0.0012,
          "hitRate": 0,
          "inputTokens": 1200,
          "outputTokens": 300,
          "rounds": 1,
          "uncachedInputTokens": 1200,
        },
        "createdAt": "2026-09-14T14:48:00.000Z",
        "entities": [
          {
            "id": "task-new",
            "kind": "task",
            "linkedTo": [],
            "name": "Reunião de sexta",
            "operation": "create",
          },
          {
            "artifactType": "text",
            "id": "art-new",
            "kind": "artifact",
            "linkedTo": [
              {
                "id": "task-new",
                "kind": "task",
              },
            ],
            "name": "Pauta da reunião",
            "operation": "create",
          },
        ],
        "id": "CONV",
        "kind": "chat",
        "message": "Criei a tarefa para sexta às 10h.",
        "project": {
          "glyph": "sun",
          "glyphChosen": false,
          "hue": 227,
          "id": "project-work",
          "name": "timeline_project",
          "personal": false,
        },
        "route": "steps",
        "situation": "to_review",
        "skipReview": false,
        "status": "completed",
        "steps": [
          {
            "agent": "entity",
            "id": "s1",
            "label": "Criando registros",
            "status": "completed",
          },
        ],
        "text": "Criar a reunião de sexta",
        "title": "Criar a reunião de sexta",
        "trace": {
          "durationMs": 2000,
          "entries": [
            {
              "fields": [
                {
                  "label": "Tela",
                  "value": "agenda",
                },
              ],
              "id": "RUN1-request",
              "kind": "request",
              "label": "Pedido",
              "raw": {
                "context": {
                  "screen": "agenda",
                },
                "prompt": "Criar a reunião de sexta",
              },
              "sections": [
                {
                  "text": "Criar a reunião de sexta",
                  "title": "Mensagem",
                },
              ],
              "startedAt": "2026-09-14T14:48:01.000Z",
              "status": "done",
              "summary": "Criar a reunião de sexta",
            },
            {
              "durationMs": 850,
              "fields": [
                {
                  "label": "Modelo",
                  "value": "jev-1",
                },
                {
                  "label": "Latência",
                  "value": "850 ms",
                },
                {
                  "label": "Destino",
                  "value": "criar ou atualizar registros",
                },
                {
                  "label": "Origem",
                  "value": "a roteadora decidiu",
                },
              ],
              "id": "RUN1-routing",
              "kind": "routing",
              "label": "Roteamento do pedido",
              "raw": {
                "answers": {
                  "write": {
                    "choice": "yes",
                    "confidence": 0.93,
                    "probability": 0.9,
                  },
                },
                "confidence": 0.93,
                "destination": "write",
                "latencyMs": 850,
                "model": "jev-1",
                "source": "jev",
              },
              "sections": [
                {
                  "code": true,
                  "text": "write: yes · confiança 93% · probabilidade 90%",
                  "title": "Respostas do roteador",
                },
              ],
              "source": "jev-1",
              "startedAt": "2026-09-14T14:48:02.000Z",
              "status": "done",
              "summary": "Destino: criar ou atualizar registros",
            },
            {
              "durationMs": 0,
              "fields": [
                {
                  "label": "Tempo do agente",
                  "value": "0 ms",
                },
              ],
              "id": "s1",
              "kind": "agent",
              "label": "Criando registros",
              "raw": {
                "agent": "entity",
                "errorCode": null,
                "id": "s1",
                "result": null,
                "status": "completed",
              },
              "source": "entity",
              "startedAt": "2026-09-14T14:48:02.000Z",
              "status": "done",
            },
            {
              "fields": [
                {
                  "label": "Provedor",
                  "value": "OpenRouter",
                },
                {
                  "label": "Modelo",
                  "value": "google/gemini-4-neon",
                },
                {
                  "label": "Entrada total",
                  "value": "1.200",
                },
                {
                  "label": "Entrada sem cache",
                  "value": "1.200",
                },
                {
                  "label": "Cache lido",
                  "value": "0 (0%)",
                },
                {
                  "label": "Cache gravado",
                  "value": "0",
                },
                {
                  "label": "Saída",
                  "value": "300",
                },
                {
                  "label": "Custo",
                  "value": "US$ 0,0012",
                },
              ],
              "id": "RUN1-round-1",
              "kind": "round",
              "label": "Rodada 1",
              "raw": {
                "cacheReadTokens": 0,
                "cacheWrite1hTokens": 0,
                "cacheWriteTokens": 0,
                "costUsd": 0.0012,
                "inputTokens": 1200,
                "model": "google/gemini-4-neon",
                "outputTokens": 300,
                "provider": "openrouter",
                "round": 1,
                "uncachedInputTokens": 1200,
              },
              "source": "google/gemini-4-neon",
              "startedAt": "2026-09-14T14:48:02.000Z",
              "status": "done",
              "summary": "1.200 novos · 300 saída",
            },
            {
              "fields": [
                {
                  "label": "Registros",
                  "value": "2",
                },
                {
                  "label": "Vínculos",
                  "value": "1",
                },
              ],
              "id": "RUN1-answer",
              "kind": "answer",
              "label": "Resposta",
              "raw": {
                "status": "completed",
              },
              "sections": [
                {
                  "text": "Criei a tarefa para sexta às 10h.",
                  "title": "Mensagem",
                },
              ],
              "startedAt": "2026-09-14T14:48:03.000Z",
              "status": "done",
              "summary": "Criei a tarefa para sexta às 10h.",
            },
          ],
          "fields": [
            {
              "label": "Roteador",
              "value": "jev-1",
            },
            {
              "label": "Modelo",
              "value": "google/gemini-4-neon",
            },
            {
              "label": "Provedor",
              "value": "OpenRouter",
            },
            {
              "label": "Agentes",
              "value": "1",
            },
            {
              "label": "Registros",
              "value": "2",
            },
            {
              "label": "Rodadas",
              "value": "1",
            },
            {
              "label": "Tokens de entrada",
              "value": "1.200",
            },
            {
              "label": "Tokens de saída",
              "value": "300",
            },
            {
              "label": "Tokens no total",
              "value": "1.500",
            },
            {
              "label": "Custo",
              "value": "US$ 0,0012",
            },
          ],
          "route": "steps",
          "startedAt": "2026-09-14T14:48:01.000Z",
          "status": "done",
        },
        "turnId": "msg-1",
        "turns": [
          {
            "answeredBy": {
              "effort": "medium",
              "model": "google/gemini-4-neon",
              "provider": "openrouter",
            },
            "cache": {
              "cacheReadTokens": 0,
              "cacheWrite1hTokens": 0,
              "cacheWriteTokens": 0,
              "cachedTokens": 0,
              "costUsd": 0.0012,
              "hitRate": 0,
              "inputTokens": 1200,
              "outputTokens": 300,
              "rounds": 1,
              "uncachedInputTokens": 1200,
            },
            "createdAt": "2026-09-14T14:48:01.000Z",
            "entities": [
              {
                "id": "task-new",
                "kind": "task",
                "linkedTo": [],
                "name": "Reunião de sexta",
                "operation": "create",
              },
              {
                "artifactType": "text",
                "id": "art-new",
                "kind": "artifact",
                "linkedTo": [
                  {
                    "id": "task-new",
                    "kind": "task",
                  },
                ],
                "name": "Pauta da reunião",
                "operation": "create",
              },
            ],
            "finishedAt": "2026-09-14T14:48:03.000Z",
            "id": "msg-1",
            "message": "Criei a tarefa para sexta às 10h.",
            "route": "steps",
            "runId": "RUN1",
            "status": "completed",
            "steps": [
              {
                "agent": "entity",
                "id": "s1",
                "label": "Criando registros",
                "status": "completed",
              },
            ],
            "text": "Criar a reunião de sexta",
            "trace": {
              "durationMs": 2000,
              "entries": [
                {
                  "fields": [
                    {
                      "label": "Tela",
                      "value": "agenda",
                    },
                  ],
                  "id": "RUN1-request",
                  "kind": "request",
                  "label": "Pedido",
                  "raw": {
                    "context": {
                      "screen": "agenda",
                    },
                    "prompt": "Criar a reunião de sexta",
                  },
                  "sections": [
                    {
                      "text": "Criar a reunião de sexta",
                      "title": "Mensagem",
                    },
                  ],
                  "startedAt": "2026-09-14T14:48:01.000Z",
                  "status": "done",
                  "summary": "Criar a reunião de sexta",
                },
                {
                  "durationMs": 850,
                  "fields": [
                    {
                      "label": "Modelo",
                      "value": "jev-1",
                    },
                    {
                      "label": "Latência",
                      "value": "850 ms",
                    },
                    {
                      "label": "Destino",
                      "value": "criar ou atualizar registros",
                    },
                    {
                      "label": "Origem",
                      "value": "a roteadora decidiu",
                    },
                  ],
                  "id": "RUN1-routing",
                  "kind": "routing",
                  "label": "Roteamento do pedido",
                  "raw": {
                    "answers": {
                      "write": {
                        "choice": "yes",
                        "confidence": 0.93,
                        "probability": 0.9,
                      },
                    },
                    "confidence": 0.93,
                    "destination": "write",
                    "latencyMs": 850,
                    "model": "jev-1",
                    "source": "jev",
                  },
                  "sections": [
                    {
                      "code": true,
                      "text": "write: yes · confiança 93% · probabilidade 90%",
                      "title": "Respostas do roteador",
                    },
                  ],
                  "source": "jev-1",
                  "startedAt": "2026-09-14T14:48:02.000Z",
                  "status": "done",
                  "summary": "Destino: criar ou atualizar registros",
                },
                {
                  "durationMs": 0,
                  "fields": [
                    {
                      "label": "Tempo do agente",
                      "value": "0 ms",
                    },
                  ],
                  "id": "s1",
                  "kind": "agent",
                  "label": "Criando registros",
                  "raw": {
                    "agent": "entity",
                    "errorCode": null,
                    "id": "s1",
                    "result": null,
                    "status": "completed",
                  },
                  "source": "entity",
                  "startedAt": "2026-09-14T14:48:02.000Z",
                  "status": "done",
                },
                {
                  "fields": [
                    {
                      "label": "Provedor",
                      "value": "OpenRouter",
                    },
                    {
                      "label": "Modelo",
                      "value": "google/gemini-4-neon",
                    },
                    {
                      "label": "Entrada total",
                      "value": "1.200",
                    },
                    {
                      "label": "Entrada sem cache",
                      "value": "1.200",
                    },
                    {
                      "label": "Cache lido",
                      "value": "0 (0%)",
                    },
                    {
                      "label": "Cache gravado",
                      "value": "0",
                    },
                    {
                      "label": "Saída",
                      "value": "300",
                    },
                    {
                      "label": "Custo",
                      "value": "US$ 0,0012",
                    },
                  ],
                  "id": "RUN1-round-1",
                  "kind": "round",
                  "label": "Rodada 1",
                  "raw": {
                    "cacheReadTokens": 0,
                    "cacheWrite1hTokens": 0,
                    "cacheWriteTokens": 0,
                    "costUsd": 0.0012,
                    "inputTokens": 1200,
                    "model": "google/gemini-4-neon",
                    "outputTokens": 300,
                    "provider": "openrouter",
                    "round": 1,
                    "uncachedInputTokens": 1200,
                  },
                  "source": "google/gemini-4-neon",
                  "startedAt": "2026-09-14T14:48:02.000Z",
                  "status": "done",
                  "summary": "1.200 novos · 300 saída",
                },
                {
                  "fields": [
                    {
                      "label": "Registros",
                      "value": "2",
                    },
                    {
                      "label": "Vínculos",
                      "value": "1",
                    },
                  ],
                  "id": "RUN1-answer",
                  "kind": "answer",
                  "label": "Resposta",
                  "raw": {
                    "status": "completed",
                  },
                  "sections": [
                    {
                      "text": "Criei a tarefa para sexta às 10h.",
                      "title": "Mensagem",
                    },
                  ],
                  "startedAt": "2026-09-14T14:48:03.000Z",
                  "status": "done",
                  "summary": "Criei a tarefa para sexta às 10h.",
                },
              ],
              "fields": [
                {
                  "label": "Roteador",
                  "value": "jev-1",
                },
                {
                  "label": "Modelo",
                  "value": "google/gemini-4-neon",
                },
                {
                  "label": "Provedor",
                  "value": "OpenRouter",
                },
                {
                  "label": "Agentes",
                  "value": "1",
                },
                {
                  "label": "Registros",
                  "value": "2",
                },
                {
                  "label": "Rodadas",
                  "value": "1",
                },
                {
                  "label": "Tokens de entrada",
                  "value": "1.200",
                },
                {
                  "label": "Tokens de saída",
                  "value": "300",
                },
                {
                  "label": "Tokens no total",
                  "value": "1.500",
                },
                {
                  "label": "Custo",
                  "value": "US$ 0,0012",
                },
              ],
              "route": "steps",
              "startedAt": "2026-09-14T14:48:01.000Z",
              "status": "done",
            },
          },
        ],
        "updatedAt": "2026-09-14T14:48:03.000Z",
      }
    `);
  });

  test("dois turnos: a conversa espelha o ultimo, que ainda anda, e cancelar pedido vira o andamento Cancelando", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, projectId: WORK.id });
    name(conversation.id, "CONV");
    const first = await startTurn(conversation.id, "msg-1", { text: "O que tenho amanhã?", route: "steps" }, "RUN1");
    await work(first.id, "chat-turn", [
      { type: "step.started", payload: { id: "q1", agent: "query", label: "Consultando a agenda", status: "running" } },
      { type: "step.finished", payload: { id: "q1", agent: "query", label: "Consultando a agenda", status: "completed", result: { columns: ["Tarefa"], rows: [["Dentista"]], truncated: false } } },
      text("Você tem uma tarefa amanhã."),
    ], { status: "succeeded" });
    const second = await startTurn(conversation.id, "msg-2", { text: "E depois de amanhã?", route: "steps" }, "RUN2");
    await work(second.id, "chat-turn", [
      { type: "step.started", payload: { id: "q2", agent: "query", label: "Consultando a agenda", status: "running" } },
      { type: "text", payload: { delta: "Depois de " } },
    ]);

    const running = await model.get(USER, conversation.id);
    await store.jobs.requestCancel(second.id, USER);
    const cancelling = await model.get(USER, conversation.id);

    if (!running.found || !cancelling.found) throw new Error("a conversa devia existir");
    expect(stable(outline(contract(running.request)))).toMatchInlineSnapshot(`
      {
        "bookmarked": false,
        "createdAt": "2026-09-14T14:48:00.000Z",
        "entities": [],
        "id": "CONV",
        "kind": "chat",
        "progress": "Consultando a agenda",
        "project": {
          "glyph": "sun",
          "glyphChosen": false,
          "hue": 227,
          "id": "project-work",
          "name": "timeline_project",
          "personal": false,
        },
        "route": "steps",
        "skipReview": false,
        "status": "running",
        "steps": [
          {
            "agent": "query",
            "id": "q2",
            "label": "Consultando a agenda",
            "status": "running",
          },
        ],
        "text": "E depois de amanhã?",
        "title": "O que tenho amanhã?",
        "trace": {
          "entries": [
            "request:Pedido:done",
            "agent:Consultando a agenda:running",
          ],
          "route": "steps",
          "status": "running",
        },
        "turnId": "msg-2",
        "turns": [
          {
            "createdAt": "2026-09-14T14:48:01.000Z",
            "entities": [],
            "finishedAt": "2026-09-14T14:48:03.000Z",
            "id": "msg-1",
            "message": "Você tem uma tarefa amanhã.",
            "route": "steps",
            "status": "completed",
            "steps": [
              {
                "agent": "query",
                "id": "q1",
                "label": "Consultando a agenda",
                "result": {
                  "columns": [
                    "Tarefa",
                  ],
                  "rows": [
                    [
                      "Dentista",
                    ],
                  ],
                  "truncated": false,
                },
                "status": "completed",
              },
            ],
            "text": "O que tenho amanhã?",
            "trace": {
              "entries": [
                "request:Pedido:done",
                "agent:Consultando a agenda:done",
                "answer:Resposta:done",
              ],
              "route": "steps",
              "status": "done",
            },
          },
          {
            "createdAt": "2026-09-14T14:48:04.000Z",
            "entities": [],
            "id": "msg-2",
            "progress": "Consultando a agenda",
            "route": "steps",
            "status": "running",
            "steps": [
              {
                "agent": "query",
                "id": "q2",
                "label": "Consultando a agenda",
                "status": "running",
              },
            ],
            "text": "E depois de amanhã?",
            "trace": {
              "entries": [
                "request:Pedido:done",
                "agent:Consultando a agenda:running",
              ],
              "route": "steps",
              "status": "running",
            },
          },
        ],
        "updatedAt": "2026-09-14T14:48:04.000Z",
      }
    `);
    expect(cancelling.request.progress).toBe("Cancelando");
    expect(cancelling.request.turns?.map((turn) => turn.progress)).toEqual([undefined, "Cancelando"]);
  });
});

describe("quem respondeu cada turno", () => {
  const portrait = { id: "agent-1", name: "Nutrição", icon: "apple", role: "organizador", how: "Use o que já tenho em casa.", model: null };
  const decision = (extra: object) => ({
    type: "routing.decision",
    payload: { destination: "agent", confidence: 1, answers: {}, latencyMs: 600, model: "roteador-1", source: "router", role: "researcher", roleSource: "router", ...extra },
  });

  test("o turno do agente da pessoa traz id, nome e icone dele, e o da Conversa nao traz agente; o rastro mostra a escolha", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Jantar", projectId: WORK.id });
    const first = await startTurn(conversation.id, "msg-1", { text: "Monte o jantar", route: "steps" }, "RUN1");
    await work(first.id, "chat-turn", [decision({ label: "agente_4", role: "organizador", agent: portrait }), text("Arroz de forno.")], { status: "succeeded", result: { text: "Arroz de forno." } });
    const second = await startTurn(conversation.id, "msg-2", { text: "Escreva um poema", route: "steps" }, "RUN2");
    await work(second.id, "chat-turn", [decision({ label: "conversa" }), text("Um poema.")], { status: "succeeded", result: { text: "Um poema." } });

    const lookup = await model.get(USER, conversation.id);

    if (!lookup.found) throw new Error("conversa sumiu");
    const [nutrition, plain] = contract(lookup.request).turns ?? [];
    expect(nutrition?.agent).toEqual({ id: "agent-1", name: "Nutrição", icon: "apple" });
    expect(plain).not.toHaveProperty("agent");
    const routing = (turn: typeof nutrition) => turn?.trace?.entries.find((entry) => entry.kind === "routing");
    expect(routing(nutrition)).toMatchObject({ summary: "Agente: Nutrição" });
    expect(routing(nutrition)?.fields).toContainEqual({ label: "Agente", value: "Nutrição" });
    expect(routing(plain)).toMatchObject({ summary: "Agente: Conversa" });
  });
});

describe("conversa pelo modo modelo", () => {
  test("ferramentas viram passos e rastro, o comentario no meio do trabalho vira uma entrada, e quem respondeu e o do log", async () => {
    const { conversation } = await store.conversations.create({
      userId: USER, title: "Agenda de amanhã", meta: { model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } },
    });
    name(conversation.id, "CONV");
    const run = await startTurn(conversation.id, "msg-1", {
      text: "O que tenho amanhã?", route: "model", model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" },
    }, "RUN1");
    await work(run.id, "chat-turn", [
      { type: "answered.by", payload: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } },
      toolCallMessage("Vou ver a agenda.", "call-1", "list_tasks"),
      { type: "tool.started", payload: { toolCallId: "call-1", name: "list_tasks" } },
      { type: "tool.finished", payload: { toolCallId: "call-1", name: "list_tasks", isError: false } },
      { type: "text", payload: { delta: "Você tem " } },
      { type: "text", payload: { delta: "duas tarefas." } },
    ], { status: "succeeded" });
    await store.threads.setSituation(conversation.id, "reserved", USER);

    const lookup = await model.get(USER, conversation.id);

    if (!lookup.found) throw new Error("a conversa devia existir");
    expect(stable(outline(contract(lookup.request)))).toMatchInlineSnapshot(`
      {
        "bookmarked": true,
        "createdAt": "2026-09-14T14:48:00.000Z",
        "entities": [],
        "id": "CONV",
        "kind": "chat",
        "message": "Você tem duas tarefas.",
        "model": {
          "effort": "medium",
          "model": "claude-sonnet-5-5",
          "provider": "anthropic",
        },
        "project": {
          "glyph": "wave",
          "glyphChosen": false,
          "hue": null,
          "id": "project-personal",
          "name": "diario",
          "personal": true,
        },
        "route": "model",
        "situation": "bookmarked",
        "skipReview": false,
        "status": "completed",
        "steps": [
          {
            "agent": "list_tasks",
            "id": "call-1",
            "label": "Listou as tarefas",
            "status": "completed",
          },
        ],
        "text": "O que tenho amanhã?",
        "title": "Agenda de amanhã",
        "trace": {
          "entries": [
            "request:Pedido:done",
            "message:Comentou:done",
            "tool:Listou as tarefas:done",
            "answer:Resposta:done",
          ],
          "route": "model",
          "status": "done",
        },
        "turnId": "msg-1",
        "turns": [
          {
            "answeredBy": {
              "effort": "medium",
              "model": "claude-sonnet-5-5",
              "provider": "anthropic",
            },
            "createdAt": "2026-09-14T14:48:01.000Z",
            "entities": [],
            "finishedAt": "2026-09-14T14:48:03.000Z",
            "id": "msg-1",
            "message": "Você tem duas tarefas.",
            "route": "model",
            "status": "completed",
            "steps": [
              {
                "agent": "list_tasks",
                "id": "call-1",
                "label": "Listou as tarefas",
                "status": "completed",
              },
            ],
            "text": "O que tenho amanhã?",
            "trace": {
              "entries": [
                "request:Pedido:done",
                "message:Comentou:done",
                "tool:Listou as tarefas:done",
                "answer:Resposta:done",
              ],
              "route": "model",
              "status": "done",
            },
          },
        ],
        "updatedAt": "2026-09-14T14:48:03.000Z",
      }
    `);
  });
});

describe("raciocinio do modelo", () => {
  test("os blocos thinking viram entradas Pensou antes do comentario da mesma mensagem; assinatura e bloco oculto nao saem", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Agenda" });
    name(conversation.id, "CONV");
    const run = await startTurn(conversation.id, "msg-1", { text: "O que tenho amanhã?", route: "steps" }, "RUN1");
    await work(run.id, "chat-turn", [
      {
        type: "message",
        payload: { message: { role: "assistant", content: [
          { type: "thinking", thinking: "Preciso ver a agenda antes.\nUso list_tasks.", thinkingSignature: "SIG-SECRETA" },
          { type: "toolCall", id: "call-1", name: "list_tasks" },
        ] } },
      },
      { type: "tool.started", payload: { toolCallId: "call-1", name: "list_tasks" } },
      { type: "tool.finished", payload: { toolCallId: "call-1", name: "list_tasks", isError: false } },
      {
        type: "message",
        payload: { message: { role: "assistant", content: [
          { type: "thinking", thinking: "", thinkingSignature: "OCULTO", redacted: true },
          { type: "thinking", thinking: "Respondo em portugues, curto." },
          { type: "text", text: "Você tem duas tarefas." },
        ] } },
      },
    ], { status: "succeeded" });

    const lookup = await model.get(USER, conversation.id);

    if (!lookup.found) throw new Error("a conversa devia existir");
    const trace = contract(lookup.request).trace;
    expect(trace && outlineOf(trace).entries).toEqual([
      "request:Pedido:done",
      "thought:Pensou:done",
      "tool:Listou as tarefas:done",
      "thought:Pensou:done",
      "answer:Resposta:done",
    ]);
    const thoughts = trace?.entries.filter((entry) => entry.kind === "thought") ?? [];
    expect(thoughts.map((entry) => ({ summary: entry.summary, sections: entry.sections }))).toEqual([
      { summary: "Preciso ver a agenda antes.", sections: [{ title: "Raciocínio", text: "Preciso ver a agenda antes.\nUso list_tasks." }] },
      { summary: "Respondo em portugues, curto.", sections: [{ title: "Raciocínio", text: "Respondo em portugues, curto." }] },
    ]);
    expect(JSON.stringify(lookup.request)).not.toContain("SIG-SECRETA");
    expect(lookup.request.message).toBe("Você tem duas tarefas.");
  });

  test("o raciocinio tem teto proprio de 20 mil caracteres: um texto bruto de 7 mil chega inteiro, um de 25 mil e cortado", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Moedas" });
    name(conversation.id, "CONV");
    const run = await startTurn(conversation.id, "msg-1", { text: "12 moedas", route: "steps" }, "RUN1");
    const medium = `Peso as moedas. ${"a".repeat(7_000)}`;
    const long = `Confiro cada ramo. ${"b".repeat(25_000)}`;
    await work(run.id, "chat-turn", [
      { type: "message", payload: { message: { role: "assistant", content: [{ type: "thinking", thinking: medium }, { type: "text", text: "Plano." }] } } },
      { type: "message", payload: { message: { role: "assistant", content: [{ type: "thinking", thinking: long }, { type: "text", text: "Pronto." }] } } },
    ], { status: "succeeded" });

    const lookup = await model.get(USER, conversation.id);

    if (!lookup.found) throw new Error("a conversa devia existir");
    const texts = (contract(lookup.request).trace?.entries ?? [])
      .filter((entry) => entry.kind === "thought")
      .map((entry) => entry.sections?.[0]?.text ?? "");
    expect(texts[0]).toBe(medium);
    expect(texts[1]).toBe(`${long.slice(0, 20_000)}…`);
  });
});

describe("pedidos avulsos", () => {
  test("a voz: a tarefa criada aparece em entities, com o nome de hoje", async () => {
    tick();
    const { run } = await store.enqueueRun({ userId: USER, kind: "voice", projectId: WORK.id, payload: { transcript: "marcar dentista amanhã às nove" } });
    name(run.id, "VOICE");
    described.set("task:task-dentist", { name: "Dentista" });
    created.set(run.id, { tasks: ["task-dentist"], artifacts: [] });
    await work(run.id, "voice", [
      { type: "voice.parsed", payload: { command: { type: "create_task" }, latencyMs: 400, model: "gpt-x" } },
      { type: "entity.touched", payload: { kind: "task", id: "task-dentist", operation: "create", linkedTo: [] } },
    ], { status: "succeeded" });

    const lookup = await model.get(USER, run.id);

    if (!lookup.found) throw new Error("a voz devia existir");
    expect(stable(outline(contract(lookup.request)))).toMatchInlineSnapshot(`
      {
        "createdAt": "2026-09-14T14:48:01.000Z",
        "entities": [
          {
            "id": "task-dentist",
            "kind": "task",
            "linkedTo": [],
            "name": "Dentista",
            "operation": "create",
          },
        ],
        "id": "VOICE",
        "kind": "request",
        "project": {
          "glyph": "sun",
          "glyphChosen": false,
          "hue": 227,
          "id": "project-work",
          "name": "timeline_project",
          "personal": false,
        },
        "route": "voice",
        "situation": "to_review",
        "status": "completed",
        "steps": [],
        "text": "marcar dentista amanhã às nove",
        "title": "marcar dentista amanhã às nove",
        "trace": {
          "entries": [
            "request:Pedido:done",
            "answer:Concluiu:done",
          ],
          "route": "steps",
          "status": "done",
        },
        "updatedAt": "2026-09-14T14:48:03.000Z",
      }
    `);
  });

  test("a edicao que falhou: codigo do erro do contrato, mensagem do passo que falhou e o alvo apagado com o nome guardado", async () => {
    tick();
    const { run } = await store.enqueueRun({
      userId: USER, kind: "entity-edit",
      payload: { text: "renomeia para Pauta final", entityType: "artifact", entityId: "art-1" },
    });
    name(run.id, "EDIT");
    await work(run.id, "entity-edit", [
      { type: "step.started", payload: { id: "e1", agent: "edit", label: "Alterando o artefato", status: "running" } },
      { type: "entity.touched", payload: { kind: "artifact", id: "art-gone", name: "Rascunho antigo", artifactType: "text", operation: "delete", linkedTo: [] } },
      { type: "step.finished", payload: { id: "e1", agent: "edit", label: "Alterando o artefato", status: "failed", errorCode: "conflict" } },
    ], { status: "failed", error: "conflict: a revisao mudou", retryable: false });

    const lookup = await model.get(USER, run.id);

    if (!lookup.found) throw new Error("a edicao devia existir");
    expect(stable(outline(contract(lookup.request)))).toMatchInlineSnapshot(`
      {
        "createdAt": "2026-09-14T14:48:01.000Z",
        "entities": [
          {
            "artifactType": "text",
            "id": "art-gone",
            "kind": "artifact",
            "linkedTo": [],
            "name": "Rascunho antigo",
            "operation": "delete",
          },
        ],
        "errorCode": "conflict",
        "id": "EDIT",
        "kind": "request",
        "message": "Não consegui concluir: alterando o artefato.",
        "project": {
          "glyph": "wave",
          "glyphChosen": false,
          "hue": null,
          "id": "project-personal",
          "name": "diario",
          "personal": true,
        },
        "route": "steps",
        "situation": "to_review",
        "status": "failed",
        "steps": [
          {
            "agent": "edit",
            "errorCode": "conflict",
            "id": "e1",
            "label": "Alterando o artefato",
            "status": "failed",
          },
        ],
        "text": "renomeia para Pauta final",
        "title": "renomeia para Pauta final",
        "trace": {
          "entries": [
            "request:Pedido:done",
            "agent:Alterando o artefato:failed",
            "answer:Encerrou com falha:failed",
          ],
          "route": "steps",
          "status": "failed",
        },
        "updatedAt": "2026-09-14T14:48:03.000Z",
      }
    `);
  });

  test("o alimento: rota food, sem situacao enquanto roda e to_review quando termina", async () => {
    tick();
    const { run } = await store.enqueueRun({
      userId: USER, kind: "food-generation", payload: { artifactId: "art-food", expectedRevision: 2, name: "Pão de queijo", description: "3 unidades" },
    });
    name(run.id, "FOOD");
    await work(run.id, "food-generation", [{ type: "progress", payload: { text: "Calculando os nutrientes" } }]);
    const running = await model.get(USER, run.id);
    await store.jobs.complete(
      { jobId: (await store.jobs.forRun(run.id))?.id ?? "", fencingToken: (await store.jobs.forRun(run.id))?.fencingToken ?? 0 },
      { status: "succeeded" },
    );
    const done = await model.get(USER, run.id);

    if (!running.found || !done.found) throw new Error("o alimento devia existir");
    expect(stable(outline(contract(running.request)))).toMatchInlineSnapshot(`
      {
        "createdAt": "2026-09-14T14:48:01.000Z",
        "entities": [],
        "id": "FOOD",
        "kind": "request",
        "progress": "Calculando os nutrientes",
        "project": {
          "glyph": "wave",
          "glyphChosen": false,
          "hue": null,
          "id": "project-personal",
          "name": "diario",
          "personal": true,
        },
        "route": "food",
        "status": "running",
        "steps": [],
        "text": "Pão de queijo",
        "title": "Pão de queijo",
        "trace": {
          "entries": [
            "request:Pedido:done",
          ],
          "route": "steps",
          "status": "running",
        },
        "updatedAt": "2026-09-14T14:48:01.000Z",
      }
    `);
    expect(done.request).toMatchObject({ kind: "request", route: "food", status: "completed", situation: "to_review", title: "Pão de queijo" });
    expect(done.request.progress).toBeUndefined();
  });

  test("a execucao agendada: o titulo e o nome do agente, o texto e a instrucao dele e nao tem situacao", async () => {
    const agent = await store.agents.create({ userId: USER, name: "Resumo da manhã", config: { instruction: "Resuma meus emails de ontem" } });
    tick();
    const { run } = await store.enqueueRun({
      userId: USER, kind: "scheduled-run", agentId: agent.id, projectId: WORK.id,
      payload: { scheduledFor: "2026-09-14T08:00:00.000-03:00", trigger: "schedule" },
    });
    name(run.id, "CRON");
    await work(run.id, "scheduled-run", [text("Você recebeu 12 emails.")], { status: "succeeded" });

    const lookup = await model.get(USER, run.id);

    if (!lookup.found) throw new Error("a execucao devia existir");
    expect(stable(outline(contract(lookup.request)))).toMatchInlineSnapshot(`
      {
        "createdAt": "2026-09-14T14:48:01.000Z",
        "entities": [],
        "id": "CRON",
        "kind": "cron_run",
        "message": "Você recebeu 12 emails.",
        "project": {
          "glyph": "sun",
          "glyphChosen": false,
          "hue": 227,
          "id": "project-work",
          "name": "timeline_project",
          "personal": false,
        },
        "route": "steps",
        "status": "completed",
        "steps": [],
        "text": "Resuma meus emails de ontem",
        "title": "Resumo da manhã",
        "trace": {
          "entries": [
            "request:Pedido:done",
            "answer:Resposta:done",
          ],
          "route": "steps",
          "status": "done",
        },
        "updatedAt": "2026-09-14T14:48:03.000Z",
      }
    `);
  });
});

describe("conversa local", () => {
  test("o turno que o desktop relatou: rota local, sessao local, o programa que respondeu, ferramentas como passos", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, kind: "local", externalKey: "claude:sessao-local-1", meta: { program: "claude", localSessionId: "sessao-local-1" }, title: "Revisar o PR", projectId: WORK.id });
    name(conversation.id, "LOCAL");
    tick();
    const turn = await store.recordRun({
      userId: USER, kind: "local-chat-turn", conversationId: conversation.id, externalKey: "claude:turn-1", projectId: WORK.id,
      status: "succeeded", phase: "completed",
      payload: {
        message: "Revisa o PR 42", answer: "Revisei: tudo certo.", model: "claude-opus-5-5", effort: "high",
        trace: [{ tool: "Read", summary: "src/app.ts" }, { tool: "Bash", summary: "pnpm test" }],
        usage: { inputTokens: 900, outputTokens: 120, costUsd: 0.02 },
      },
      meta: { turnId: "turn-1", program: "claude" },
    });
    name(turn.run.id, "RUN1");
    tick();
    const open = await store.recordRun({
      userId: USER, kind: "local-chat-turn", conversationId: conversation.id, externalKey: "claude:turn-2", projectId: WORK.id,
      status: "running", phase: "preparing", payload: { message: "E o outro PR?" }, meta: { turnId: "turn-2", program: "claude" },
    });
    name(open.run.id, "RUN2");

    const lookup = await model.get(USER, conversation.id);

    if (!lookup.found) throw new Error("a conversa devia existir");
    expect(stable(contract(lookup.request))).toMatchInlineSnapshot(`
      {
        "bookmarked": false,
        "createdAt": "2026-09-14T14:48:00.000Z",
        "entities": [],
        "id": "LOCAL",
        "kind": "chat",
        "local": {
          "program": "claude",
        },
        "localSessionId": "sessao-local-1",
        "project": {
          "glyph": "sun",
          "glyphChosen": false,
          "hue": 227,
          "id": "project-work",
          "name": "timeline_project",
          "personal": false,
        },
        "route": "local",
        "skipReview": false,
        "status": "queued",
        "steps": [],
        "text": "E o outro PR?",
        "title": "Revisar o PR",
        "trace": {
          "entries": [
            {
              "id": "RUN2-request",
              "kind": "request",
              "label": "Pedido",
              "raw": {
                "context": null,
                "prompt": "E o outro PR?",
              },
              "sections": [
                {
                  "text": "E o outro PR?",
                  "title": "Mensagem",
                },
              ],
              "startedAt": "2026-09-14T14:48:02.000Z",
              "status": "done",
              "summary": "E o outro PR?",
            },
          ],
          "fields": [
            {
              "label": "Provedor",
              "value": "Anthropic",
            },
          ],
          "local": {
            "program": "claude",
          },
          "route": "local",
          "startedAt": "2026-09-14T14:48:02.000Z",
          "status": "running",
        },
        "turnId": "turn-2",
        "turns": [
          {
            "answeredBy": {
              "model": "claude-opus-5-5",
              "provider": "anthropic",
            },
            "createdAt": "2026-09-14T14:48:01.000Z",
            "entities": [],
            "finishedAt": "2026-09-14T14:48:01.000Z",
            "id": "turn-1",
            "message": "Revisei: tudo certo.",
            "route": "local",
            "runId": "RUN1",
            "status": "completed",
            "steps": [
              {
                "agent": "Read",
                "id": "RUN1-tool-1",
                "label": "Usou Read",
                "status": "completed",
              },
              {
                "agent": "Bash",
                "id": "RUN1-tool-2",
                "label": "Usou Bash",
                "status": "completed",
              },
            ],
            "text": "Revisa o PR 42",
            "trace": {
              "durationMs": 0,
              "entries": [
                {
                  "id": "RUN1-request",
                  "kind": "request",
                  "label": "Pedido",
                  "raw": {
                    "context": null,
                    "prompt": "Revisa o PR 42",
                  },
                  "sections": [
                    {
                      "text": "Revisa o PR 42",
                      "title": "Mensagem",
                    },
                  ],
                  "startedAt": "2026-09-14T14:48:01.000Z",
                  "status": "done",
                  "summary": "Revisa o PR 42",
                },
                {
                  "id": "RUN1-tool-1",
                  "kind": "tool",
                  "label": "Usou Read",
                  "sections": [
                    {
                      "code": true,
                      "text": "src/app.ts",
                      "title": "Resumo",
                    },
                  ],
                  "source": "Read",
                  "startedAt": "2026-09-14T14:48:01.000Z",
                  "status": "done",
                  "summary": "src/app.ts",
                },
                {
                  "id": "RUN1-tool-2",
                  "kind": "tool",
                  "label": "Usou Bash",
                  "sections": [
                    {
                      "code": true,
                      "text": "pnpm test",
                      "title": "Resumo",
                    },
                  ],
                  "source": "Bash",
                  "startedAt": "2026-09-14T14:48:01.000Z",
                  "status": "done",
                  "summary": "pnpm test",
                },
                {
                  "fields": [
                    {
                      "label": "Registros",
                      "value": "0",
                    },
                  ],
                  "id": "RUN1-answer",
                  "kind": "answer",
                  "label": "Resposta",
                  "raw": {
                    "status": "completed",
                  },
                  "sections": [
                    {
                      "text": "Revisei: tudo certo.",
                      "title": "Mensagem",
                    },
                  ],
                  "startedAt": "2026-09-14T14:48:01.000Z",
                  "status": "done",
                  "summary": "Revisei: tudo certo.",
                },
              ],
              "fields": [
                {
                  "label": "Modelo",
                  "value": "claude-opus-5-5",
                },
                {
                  "label": "Provedor",
                  "value": "Anthropic",
                },
                {
                  "label": "Tokens de entrada",
                  "value": "900",
                },
                {
                  "label": "Tokens de saída",
                  "value": "120",
                },
                {
                  "label": "Tokens no total",
                  "value": "1.020",
                },
                {
                  "label": "Custo",
                  "value": "US$ 0,0200",
                },
              ],
              "local": {
                "model": "claude-opus-5-5",
                "program": "claude",
              },
              "route": "local",
              "startedAt": "2026-09-14T14:48:01.000Z",
              "status": "done",
            },
          },
          {
            "answeredBy": {
              "provider": "anthropic",
            },
            "createdAt": "2026-09-14T14:48:02.000Z",
            "entities": [],
            "id": "turn-2",
            "route": "local",
            "runId": "RUN2",
            "status": "queued",
            "steps": [],
            "text": "E o outro PR?",
            "trace": {
              "entries": [
                {
                  "id": "RUN2-request",
                  "kind": "request",
                  "label": "Pedido",
                  "raw": {
                    "context": null,
                    "prompt": "E o outro PR?",
                  },
                  "sections": [
                    {
                      "text": "E o outro PR?",
                      "title": "Mensagem",
                    },
                  ],
                  "startedAt": "2026-09-14T14:48:02.000Z",
                  "status": "done",
                  "summary": "E o outro PR?",
                },
              ],
              "fields": [
                {
                  "label": "Provedor",
                  "value": "Anthropic",
                },
              ],
              "local": {
                "program": "claude",
              },
              "route": "local",
              "startedAt": "2026-09-14T14:48:02.000Z",
              "status": "running",
            },
          },
        ],
        "updatedAt": "2026-09-14T14:48:02.000Z",
      }
    `);
  });
});

describe("a situacao da conversa", () => {
  async function closedConversation(thread: ThreadSituation | null, outcome: Parameters<AgentsStore["jobs"]["complete"]>[1], turnId: string) {
    const { conversation } = await store.conversations.create({ userId: USER });
    const run = await startTurn(conversation.id, turnId, { text: "oi", route: "model" }, `RUN-${turnId}`);
    await work(run.id, "chat-turn", [text("olá")], outcome);
    // A decisao vem depois do turno: uma mensagem nova a devolve a Aguardando revisao. Nulo e a linha antiga, sem situacao gravada.
    if (thread === null) await store.database.execute(sql`UPDATE agent_threads SET situation = NULL WHERE id = ${conversation.id}`);
    else await store.threads.setSituation(conversation.id, thread, USER);
    const lookup = await model.get(USER, conversation.id);
    if (!lookup.found) throw new Error("a conversa devia existir");
    return lookup.request;
  }

  test.each([
    ["a linha antiga sem situacao le-se como Aguardando revisao: to_review, e Pular revisao fica desligada", null, { status: "succeeded" }, "to_review", false, false],
    ["Aguardando revisao: to_review, e Pular revisao fica desligada", "awaiting_review", { status: "succeeded" }, "to_review", false, false],
    ["Reservadas: bookmarked, e Pular revisao fica desligada", "reserved", { status: "succeeded" }, "bookmarked", false, true],
    ["Finalizadas: reviewed e Pular revisao ligada, o turno que termina bem", "finished", { status: "succeeded" }, "reviewed", true, false],
    ["o turno que falhou numa conversa nova tambem espera revisao", null, { status: "failed", error: "boom", retryable: false }, "to_review", false, false],
    ["Finalizadas: reviewed, mesmo com o turno que falhou", "finished", { status: "failed", error: "boom", retryable: false }, "reviewed", true, false],
  ] as const)("%s", async (_label, thread, outcome, situation, skipReview, bookmarked) => {
    const request = await closedConversation(thread, outcome, `m-${situation}-${skipReview}-${thread}`);

    expect(request).toMatchObject({ situation, skipReview, bookmarked });
  });

  test("a conversa aberta nao tem situacao", async () => {
    const { conversation } = await store.conversations.create({ userId: USER });
    await startTurn(conversation.id, "m-open", { text: "oi", route: "model" }, "RUN-open");

    const lookup = await model.get(USER, conversation.id);

    expect(lookup).toMatchObject({ found: true, request: { status: "queued", skipReview: false, bookmarked: false } });
    expect(lookup.found && lookup.request.situation).toBeUndefined();
  });

  test("o modelo do computador: o rascunho so aparece com o turno aberto, e o computador que guarda a conversa vem com ela", async () => {
    const { conversation } = await store.conversations.create({
      userId: USER, kind: "local", externalKey: "local-model:s-1", title: "Conversa", projectId: WORK.id,
      meta: { program: "local-model", localSessionId: "s-1", machineId: "machine-1" },
    });
    tick();
    const open = await store.recordRun({
      userId: USER, kind: "local-chat-turn", conversationId: conversation.id, externalKey: "local-model:t-1", projectId: WORK.id,
      status: "running", phase: "running", payload: { message: "oi", model: "Bonsai 2 4B", draft: "Olá, tu" }, meta: { turnId: "t-1", program: "local-model" },
    });

    const running = await model.get(USER, conversation.id);
    expect(running).toMatchObject({
      found: true,
      request: { status: "running", draft: "Olá, tu", localMachine: { id: "machine-1", name: "mesa-linux", online: true }, turns: [{ draft: "Olá, tu" }] },
    });
    expect(running.found && running.request.message).toBeUndefined();

    await store.settleRun(open.run.id, { status: "succeeded", phase: "completed", payload: { message: "oi", answer: "Olá, tudo bem?", model: "Bonsai 2 4B" }, result: { text: "Olá, tudo bem?" } }, { userId: USER });
    const done = await model.get(USER, conversation.id);
    expect(done).toMatchObject({ found: true, request: { status: "completed", message: "Olá, tudo bem?", localMachine: { id: "machine-1" } } });
    expect(done.found && done.request.draft).toBeUndefined();
    expect(done.found && done.request.turns?.[0]?.draft).toBeUndefined();
  });

  test("a conversa de um computador que a pessoa removeu continua legivel, sem o computador", async () => {
    const { conversation } = await store.conversations.create({
      userId: USER, kind: "local", externalKey: "local-model:s-2", meta: { program: "local-model", localSessionId: "s-2", machineId: "machine-gone" },
    });
    await store.recordRun({
      userId: USER, kind: "local-chat-turn", conversationId: conversation.id, externalKey: "local-model:t-2",
      status: "succeeded", phase: "completed", payload: { message: "oi", answer: "olá" }, meta: { turnId: "t-2", program: "local-model" },
    });

    const lookup = await model.get(USER, conversation.id);
    expect(lookup).toMatchObject({ found: true, request: { status: "completed", local: { program: "local-model" } } });
    expect(lookup.found && lookup.request.localMachine).toBeUndefined();
  });

  test("a conversa local tambem entra na lista, com a sessao dela", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, kind: "local", externalKey: "claude:sessao-9", meta: { program: "claude", localSessionId: "sessao-9" }, title: "Local" });
    await store.recordRun({
      userId: USER, kind: "local-chat-turn", conversationId: conversation.id, externalKey: "claude:t1",
      status: "succeeded", phase: "completed", payload: { message: "oi", answer: "olá" }, meta: { turnId: "t1", program: "claude" },
    });

    const list = await model.list(USER, {});

    expect(list).toMatchObject([{ id: conversation.id, route: "local", local: { program: "claude" }, localSessionId: "sessao-9", status: "completed", message: "olá" }]);
  });
});

describe("a lista", () => {
  test("do mais novo para o mais antigo, sem turnos nem rastro, so conversas e pedidos avulsos listados", async () => {
    const older = await store.conversations.create({ userId: USER, title: "Conversa antiga" });
    name(older.conversation.id, "OLD");
    const oldTurn = await startTurn(older.conversation.id, "m-1", { text: "oi", route: "model" }, "OLDRUN");
    await work(oldTurn.id, "chat-turn", [text("olá")], { status: "succeeded" });
    tick();
    const voice = await store.enqueueRun({ userId: USER, kind: "voice", payload: { transcript: "lembrar de ligar" } });
    name(voice.run.id, "VOICE");
    tick();
    await store.enqueueRun({ userId: USER, kind: "general-agent", payload: { prompt: "não é pedido" } });
    await store.enqueueRun({ userId: USER, kind: "scheduled-run", payload: { scheduledFor: "2026-09-14T08:00:00.000-03:00", trigger: "manual" } });
    tick();
    const newer = await store.conversations.create({ userId: USER, title: "Conversa nova" });
    name(newer.conversation.id, "NEW");
    await startTurn(newer.conversation.id, "m-3", { text: "bom dia", route: "model" }, "NEWRUN");
    // A conversa antiga recebe mensagem depois: a ordem da lista e a da atividade mais recente, nao a de criacao.
    tick();
    await startTurn(older.conversation.id, "m-2", { text: "voltei", route: "model" }, "OLDRUN2");

    const list = await model.list(USER, {});

    expect(list.map((item) => ids.get(item.id))).toEqual(["OLD", "NEW", "VOICE"]);
    expect(list.every((item) => item.turns === undefined && item.trace === undefined)).toBe(true);
    list.forEach(contract);
    // A lista traz o turno mais recente de cada conversa.
    expect(list.map((item) => item.text)).toEqual(["voltei", "bom dia", "lembrar de ligar"]);
    expect(await model.list(USER, { limit: 2 })).toHaveLength(2);
    expect(await model.list("outro-usuario", {})).toEqual([]);
  });

  test("a conversa antiga com um turno novo continua na janela da lista mesmo com muitas conversas mais novas", async () => {
    const old = await store.conversations.create({ userId: USER, title: "Antiga" });
    name(old.conversation.id, "OLD");
    await startTurn(old.conversation.id, "old-1", { text: "oi", route: "model" }, "OLDRUN");
    for (let index = 0; index < 5; index += 1) {
      tick();
      const { conversation } = await store.conversations.create({ userId: USER, title: `c${index}` });
      await startTurn(conversation.id, `m-${index}`, { text: `c${index}`, route: "model" }, `RUN${index}`);
    }
    tick();
    await startTurn(old.conversation.id, "old-2", { text: "voltei", route: "model" }, "OLDRUN2");

    const list = await model.list(USER, { limit: 3 });

    expect(list.map((item) => item.title)).toEqual(["Antiga", "c4", "c3"]);
  });

  test("a lista le no maximo o teto de atualizacoes do ultimo turno e so monta as conversas da janela", async () => {
    // O turno com 3000 linhas no log: a conversa dele e a de atividade mais recente.
    const big = await store.conversations.create({ userId: USER, title: "Grande" });
    const bigTurn = await startTurn(big.conversation.id, "big-1", { text: "muito log", route: "model" }, "BIG");
    await work(bigTurn.id, "chat-turn", Array.from({ length: 3000 }, (_, index) => ({ type: "text", payload: { delta: `${index} ` } })));
    for (let index = 0; index < 30; index += 1) {
      tick();
      const { conversation } = await store.conversations.create({ userId: USER, title: `c${index}` });
      const run = await startTurn(conversation.id, `m-${index}`, { text: `c${index}`, route: "model" }, `RUN${index}`);
      // Encerrado: uma pessoa so tem um tanto de pedidos em andamento ao mesmo tempo.
      await work(run.id, "chat-turn", [], { status: "succeeded" });
    }
    tick();
    await store.conversations.update(big.conversation.id, { title: "Grande" }, USER);
    let entriesRead = 0;
    const read = store.log.read.bind(store.log);
    store.log.read = async (...args: Parameters<typeof read>) => {
      const entries = await read(...args);
      entriesRead += entries.length;
      return entries;
    };
    const source = new AgentsStoreRequestSource(store);
    let lastTurnCalls = 0;
    const lastTurnOf = source.lastTurnOf.bind(source);
    source.lastTurnOf = (...args) => {
      lastTurnCalls += 1;
      return lastTurnOf(...args);
    };

    const list = await new RequestReadModel(source, app).list(USER, { limit: 5 });

    expect(list).toHaveLength(5);
    expect(list[0]?.title).toBe("Grande");
    expect(lastTurnCalls).toBe(5);
    expect(entriesRead).toBeGreaterThanOrEqual(LIST_UPDATE_LIMIT);
    expect(entriesRead).toBeLessThan(LIST_UPDATE_LIMIT + 5 * 10);
  });

  test("cada turno diz a execucao dele (`runId`), para a thread abrir o chat no turno de uma execucao", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Treinos" });
    tick();
    const first = (await store.enqueueTurn(conversation.id, { userId: USER, turnId: "msg-a", payload: { text: "um", route: "model" } })).run;
    tick();
    const second = (await store.enqueueTurn(conversation.id, { userId: USER, turnId: "msg-b", payload: { text: "dois", route: "model" } })).run;

    const lookup = await model.get(USER, conversation.id);

    const turns = lookup.found ? lookup.request.turns : undefined;
    expect(turns?.map((turn) => turn.id)).toEqual(["msg-a", "msg-b"]);
    expect(turns?.map((turn) => turn.runId)).toEqual([first.id, second.id]);
    expect(lookup.found && contract(lookup.request)).toBeTruthy();
  });

  test("o detalhe da conversa devolve so os turnos mais recentes, ate o teto", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Longa" });
    for (let index = 0; index < DETAIL_TURN_LIMIT + 5; index += 1) {
      tick();
      const { run } = await store.enqueueTurn(conversation.id, { userId: USER, turnId: `t-${index}`, payload: { text: `m${index}`, route: "model" } });
      // Encerrado, como numa conversa de verdade: os em andamento de uma pessoa tem teto.
      await work(run.id, "chat-turn", [], { status: "succeeded" });
    }

    const lookup = await model.get(USER, conversation.id);

    expect(lookup.found && lookup.request.turns).toHaveLength(DETAIL_TURN_LIMIT);
    expect(lookup.found && lookup.request.turns?.at(-1)?.text).toBe(`m${DETAIL_TURN_LIMIT + 4}`);
    expect(lookup.found && lookup.request.turns?.[0]?.text).toBe("m5");
  });
});

describe("a busca pelo id (leitura dupla)", () => {
  test("id desconhecido, de outro usuario ou de execucao que nao e pedido: nao esta no agents.db", async () => {
    const { run } = await store.enqueueRun({ userId: USER, kind: "general-agent", payload: { prompt: "x" } });
    const { conversation } = await store.conversations.create({ userId: USER, title: "minha" });

    expect(await model.get(USER, "01ZZZZZZZZZZZZZZZZZZZZZZZZ")).toEqual({ found: false, reason: "not_in_agents_db" });
    expect(await model.get("outro-usuario", conversation.id)).toEqual({ found: false, reason: "not_in_agents_db" });
    expect(await model.get(USER, run.id)).toEqual({ found: false, reason: "not_a_request" });
    expect(await model.get(USER, "task-id-do-armazenamento-antigo")).toEqual({ found: false, reason: "not_in_agents_db" });
  });

  test("o id da execucao de um turno devolve a conversa dela", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "c" });
    const run = await startTurn(conversation.id, "m-1", { text: "oi", route: "model" }, "RUN1");

    const lookup = await model.get(USER, run.id);

    expect(lookup).toMatchObject({ found: true, request: { id: conversation.id, kind: "chat" } });
  });

  test("expoe resumo de cache no turno, totais de cache e entradas por rodada no rastro", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Cache" });
    const run = await startTurn(conversation.id, "m-cache", { text: "oi", route: "model" }, "RUNC");
    await work(run.id, "chat-turn", [
      { type: "answered.by", payload: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } },
      {
        type: "usage",
        payload: {
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          round: 1,
          inputTokens: 11000,
          outputTokens: 120,
          cacheReadTokens: 0,
          cacheWriteTokens: 10000,
          cacheWrite1hTokens: 10000,
          costUsd: 0.03,
          cacheSavingsUsd: -0.02,
          cacheReadSavingsUsd: 0,
          cacheWritePremiumUsd: 0.02,
          cacheTtlSeconds: 3600,
          cacheExpiresAt: "2026-09-14T15:48:00.000Z",
          cacheTtlKind: "guaranteed",
        },
      },
      {
        type: "usage",
        payload: {
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          round: 2,
          inputTokens: 12000,
          outputTokens: 80,
          cacheReadTokens: 10000,
          cacheWriteTokens: 1000,
          cacheWrite1hTokens: 1000,
          costUsd: 0.01,
          cacheSavingsUsd: 0.017,
          cacheReadSavingsUsd: 0.019,
          cacheWritePremiumUsd: 0.002,
          cacheTtlSeconds: 3600,
          cacheExpiresAt: "2026-09-14T15:49:00.000Z",
          cacheTtlKind: "guaranteed",
        },
      },
      text("Feito."),
    ], { status: "succeeded", result: { ok: true } });

    const lookup = await model.get(USER, conversation.id);
    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    const req = contract(lookup.request);
    expect(req.cache).toMatchObject({
      rounds: 2,
      cacheReadTokens: 10000,
      cacheWriteTokens: 11000,
      cacheWrite1hTokens: 11000,
      cachedTokens: 11000,
      ttlSeconds: 3600,
      expiresAt: "2026-09-14T15:49:00.000Z",
      ttlKind: "guaranteed",
    });
    expect(req.turns?.[0]?.cache).toEqual(req.cache);
    const rounds = req.trace?.entries.filter((entry) => entry.kind === "round") ?? [];
    expect(rounds.map((r) => r.label)).toEqual(["Rodada 1", "Rodada 2"]);
    expect(req.trace?.fields.map((f) => f.label)).toEqual(
      expect.arrayContaining(["Rodadas", "Cache lido", "Cache gravado", "Em cache (última)", "Economia líquida", "Cache expira"]),
    );
  });
  test("a compactacao entra no rastro como \"Contexto resumido\", e o resumo gasta nos totais sem ser rodada", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Compacta" });
    const run = await startTurn(conversation.id, "m-compact", { text: "oi", route: "model" }, "RUNK");
    const usage = (extra: Record<string, unknown>) => ({
      type: "usage",
      payload: { provider: "anthropic", model: "claude-sonnet-5-5", cacheReadTokens: 0, cacheWriteTokens: 0, ...extra },
    });
    await work(run.id, "chat-turn", [
      { type: "answered.by", payload: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } },
      usage({ round: 1, inputTokens: 120000, outputTokens: 100, costUsd: 0.3 }),
      {
        type: "compaction",
        payload: { seq: 6, summary: "SEGREDO DO RESUMO", firstKeptSeq: 4, tokensBefore: 120000, tokensAfter: 24000, trigger: "auto" },
      },
      usage({ purpose: "compaction", inputTokens: 5000, outputTokens: 700, costUsd: 0.02 }),
      usage({ round: 2, inputTokens: 25000, outputTokens: 50, costUsd: 0.05, afterCompaction: true }),
      text("Feito."),
    ], { status: "succeeded", result: { ok: true } });

    const lookup = await model.get(USER, conversation.id);
    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    const req = contract(lookup.request);
    const entries = req.trace?.entries ?? [];
    expect(entries.filter((entry) => entry.kind === "compaction" || entry.kind === "round").map((entry) => entry.label)).toEqual([
      "Rodada 1",
      "Contexto resumido (120 mil → 24 mil tokens)",
      "Rodada 2",
    ]);
    const compaction = entries.find((entry) => entry.kind === "compaction");
    expect(compaction?.fields).toEqual([
      { label: "Antes", value: "120.000 tokens" },
      { label: "Depois", value: "24.000 tokens" },
      { label: "Gatilho", value: "Automático (80% da janela)" },
    ]);
    expect(JSON.stringify(req)).not.toContain("SEGREDO DO RESUMO");
    // A rodada seguinte avisa que o cache recomecou; a do resumo nao e rodada.
    const second = entries.find((entry) => entry.label === "Rodada 2");
    expect(second?.fields?.find((field) => field.label === "Após compactação")).toEqual({ label: "Após compactação", value: "Sim (o cache recomeça)" });
    expect(req.cache?.rounds).toBe(2);
    expect(req.cache?.inputTokens).toBe(145000);
    // O gasto do resumo soma nos totais do turno.
    const totals = Object.fromEntries((req.trace?.fields ?? []).map((field) => [field.label, field.value]));
    expect(totals["Tokens de entrada"]).toBe("150.000");
    expect(totals.Rodadas).toBe("2");
  });
  test("cada escrita externa entra no rastro uma vez, com a acao, o destino, o desfecho e o que a liberou", async () => {
    const { conversation } = await store.conversations.create({ userId: USER, title: "Escreve" });
    const run = await startTurn(conversation.id, "m-write", { text: "abre a issue e faz o merge", route: "model" }, "RUNW");
    const write = (payload: Record<string, unknown>) => ({ type: "external.write", payload: { service: "github", ...payload } });
    const issue = { toolCallId: "c1", tool: "issue_write", operation: "issue.create", destination: { target: "dono/repo" }, authorizedBy: "rule" };
    const merge = { toolCallId: "c2", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "dono/repo", number: 3 } };
    await work(run.id, "chat-turn", [
      write({ ...issue, outcome: "sent" }),
      write({ ...issue, outcome: "done" }),
      write({ ...merge, outcome: "held" }),
      write({ toolCallId: "c3", service: "linear", tool: "save_issue", operation: "unknown", outcome: "sent", authorizedBy: "permission" }),
      text("Feito."),
    ], { status: "succeeded", result: { ok: true } });

    const lookup = await model.get(USER, conversation.id);
    expect(lookup.found).toBe(true);
    if (!lookup.found) return;
    const entries = contract(lookup.request).trace?.entries.filter((entry) => entry.kind === "external_write") ?? [];
    expect(entries.map((entry) => [entry.label, entry.summary, entry.status])).toEqual([
      ["Criar uma issue em dono/repo", "Feita · Saiu pela regra do repositório escolhido", "done"],
      ["Fazer o merge de um pull request em dono/repo (#3)", "Retida, não foi enviada", "pending"],
      ["Usar save_issue (linear), uma ferramenta de escrita fora do catálogo", "Enviada, resultado não confirmado · Saiu pela sua permissão", "pending"],
    ]);
    expect(entries[0]?.fields).toEqual([
      { label: "Ação", value: "Criar uma issue" },
      { label: "Destino", value: "dono/repo" },
      { label: "Desfecho", value: "Feita" },
      { label: "Liberação", value: "Saiu pela regra do repositório escolhido" },
    ]);

    // A escrita aprovada sai depois que o turno que a pediu acabou, e entra no log dele.
    await store.log.append(run.id, sanitizeEntries([
      write({ ...merge, outcome: "sent", authorizedBy: "approval" }),
      write({ ...merge, outcome: "done", authorizedBy: "approval" }),
    ]));

    const after = await model.get(USER, conversation.id);
    expect(after.found).toBe(true);
    if (!after.found) return;
    const writes = contract(after.request).trace?.entries.filter((entry) => entry.kind === "external_write") ?? [];
    expect(writes).toHaveLength(3);
    expect([writes[1]?.summary, writes[1]?.status]).toEqual(["Feita · Saiu com a sua aprovação", "done"]);
  });
});
