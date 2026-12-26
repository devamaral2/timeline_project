import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase, type AgentsStore } from "@repo/agents/store";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AgentsStoreLocalChats } from "../infrastructure/agents/agents-store-local-chats";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";
import { as } from "../testing/auth-badges";

/**
 * O relato do chat local do desktop pelo Fastify, com SQLite de verdade (spec #282, ticket #284; S24 da #354): a conversa
 * com o Claude Code da maquina da pessoa e uma conversa `kind=local` do `agents.db` com uma execucao `local-chat-turn` por
 * turno, relatada por *upsert* pela identidade da sessao. A API nao executa nada nessa rota: sem job, sem worker, sem fila,
 * e nenhuma linha nova no `app.db`. O pedido se le por `GET /api/requests/:id` (o modelo de leitura da S19). A varredura do
 * turno sem sinal de vida e do worker (`apps/worker/.../reported-runs/local-chat`); aqui ela e simulada fechando o turno
 * como ela o fecha (`failed` com a fase `interrupted`).
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let agentsDir: string;
let agents: AgentsStore;

const session = (userId: string): Record<string, string> => ({
  ...as(userId, { sessionId: `session-${userId}` }),
});

const newUser = () => `local-chat-user-${randomUUID()}`;
const newSession = () => `claude-session-${randomUUID()}`;
const newTurnId = () => `turn-${randomUUID()}`;

interface Response {
  status: number;
  json: unknown;
}

async function call(method: string, path: string, options: { headers?: Record<string, string>; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const createProject = async (userId: string, name = `Projeto ${randomUUID().slice(0, 8)}`): Promise<string> => {
  const created = await call("POST", "/api/projects", { headers: session(userId), body: { name } });
  expect(created.status).toBe(201);
  return (created.json as { id: string }).id;
};

const turn = (overrides: Record<string, unknown> = {}) => ({ id: newTurnId(), message: "Corrija o teste do desktop", status: "running", ...overrides });

/** O relato como ele vai no corpo, sem nada acrescentado. */
const reportBody = (userId: string, sessionId: string, body: unknown) =>
  call("PUT", `/api/requests/local/${sessionId}`, { headers: session(userId), body });

/** O relato do Claude da maquina, que e o que a maioria dos casos usa; `program` no corpo troca o programa. */
const report = (userId: string, sessionId: string, body: object) => reportBody(userId, sessionId, { program: "claude", ...body });

interface ReportResult {
  taskId: string;
  created: boolean;
  turns: { id: string; status: string }[];
}

interface TurnView {
  id: string; route: string; status: string; text: string; message?: string; draft?: string; finishedAt?: string; errorCode?: string;
  trace?: { route: string; status: string; local?: { program: string; model?: string }; fields: { label: string; value: string }[]; entries: { kind: string; label: string; summary?: string; source?: string }[] };
  steps: { label: string; agent: string }[];
  answeredBy?: { provider: string; model?: string };
}

interface RequestView {
  id: string; kind: string; route: string; status: string; title: string; situation?: string; localSessionId?: string; draft?: string;
  local?: { program: string; model?: string }; trace?: TurnView["trace"];
  project: { id: string; name: string }; turns?: TurnView[]; message?: string; skipReview?: boolean; turnId?: string;
}

const requestOf = async (userId: string, id: string): Promise<RequestView> => {
  const response = await call("GET", `/api/requests/${id}`, { headers: session(userId) });
  expect(response.status).toBe(200);
  return response.json as RequestView;
};

/** O que a varredura do worker faz com o turno aberto sem sinal de vida: fecha-o `failed` com a fase `interrupted`. */
const sweepTurn = async (userId: string, conversationId: string): Promise<void> => {
  const [open] = (await agents.runs.list(userId, { conversationId, kind: "local-chat-turn", order: "desc", limit: 1 }));
  expect(open).toBeDefined();
  await agents.settleRun((open as { id: string }).id, { status: "failed", phase: "interrupted", error: "unavailable: the desktop stopped reporting this turn" });
};

const countRows = async (table: string): Promise<number> =>
  Number((await ctx.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  agentsDir = mkdtempSync(join(tmpdir(), "local-chat-agents-"));
  const agentsPath = join(agentsDir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    API_HOST: "0.0.0.0",
  }, { agentsDatabasePath: agentsPath });
  agents = app.runtime.agents as AgentsStore;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(agentsDir, { recursive: true, force: true });
});

describe("a conversa local nasce e se atualiza pelo relato", () => {
  test("a primeira chamada cria a conversa local no projeto informado, com título pela primeira mensagem, e nenhuma linha nova no app.db", async () => {
    const user = newUser();
    const projectId = await createProject(user, "Candeia");
    const sessionId = newSession();
    const first = turn({ message: "Por favor, corrija o teste do desktop" });
    const tasksBefore = await countRows("tasks");

    const created = await report(user, sessionId, { projectId, turns: [first] });

    expect(created.status).toBe(200);
    const result = created.json as ReportResult;
    expect(result).toMatchObject({ created: true, turns: [{ id: first.id, status: "running" }] });
    expect(await agents.conversations.get(result.taskId, user)).toMatchObject({ kind: "local", externalKey: `claude:${sessionId}`, projectId });
    const request = await requestOf(user, result.taskId);
    expect(request).toMatchObject({
      kind: "chat", route: "local", status: "running", title: "Corrija o teste do desktop", localSessionId: sessionId,
      project: { id: projectId, name: "Candeia" }, turnId: first.id,
      turns: [{ id: first.id, route: "local", status: "running", text: "Por favor, corrija o teste do desktop" }],
    });
    expect(await countRows("tasks")).toBe(tasksBefore);
    const tracked = (await call("GET", "/api/tasks/tracked", { headers: session(user) })).json as { id: string; kind: string }[];
    expect(tracked.find((card) => card.id === result.taskId)).toBeUndefined();
    expect(tracked.filter((card) => card.kind === "chat")).toEqual([]);
    expect((await call("GET", `/api/tasks/${result.taskId}`, { headers: session(user) })).status).toBe(404);
  });
});

const openChat = async (userId: string, first = turn(), extra: Record<string, unknown> = {}) => {
  const projectId = await createProject(userId);
  const sessionId = newSession();
  const created = (await report(userId, sessionId, { projectId, turns: [first], ...extra })).json as ReportResult;
  return { projectId, sessionId, taskId: created.taskId, first };
};

describe("o relato diz que programa da máquina respondeu (#525)", () => {
  test.each([
    ["sem o programa", {}],
    ["com um programa que o contrato não conhece", { program: "grok" }],
  ])("um relato %s é recusado (400), sem criar conversa", async (_name, program) => {
    const user = newUser();
    const projectId = await createProject(user);

    const refused = await reportBody(user, newSession(), { ...program, projectId, turns: [turn()] });

    expect(refused.status).toBe(400);
    expect(await agents.conversations.list(user, { kind: "local" })).toHaveLength(0);
  });

  test("a mesma sessão e o mesmo turno em dois programas são duas conversas, cada uma com o seu programa e a sessão crua", async () => {
    const user = newUser();
    const projectId = await createProject(user);
    const sessionId = newSession();
    const first = turn({ message: "Oi" });

    const claude = (await report(user, sessionId, { projectId, turns: [first] })).json as ReportResult;
    const codex = (await report(user, sessionId, { program: "codex", projectId, turns: [first] })).json as ReportResult;

    expect(codex).toMatchObject({ created: true, turns: [{ id: first.id, status: "running" }] });
    expect(codex.taskId).not.toBe(claude.taskId);
    expect(await requestOf(user, claude.taskId)).toMatchObject({ local: { program: "claude" }, localSessionId: sessionId });
    expect(await requestOf(user, codex.taskId)).toMatchObject({ local: { program: "codex" }, localSessionId: sessionId });
    const listed = (await call("GET", "/api/requests", { headers: session(user) })).json as RequestView[];
    expect(listed.map((item) => [item.id, item.local?.program]).sort()).toEqual([[claude.taskId, "claude"], [codex.taskId, "codex"]].sort());

    const more = (await report(user, sessionId, { program: "codex", turns: [turn({ message: "De novo" })] })).json as ReportResult;
    expect(more).toMatchObject({ taskId: codex.taskId, created: false });
    expect((await requestOf(user, claude.taskId)).turns).toHaveLength(1);
  });

  test.each([
    ["claude", "claude-opus-5-5", { provider: "anthropic", model: "claude-opus-5-5" }, "Anthropic"],
    ["codex", "gpt-6.2-sol", { provider: "openai", model: "gpt-6.2-sol" }, "OpenAI"],
    ["opencode", "openrouter/qwen/qwen4-max", { provider: "openrouter", model: "qwen/qwen4-max" }, "OpenRouter"],
    ["opencode", "big-pickle", { provider: "opencode", model: "big-pickle" }, "OpenCode"],
    ["local-model", "Gemma 4 E4B", { provider: "local-model", model: "Gemma 4 E4B" }, "No seu computador"],
  ])("quem respondeu no %s com %s vem do programa e do modelo relatados, também no rastro", async (program, model, answeredBy, providerName) => {
    const user = newUser();
    const projectId = await createProject(user);
    const sessionId = newSession();

    const machine = program === "local-model" ? { machineId: randomUUID() } : {};
    const { taskId } = (await report(user, sessionId, { program, projectId, ...machine, turns: [turn({ status: "completed", answer: "Pronto.", model })] })).json as ReportResult;

    const request = await requestOf(user, taskId);
    expect(request.local).toEqual({ program, model });
    expect(request.turns?.[0]?.answeredBy).toEqual(answeredBy);
    expect(request.turns?.[0]?.trace?.local).toEqual({ program, model });
    expect(request.turns?.[0]?.trace?.fields).toEqual(expect.arrayContaining([{ label: "Provedor", value: providerName }]));
  });

  test("o turno do modelo do computador traz o modelo desde o começo (400 sem ele), e a conversa aberta já o diz", async () => {
    const user = newUser();
    const projectId = await createProject(user);
    const sessionId = newSession();

    const machineId = randomUUID();
    expect((await report(user, sessionId, { program: "local-model", projectId, machineId, turns: [turn()] })).status).toBe(400);
    const open = turn({ model: "Qwen3.5 9B" });
    const { taskId } = (await report(user, sessionId, { program: "local-model", projectId, machineId, turns: [open] })).json as ReportResult;

    expect((await requestOf(user, taskId)).local).toEqual({ program: "local-model", model: "Qwen3.5 9B" });
  });

  test("o computador que guarda a conversa do modelo local: obrigatório nele, recusado nos outros programas e só a primeira chamada o define", async () => {
    const user = newUser();
    const projectId = await createProject(user);
    const sessionId = newSession();
    const machineId = randomUUID();
    const open = turn({ model: "Qwen3.5 9B" });

    expect((await report(user, sessionId, { program: "local-model", projectId, turns: [open] })).status).toBe(400);
    expect((await report(user, sessionId, { program: "claude", projectId, machineId, turns: [turn()] })).status).toBe(400);
    expect((await report(user, sessionId, { program: "local-model", projectId, machineId: "nao-e-uuid", turns: [open] })).status).toBe(400);

    const { taskId } = (await report(user, sessionId, { program: "local-model", projectId, machineId, turns: [open] })).json as ReportResult;
    await report(user, sessionId, { program: "local-model", machineId: randomUUID(), turns: [{ ...open, status: "completed", answer: "ok" }] });

    const conversation = await agents.conversations.get(taskId, user);
    expect(conversation?.meta).toMatchObject({ program: "local-model", localSessionId: sessionId, machineId });
  });

  test("o texto que o modelo escreve até agora vai em `draft` enquanto o turno está aberto, e o fim o troca pela resposta", async () => {
    const user = newUser();
    const projectId = await createProject(user);
    const sessionId = newSession();
    const machineId = randomUUID();
    const open = turn({ model: "Qwen3.5 9B", status: "running", answer: "Olá, tu" });

    const { taskId } = (await report(user, sessionId, { program: "local-model", projectId, machineId, turns: [open] })).json as ReportResult;
    expect(await requestOf(user, taskId)).toMatchObject({ status: "running", draft: "Olá, tu", turns: [{ draft: "Olá, tu" }] });
    expect((await requestOf(user, taskId)).message).toBeUndefined();

    await report(user, sessionId, { program: "local-model", machineId, turns: [{ ...open, answer: "Olá, tudo bem?" }] });
    expect(await requestOf(user, taskId)).toMatchObject({ status: "running", draft: "Olá, tudo bem?" });

    await report(user, sessionId, { program: "local-model", machineId, turns: [{ ...open, status: "completed", answer: "Olá, tudo bem? Como posso ajudar?" }] });
    const done = await requestOf(user, taskId);
    expect(done).toMatchObject({ status: "completed", message: "Olá, tudo bem? Como posso ajudar?" });
    expect(done.draft).toBeUndefined();
    expect(done.turns?.[0]?.draft).toBeUndefined();
  });

  test("a lista de threads diz o programa da conversa local", async () => {
    const user = newUser();
    const projectId = await createProject(user);
    const { taskId } = (await report(user, newSession(), { program: "opencode", projectId, turns: [turn()] })).json as ReportResult;

    const page = (await call("GET", "/api/threads", { headers: session(user) })).json as { items: { id: string; kind: string; local?: unknown }[] };
    const detail = (await call("GET", `/api/threads/${taskId}`, { headers: session(user) })).json as { local?: unknown; runs: { meta: { program?: string } }[] };

    expect(page.items).toEqual([expect.objectContaining({ id: taskId, kind: "local", local: { program: "opencode" } })]);
    expect(detail.local).toEqual({ program: "opencode" });
    expect(detail.runs[0]?.meta.program).toBe("opencode");
  });
});

describe("o relato é idempotente e não duplica turnos", () => {
  test("reenviar o mesmo relato devolve a mesma conversa, sem criar de novo e sem repetir o turno", async () => {
    const user = newUser();
    const { projectId, sessionId, taskId, first } = await openChat(user);

    const again = await report(user, sessionId, { projectId, turns: [first] });

    expect(again.status).toBe(200);
    expect(again.json).toEqual({ taskId, created: false, turns: [{ id: first.id, status: "running" }] });
    const request = await requestOf(user, taskId);
    expect(request.turns?.map((item) => item.id)).toEqual([first.id]);
    expect(await agents.conversations.list(user, { kind: "local" })).toHaveLength(1);
    expect(await agents.runs.list(user, { conversationId: taskId })).toHaveLength(1);
  });

  test("o turno que não vem no corpo não é apagado, e o turno novo se acrescenta depois do fechado", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "completed", answer: "Feito." }));
    const second = turn({ message: "Agora rode o lint" });

    await report(user, sessionId, { turns: [second] });

    const request = await requestOf(user, taskId);
    expect(request.turns?.map((item) => [item.id, item.status])).toEqual([[first.id, "completed"], [second.id, "running"]]);
    expect(request).toMatchObject({ status: "running", turnId: second.id });
    expect(request.situation).toBeUndefined();
  });

  test("um turno novo com outro ainda aberto fecha o anterior como interrompido", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);
    const second = turn({ message: "Esqueça isso e faça aquilo" });

    const result = await report(user, sessionId, { turns: [second] });

    expect((result.json as ReportResult).turns).toEqual([{ id: second.id, status: "running" }]);
    const request = await requestOf(user, taskId);
    expect(request.turns?.map((item) => [item.id, item.status])).toEqual([[first.id, "interrupted"], [second.id, "running"]]);
  });

  test("dois relatos do mesmo turno novo ao mesmo tempo: o que perdeu a corrida nao interrompe o turno que o outro abriu", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);
    const second = turn({ message: "Faça aquilo" });
    const chats = new AgentsStoreLocalChats(agents, { find: async () => ({}) as never });
    await chats.report({ userId: user, sessionId, report: { program: "claude", turns: [second] } as never });
    // O segundo relato leu a execucao antes de o primeiro grava-la: para ele, o turno ainda e novo.
    const find = agents.runs.findByExternalKey.bind(agents.runs);
    agents.runs.findByExternalKey = async (userId, kind, key) => (key === `claude:${second.id}` ? undefined : find(userId, kind, key));
    try {
      await chats.report({ userId: user, sessionId, report: { program: "claude", turns: [second] } as never });
    } finally {
      agents.runs.findByExternalKey = find;
    }

    const request = await requestOf(user, taskId);
    expect(request.turns?.map((item) => [item.id, item.status])).toEqual([[first.id, "interrupted"], [second.id, "running"]]);
  });

  test("dois turnos no mesmo corpo ficam na ordem do corpo, e o primeiro, ainda aberto, é o interrompido", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "completed" }));
    const second = turn({ message: "Segundo", status: "completed", answer: "Dois." });
    const third = turn({ message: "Terceiro" });

    const result = await report(user, sessionId, { turns: [first, second, third] });

    expect((result.json as ReportResult).turns).toEqual([
      { id: first.id, status: "completed" }, { id: second.id, status: "completed" }, { id: third.id, status: "running" },
    ]);
    expect((await requestOf(user, taskId)).turns?.map((item) => item.id)).toEqual([first.id, second.id, third.id]);
  });

  test("o mesmo id de turno em outra conversa do usuário é recusado (400), sem tocar na primeira", async () => {
    const user = newUser();
    const { taskId, first } = await openChat(user);
    const projectId = await createProject(user);

    const stolen = await report(user, newSession(), { projectId, turns: [first] });

    expect(stolen.status).toBe(400);
    expect((await requestOf(user, taskId)).turns?.map((item) => item.id)).toEqual([first.id]);
  });
});

describe("a mensagem do turno aberto acompanha o que o Claude Code juntou nele", () => {
  test("o turno aberto aceita a mensagem nova, até no relato que o fecha, e o título por código a segue", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ message: "Corrija o teste" }));
    expect((await requestOf(user, taskId)).title).toBe("Corrija o teste");

    await report(user, sessionId, { turns: [{ ...first, message: "Corrija o teste\ne rode o lint" }] });

    const open = await requestOf(user, taskId);
    expect(open.turns?.map((item) => item.text)).toEqual(["Corrija o teste\ne rode o lint"]);
    expect(open.title).toBe("Corrija o teste e rode o lint");

    await report(user, sessionId, { turns: [{ ...first, message: "Corrija o teste\ne rode o lint\ne o typecheck", status: "completed", answer: "Feito." }] });

    const closed = await requestOf(user, taskId);
    expect(closed.turns?.map((item) => item.text)).toEqual(["Corrija o teste\ne rode o lint\ne o typecheck"]);
    await report(user, sessionId, { title: "Teste e lint", turns: [{ ...first, status: "completed" }] });
    expect((await requestOf(user, taskId)).title).toBe("Teste e lint");
  });

  test("a mensagem de um turno fechado não muda", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ message: "Primeira", status: "completed" }));

    await report(user, sessionId, { turns: [{ ...first, message: "Outra coisa" }] });

    expect((await requestOf(user, taskId)).turns?.map((item) => item.text)).toEqual(["Primeira"]);
  });
});

describe("o status do turno segue a tabela de transições", () => {
  test("do aberto vai a esperando e volta a rodando, e a conversa acompanha", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "preparing" }));
    expect((await requestOf(user, taskId)).status).toBe("queued");

    for (const status of ["running", "waiting", "running"]) {
      const result = await report(user, sessionId, { turns: [{ ...first, status }] });
      expect((result.json as ReportResult).turns).toEqual([{ id: first.id, status }]);
      expect((await requestOf(user, taskId)).status).toBe(status);
    }
  });

  test("um turno aberto não volta a preparando", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);

    const result = await report(user, sessionId, { turns: [{ ...first, status: "preparing" }] });

    expect((result.json as ReportResult).turns).toEqual([{ id: first.id, status: "running" }]);
    expect((await requestOf(user, taskId)).status).toBe("running");
  });

  test("o turno que esperava e termina fecha de verdade (a fase final vai junto)", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "waiting" }));
    expect((await requestOf(user, taskId)).status).toBe("waiting");

    await report(user, sessionId, { turns: [{ ...first, status: "completed", answer: "Feito." }] });

    expect(await requestOf(user, taskId)).toMatchObject({ status: "completed", situation: "to_review", message: "Feito." });
  });

  test("o fim do turno grava resposta, rastro, modelo e uso, e a conversa concluída fica revisada (Pular revisão ligada)", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ startedAt: "2026-12-07T10:00:00.000Z" }));

    const done = await report(user, sessionId, {
      turns: [{
        ...first, status: "completed", answer: "Corrigi o teste e ele passa.", model: "claude-sonnet-5-5", effort: "high",
        usage: { inputTokens: 1200, outputTokens: 340, costUsd: 0.0123 },
        trace: [{ tool: "Edit", summary: "apps/desktop/tests/tst_bar.cpp" }, { tool: "Bash", summary: "bin/test" }],
        startedAt: "2026-12-07T10:00:00.000Z", finishedAt: "2026-12-07T10:00:42.000Z",
      }],
    });

    expect((done.json as ReportResult).turns).toEqual([{ id: first.id, status: "completed" }]);
    const request = await requestOf(user, taskId);
    expect(request).toMatchObject({ status: "completed", situation: "to_review", message: "Corrigi o teste e ele passa.", skipReview: false });
    const [view] = request.turns as TurnView[];
    expect(view).toMatchObject({
      id: first.id, route: "local", status: "completed", message: "Corrigi o teste e ele passa.", finishedAt: "2026-12-07T10:00:42.000Z",
      answeredBy: { provider: "anthropic", model: "claude-sonnet-5-5" },
      trace: { route: "local", status: "done" },
    });
    expect(view?.trace?.entries.filter((entry) => entry.kind === "tool").map((entry) => [entry.label, entry.summary])).toEqual([
      ["Usou Edit", "apps/desktop/tests/tst_bar.cpp"],
      ["Usou Bash", "bin/test"],
    ]);
    // O modelo de leitura (S19) escreve o uso na palavra do pedido: milhar com ponto, e o custo em dolar.
    expect(view?.trace?.fields).toEqual(expect.arrayContaining([
      { label: "Modelo", value: "claude-sonnet-5-5" }, { label: "Tokens de entrada", value: "1.200" },
      { label: "Tokens de saída", value: "340" }, { label: "Custo", value: "US$ 0,0123" },
    ]));
    expect(view?.steps.map((step) => step.agent)).toEqual(["Edit", "Bash"]);
    // O que o desktop relatou fica na execucao: a resposta, o rastro, o modelo, o esforco e o uso.
    const [run] = await agents.runs.list(user, { conversationId: taskId, kind: "local-chat-turn" });
    expect(run).toMatchObject({
      status: "succeeded", phase: "completed", externalKey: `claude:${first.id}`,
      payload: { message: first.message, answer: "Corrigi o teste e ele passa.", model: "claude-sonnet-5-5", effort: "high", usage: { inputTokens: 1200 } },
      result: { text: "Corrigi o teste e ele passa." },
    });
  });

  test("um relato atrasado não reabre um turno final, nem o troca por outro final", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);
    await report(user, sessionId, { turns: [{ ...first, status: "completed", answer: "Pronto." }] });

    const reopened = await report(user, sessionId, { turns: [{ ...first, status: "running" }] });
    const failedLate = await report(user, sessionId, { turns: [{ ...first, status: "failed", answer: "outra coisa" }] });

    expect(reopened.status).toBe(200);
    expect((reopened.json as ReportResult).turns).toEqual([{ id: first.id, status: "completed" }]);
    expect(failedLate.status).toBe(200);
    expect((failedLate.json as ReportResult).turns).toEqual([{ id: first.id, status: "completed" }]);
    const request = await requestOf(user, taskId);
    expect(request).toMatchObject({ status: "completed", situation: "to_review", message: "Pronto." });
    expect(request.turns).toHaveLength(1);
  });

  test("o fim que não é sucesso deixa a conversa para revisar mesmo com Pular revisão ligada; Esc deixa cancelado", async () => {
    const user = newUser();
    const failed = await openChat(user);
    const stopped = await openChat(user);

    await report(user, failed.sessionId, { turns: [{ ...failed.first, status: "failed", answer: "O build quebrou." }] });
    await report(user, stopped.sessionId, { turns: [{ ...stopped.first, status: "cancelled" }] });

    expect(await requestOf(user, failed.taskId)).toMatchObject({ status: "failed", situation: "to_review", message: "O build quebrou." });
    expect(await requestOf(user, stopped.taskId)).toMatchObject({ status: "cancelled", situation: "to_review" });
    expect((await requestOf(user, stopped.taskId)).turns?.[0]).toMatchObject({ status: "cancelled", errorCode: "cancelled" });
  });

  test("a conversa guardada continua guardada no fim do turno, até no que falha", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);
    const kept = await call("PUT", `/api/requests/${taskId}/skip-review`, { headers: session(user), body: { choice: "bookmarked" } });
    expect(kept.status).toBe(200);

    await report(user, sessionId, { turns: [{ ...first, status: "failed" }] });

    expect(await requestOf(user, taskId)).toMatchObject({ status: "failed", situation: "bookmarked" });
  });

  test("um turno que chega já final cria o turno e o fecha de uma vez; o turno novo reabre a conversa que terminou", async () => {
    const user = newUser();
    const direct = turn({ status: "completed", answer: "Resposta direta." });
    const { sessionId, taskId } = await openChat(user, direct);
    expect(await requestOf(user, taskId)).toMatchObject({ status: "completed", situation: "to_review" });

    await report(user, sessionId, { turns: [turn({ message: "Mais uma", status: "waiting" })] });

    const request = await requestOf(user, taskId);
    expect(request).toMatchObject({ status: "waiting" });
    expect(request.situation).toBeUndefined();
  });

  test("o turno novo apaga a escolha de situação da conversa fechada: o fim seguinte vale a regra das flags", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "completed" }));
    const chosen = await call("PUT", `/api/requests/${taskId}/skip-review`, { headers: session(user), body: { choice: "reviewed" } });
    expect(chosen.status).toBe(200);
    expect(await requestOf(user, taskId)).toMatchObject({ status: "completed", situation: "reviewed" });
    const second = turn({ message: "Outra" });

    await report(user, sessionId, { turns: [first, second] });
    await report(user, sessionId, { turns: [{ ...second, status: "failed" }] });

    expect(await requestOf(user, taskId)).toMatchObject({ status: "failed", situation: "to_review" });
  });
});

describe("o texto e o rastro saem sem segredos conhecidos", () => {
  test("a mensagem, a resposta, o rastro e o título perdem chaves e tokens, e o resto do texto fica", async () => {
    const user = newUser();
    const key = "bdk_AbCdEfGhIjKlMnOp123456";
    const openai = "sk-proj-AbCdEfGhIjKlMnOpQrSt1234";
    const github = "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
    const first = turn({
      message: `Use a chave ${key} para chamar a API, com Authorization: Bearer abcdef1234567890xyz`,
      status: "completed",
      answer: `Rodei com OPENAI_API_KEY=${openai} e ficou ok. Token ${github}`,
      trace: [{ tool: "Bash", summary: `curl -H "Authorization: Bearer abcdef1234567890xyz" -u user:pass --key ${key}` }],
    });
    const { taskId } = await openChat(user, first, { title: `Chat da chave ${key}` });

    const request = await requestOf(user, taskId);
    const stored = JSON.stringify(request);
    for (const secret of [key, openai, github, "abcdef1234567890xyz"]) expect(stored).not.toContain(secret);
    expect(request.turns?.[0]?.text).toBe("Use a chave *** para chamar a API, com Authorization: ***");
    expect(request.message).toBe("Rodei com OPENAI_API_KEY=*** e ficou ok. Token ***");
    expect(request.turns?.[0]?.trace?.entries.find((entry) => entry.kind === "tool")?.summary).toBe('curl -H "Authorization: ***" -u user:pass --key ***');
    expect(request.title).not.toContain(key);
    // E nem o armazenamento tem o segredo: a execucao e a conversa guardam o texto ja limpo.
    const rows = JSON.stringify([await agents.runs.list(user, { conversationId: taskId }), await agents.conversations.get(taskId, user)]);
    for (const secret of [key, openai, github, "abcdef1234567890xyz"]) expect(rows).not.toContain(secret);
  });
});

describe("o corpo e os campos têm tetos", () => {
  test.each([
    ["mais turnos que o teto", () => ({ turns: Array.from({ length: 9 }, () => turn()) })],
    ["mensagem acima do teto", () => ({ turns: [turn({ message: "a".repeat(20_001) })] })],
    ["resposta acima do teto", () => ({ turns: [turn({ status: "completed", answer: "a".repeat(60_001) })] })],
    ["rastro acima do teto", () => ({ turns: [turn({ status: "completed", trace: Array.from({ length: 201 }, () => ({ tool: "Bash" })) })] })],
    ["resumo do rastro acima do teto", () => ({ turns: [turn({ status: "completed", trace: [{ tool: "Bash", summary: "a".repeat(501) }] })] })],
    ["sem turnos", () => ({ turns: [] })],
    ["status fora do conjunto", () => ({ turns: [turn({ status: "queued" })] })],
    ["campo desconhecido, como um userId de outro", () => ({ userId: "outro", turns: [turn()] })],
  ])("%s é recusado (400)", async (_name, body) => {
    const user = newUser();
    const projectId = await createProject(user);

    const response = await report(user, newSession(), { projectId, ...body() });

    expect(response.status).toBe(400);
    expect(await agents.conversations.list(user)).toEqual([]);
  });

  test("a primeira chamada sem projeto e a sessão com caracteres inválidos são recusadas (400)", async () => {
    const user = newUser();

    expect((await report(user, newSession(), { turns: [turn()] })).status).toBe(400);
    expect((await report(user, "sessao%20com%20espaco", { turns: [turn()] })).status).toBe(400);
    expect(await agents.conversations.list(user)).toEqual([]);
  });

  test("o mesmo corpo no limite passa: mensagem de 20 mil caracteres, resposta de 60 mil e 200 itens de rastro", async () => {
    const user = newUser();
    const projectId = await createProject(user);
    const big = turn({
      message: "m".repeat(20_000), status: "completed", answer: "r".repeat(60_000),
      trace: Array.from({ length: 200 }, (_, index) => ({ tool: "Bash", summary: `passo ${index}` })),
    });

    const response = await report(user, newSession(), { projectId, turns: [big] });

    expect(response.status).toBe(200);
  });
});

describe("cada usuário só alcança as suas conversas", () => {
  test("a mesma sessão de outro usuário cria outra conversa, e quem não é dono recebe a resposta de um id que não existe", async () => {
    const owner = newUser();
    const stranger = newUser();
    const { sessionId, taskId } = await openChat(owner);
    const strangerProject = await createProject(stranger);

    const theirs = await report(stranger, sessionId, { projectId: strangerProject, turns: [turn()] });

    expect((theirs.json as ReportResult)).toMatchObject({ created: true });
    expect((theirs.json as ReportResult).taskId).not.toBe(taskId);
    const read = (id: string) => call("GET", `/api/requests/${id}`, { headers: session(stranger) });
    expect((await read(taskId)).status).toBe(404);
    expect((await read(taskId)).status).toBe((await read("01HZZZZZZZZZZZZZZZZZZZZZZZ")).status);
    expect((await requestOf(owner, taskId)).turns).toHaveLength(1);
  });

  test("o projeto de outro usuário responde 404, e nada é criado", async () => {
    const owner = newUser();
    const stranger = newUser();
    const ownerProject = await createProject(owner);

    const response = await report(stranger, newSession(), { projectId: ownerProject, turns: [turn()] });

    expect(response.status).toBe(404);
    expect(await agents.conversations.list(stranger)).toEqual([]);
    expect(await agents.runs.list(stranger)).toEqual([]);
  });
});

describe("a API não executa o turno local", () => {
  test("cancelar um turno local responde que não se aplica, e nenhum job é criado em nenhum momento", async () => {
    const user = newUser();
    const { taskId } = await openChat(user);

    const cancelled = await call("POST", `/api/requests/${taskId}/cancel`, { headers: session(user) });

    expect(cancelled.status).toBe(409);
    expect((cancelled.json as { error: string }).error).toMatch(/desktop/i);
    expect((await requestOf(user, taskId)).status).toBe("running");
    const runs = await agents.runs.list(user, { conversationId: taskId });
    expect(runs).toHaveLength(1);
    for (const run of runs) expect(await agents.jobs.forRun(run.id)).toBeUndefined();
    expect((await agents.runs.get((runs[0] as { id: string }).id))?.status).toBe("running");
  });

  test("uma mensagem das outras rotas com o id da conversa local abre outra conversa e não mexe na local", async () => {
    const user = newUser();
    const { taskId } = await openChat(user);

    const asked = await call("POST", "/api/requests", { headers: session(user), body: { userId: user, text: "oi", sessionId: taskId, clientMessageId: newTurnId() } });

    if (asked.status === 202) expect((asked.json as { requestId: string }).requestId).not.toBe(taskId);
    expect((await requestOf(user, taskId)).turns).toHaveLength(1);
  });
});

describe("o título curto do desktop", () => {
  test("troca o título por código uma vez, e depois o nome que ficou vale", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ message: "Corrija o teste do desktop" }));
    expect((await requestOf(user, taskId)).title).toBe("Corrija o teste do desktop");

    await report(user, sessionId, { title: "Teste do desktop", turns: [{ ...first, status: "completed" }] });
    await report(user, sessionId, { title: "Outro nome", turns: [{ ...first, status: "completed" }] });

    expect((await requestOf(user, taskId)).title).toBe("Teste do desktop");
  });

  test("o título que veio na primeira chamada é o nome da conversa, e um título seguinte não o troca", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn(), { title: "Nome do desktop" });

    await report(user, sessionId, { title: "Outro", turns: [first] });

    expect((await requestOf(user, taskId)).title).toBe("Nome do desktop");
  });
});

describe("o turno aberto sem sinal de vida vira interrompido", () => {
  /** O instante do ultimo sinal de vida do turno: o que a varredura do worker le (`updated_at`). */
  const lifeSign = async (userId: string, turnId: string): Promise<number> => {
    const run = await agents.runs.findByExternalKey(userId, "local-chat-turn", `claude:${turnId}`);
    expect(run).toBeDefined();
    return (run as { updatedAt: Date }).updatedAt.getTime();
  };
  const pause = () => new Promise((resolve) => setTimeout(resolve, 15));

  test("cada relato, até o que não muda nada, renova o sinal de vida do turno aberto", async () => {
    const user = newUser();
    const { sessionId, first } = await openChat(user);
    const before = await lifeSign(user, first.id);
    await pause();

    await report(user, sessionId, { turns: [first] });

    expect(await lifeSign(user, first.id)).toBeGreaterThan(before);
  });

  test("um relato só de turno fechado também renova o turno aberto da conversa", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "completed" }));
    const second = turn({ message: "Segunda" });
    await report(user, sessionId, { turns: [second] });
    const before = await lifeSign(user, second.id);
    await pause();

    await report(user, sessionId, { turns: [first] });

    expect(await lifeSign(user, second.id)).toBeGreaterThan(before);
    expect((await requestOf(user, taskId)).status).toBe("running");
  });

  test("o turno fechado pela varredura vai para revisar e um relato tardio não o reabre; o turno novo reabre a conversa", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "waiting" }));

    await sweepTurn(user, taskId);

    expect(await requestOf(user, taskId)).toMatchObject({ status: "interrupted", situation: "to_review" });
    expect((await requestOf(user, taskId)).turns?.[0]).toMatchObject({ id: first.id, status: "interrupted" });

    const late = await report(user, sessionId, { turns: [{ ...first, status: "running" }] });

    expect(late.status).toBe(200);
    expect((late.json as ReportResult).turns).toEqual([{ id: first.id, status: "interrupted" }]);
    expect((await requestOf(user, taskId)).status).toBe("interrupted");

    const next = turn({ message: "Voltei" });
    await report(user, sessionId, { turns: [next] });
    expect(await requestOf(user, taskId)).toMatchObject({ status: "running" });
  });

  test("o turno que já terminou não é tocado pelo relato tardio de interrupção", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "completed", answer: "Ok." }));

    const late = await report(user, sessionId, { turns: [{ ...first, status: "interrupted" }] });

    expect((late.json as ReportResult).turns).toEqual([{ id: first.id, status: "completed" }]);
    expect(await requestOf(user, taskId)).toMatchObject({ status: "completed", situation: "to_review" });
  });
});

describe("a leitura e a lista trazem a rota local", () => {
  test("o pedido na lista de pedidos diz local, com a sessão, e a conversa não é uma tarefa", async () => {
    const user = newUser();
    const { taskId, sessionId } = await openChat(user);

    const listed = (await call("GET", "/api/requests", { headers: session(user) })).json as { id: string; route: string; localSessionId?: string }[];

    expect(listed.find((request) => request.id === taskId)).toMatchObject({ route: "local", localSessionId: sessionId });
    const tracked = (await call("GET", "/api/tasks/tracked", { headers: session(user) })).json as { id: string }[];
    expect(tracked.find((card) => card.id === taskId)).toBeUndefined();
    const agenda = await call("GET", "/api/tasks/agenda?from=2020-01-01&to=2030-01-01", { headers: session(user) });
    expect(JSON.stringify(agenda.json)).not.toContain(taskId);
  });
});

describe("sem o agents.db a rota responde 503", () => {
  test("a API sem o banco dos agentes recusa o relato, sem criar nada no app.db", async () => {
    const own = await createSqliteTestContext();
    const bare = await createApiTestApp({
      API_DATABASE_PATH: own.path, API_HOST: "0.0.0.0",
    });
    try {
      const user = newUser();
      const created = await fetch(`${bare.url}/api/projects`, {
        method: "POST", headers: { ...session(user), "content-type": "application/json" }, body: JSON.stringify({ name: "P" }),
      });
      const { id } = (await created.json()) as { id: string };

      const response = await fetch(`${bare.url}/api/requests/local/${newSession()}`, {
        method: "PUT", headers: { ...session(user), "content-type": "application/json" }, body: JSON.stringify({ program: "claude", projectId: id, turns: [turn()] }),
      });

      expect(response.status).toBe(503);
    } finally {
      await bare.close();
      await own.stop();
    }
  });
});
