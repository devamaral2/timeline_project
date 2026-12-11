import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { LOCAL_CHAT_STALE_AFTER_MS, SweepLocalChatsUseCase } from "../api-core/local-chat/local-chat-lifecycle";
import { SqliteLocalChats } from "../infrastructure/persistence/local-chat/sqlite-local-chats";
import { createSqliteTestContext, type SqliteTestContext } from "../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * O relato do chat local do desktop pelo Fastify, com SQLite de verdade (spec #282, ticket #284): a conversa com o
 * Claude Code da maquina da pessoa vira uma tarefa `chat` de rota `local`, relatada por *upsert* pela identidade da
 * sessao. A API nao executa nada nessa rota: sem job, sem worker, sem fila.
 */

const GATEWAY_KEY = "local-chat-gateway-key-32-bytes!!";
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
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

const report = (userId: string, sessionId: string, body: unknown) =>
  call("PUT", `/api/requests/local/${sessionId}`, { headers: session(userId), body });

interface ReportResult {
  taskId: string;
  created: boolean;
  turns: { id: string; status: string }[];
}

interface TurnView {
  id: string; route: string; status: string; text: string; message?: string; finishedAt?: string; errorCode?: string;
  trace?: { route: string; status: string; fields: { label: string; value: string }[]; entries: { kind: string; label: string; summary?: string; source?: string }[] };
  steps: { label: string; agent: string }[];
  answeredBy?: { provider: string; model?: string };
}

interface RequestView {
  id: string; kind: string; route: string; status: string; title: string; situation?: string; localSessionId?: string;
  project: { id: string; name: string }; turns?: TurnView[]; message?: string; skipReview?: boolean;
}

const requestOf = async (userId: string, taskId: string): Promise<RequestView> => {
  const response = await call("GET", `/api/requests/${taskId}`, { headers: session(userId) });
  expect(response.status).toBe(200);
  return response.json as RequestView;
};

interface TaskView {
  id: string; kind: string; actor: string; status: string; situation?: string; name: string; local?: true; hermes?: true;
  project: { id: string }; finishedAt?: string;
}

const taskOf = async (userId: string, taskId: string): Promise<TaskView> =>
  (await call("GET", `/api/tasks/${taskId}`, { headers: session(userId) })).json as TaskView;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    AI_AUTOMATION: "off",
    AI_JOBS_POLL_MS: "60000",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
    OPENCODE_GO_API_KEY: "",
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

describe("a conversa local nasce e se atualiza pelo relato", () => {
  test("a primeira chamada cria a tarefa de chat de rota local no projeto informado, com título pela primeira mensagem", async () => {
    const user = newUser();
    const projectId = await createProject(user, "Candeia");
    const sessionId = newSession();
    const first = turn({ message: "Por favor, corrija o teste do desktop" });

    const created = await report(user, sessionId, { projectId, turns: [first] });

    expect(created.status).toBe(200);
    const result = created.json as ReportResult;
    expect(result).toMatchObject({ created: true, turns: [{ id: first.id, status: "running" }] });
    const task = await taskOf(user, result.taskId);
    expect(task).toMatchObject({ kind: "chat", actor: "agent", status: "running", name: "Corrija o teste do desktop", local: true, project: { id: projectId } });
    expect(task.hermes).toBeUndefined();
    const request = await requestOf(user, result.taskId);
    expect(request).toMatchObject({
      kind: "chat", route: "local", status: "running", localSessionId: sessionId, project: { id: projectId, name: "Candeia" },
      turns: [{ id: first.id, route: "local", status: "running", text: "Por favor, corrija o teste do desktop" }],
    });
  });
});

const openChat = async (userId: string, first = turn(), extra: Record<string, unknown> = {}) => {
  const projectId = await createProject(userId);
  const sessionId = newSession();
  const created = (await report(userId, sessionId, { projectId, turns: [first], ...extra })).json as ReportResult;
  return { projectId, sessionId, taskId: created.taskId, first };
};

describe("o relato é idempotente e não duplica turnos", () => {
  test("reenviar o mesmo relato devolve a mesma tarefa, sem criar de novo e sem repetir o turno", async () => {
    const user = newUser();
    const { projectId, sessionId, taskId, first } = await openChat(user);

    const again = await report(user, sessionId, { projectId, turns: [first] });

    expect(again.status).toBe(200);
    expect(again.json).toEqual({ taskId, created: false, turns: [{ id: first.id, status: "running" }] });
    const request = await requestOf(user, taskId);
    expect(request.turns?.map((item) => item.id)).toEqual([first.id]);
    const tracked = (await call("GET", "/api/tasks/tracked", { headers: session(user) })).json as { id: string; kind: string }[];
    expect(tracked.filter((card) => card.kind === "chat")).toHaveLength(1);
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
});

describe("a mensagem do turno aberto acompanha o que o Claude Code juntou nele", () => {
  test("o turno aberto aceita a mensagem nova, até no relato que o fecha, e o título por código a segue", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ message: "Corrija o teste" }));

    await report(user, sessionId, { turns: [{ ...first, message: "Corrija o teste\ne rode o lint" }] });

    const open = await requestOf(user, taskId);
    expect(open.turns?.map((item) => item.text)).toEqual(["Corrija o teste\ne rode o lint"]);

    await report(user, sessionId, { turns: [{ ...first, message: "Corrija o teste\ne rode o lint\ne o typecheck", status: "completed", answer: "Feito." }] });

    const closed = await requestOf(user, taskId);
    expect(closed.turns?.map((item) => item.text)).toEqual(["Corrija o teste\ne rode o lint\ne o typecheck"]);
    await report(user, sessionId, { title: "Teste e lint", turns: [{ ...first, status: "completed" }] });
    expect((await taskOf(user, taskId)).name).toBe("Teste e lint");
  });

  test("a mensagem de um turno fechado não muda", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ message: "Primeira", status: "completed" }));

    await report(user, sessionId, { turns: [{ ...first, message: "Outra coisa" }] });

    expect((await requestOf(user, taskId)).turns?.map((item) => item.text)).toEqual(["Primeira"]);
  });
});

describe("o status do turno segue a tabela de transições", () => {
  test("do aberto vai a esperando e volta a rodando, e a tarefa acompanha", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "preparing" }));

    for (const status of ["running", "waiting", "running"]) {
      const result = await report(user, sessionId, { turns: [{ ...first, status }] });
      expect((result.json as ReportResult).turns).toEqual([{ id: first.id, status }]);
      expect((await taskOf(user, taskId)).status).toBe(status);
    }
  });

  test("um turno aberto não volta a preparando", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);

    const result = await report(user, sessionId, { turns: [{ ...first, status: "preparing" }] });

    expect((result.json as ReportResult).turns).toEqual([{ id: first.id, status: "running" }]);
    expect((await taskOf(user, taskId)).status).toBe("running");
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
    const task = await taskOf(user, taskId);
    expect(task).toMatchObject({ status: "completed", situation: "reviewed", finishedAt: "2026-12-07T10:00:42.000Z" });
    const request = await requestOf(user, taskId);
    expect(request).toMatchObject({ status: "completed", message: "Corrigi o teste e ele passa.", skipReview: true });
    const [view] = request.turns as TurnView[];
    expect(view).toMatchObject({
      id: first.id, route: "local", status: "completed", message: "Corrigi o teste e ele passa.",
      answeredBy: { provider: "anthropic", model: "claude-sonnet-5-5" },
      trace: { route: "local", status: "done" },
    });
    expect(view?.trace?.entries.map((entry) => [entry.kind, entry.label, entry.summary])).toEqual([
      ["tool", "Edit", "apps/desktop/tests/tst_bar.cpp"],
      ["tool", "Bash", "bin/test"],
    ]);
    expect(view?.trace?.fields).toEqual([
      { label: "Modelo", value: "claude-sonnet-5-5" }, { label: "Esforço", value: "high" },
      { label: "Tokens de entrada", value: "1200" }, { label: "Tokens de saída", value: "340" }, { label: "Custo (USD)", value: "0.0123" },
    ]);
    expect(view?.steps.map((step) => step.label)).toEqual(["Edit", "Bash"]);
  });

  test("um relato atrasado não reabre um turno final, nem o troca por outro final", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);
    await report(user, sessionId, { turns: [{ ...first, status: "completed", answer: "Pronto." }] });

    const reopened = await report(user, sessionId, { turns: [{ ...first, status: "running" }] });
    const failedLate = await report(user, sessionId, { turns: [{ ...first, status: "failed", answer: "outra coisa" }] });

    expect((reopened.json as ReportResult).turns).toEqual([{ id: first.id, status: "completed" }]);
    expect((failedLate.json as ReportResult).turns).toEqual([{ id: first.id, status: "completed" }]);
    const request = await requestOf(user, taskId);
    expect(request).toMatchObject({ status: "completed", situation: "reviewed", message: "Pronto." });
    expect(request.turns).toHaveLength(1);
  });

  test("o fim que não é sucesso deixa a conversa para revisar mesmo com Pular revisão ligada; Esc deixa cancelado", async () => {
    const user = newUser();
    const failed = await openChat(user);
    const stopped = await openChat(user);

    await report(user, failed.sessionId, { turns: [{ ...failed.first, status: "failed", answer: "O build quebrou." }] });
    await report(user, stopped.sessionId, { turns: [{ ...stopped.first, status: "cancelled" }] });

    expect(await taskOf(user, failed.taskId)).toMatchObject({ status: "failed", situation: "to_review" });
    expect(await taskOf(user, stopped.taskId)).toMatchObject({ status: "cancelled", situation: "to_review" });
    expect((await requestOf(user, stopped.taskId)).turns?.[0]).toMatchObject({ status: "cancelled", errorCode: "cancelled" });
  });

  test("a conversa guardada continua guardada no fim do turno, até no que falha", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);
    const kept = await call("PUT", `/api/requests/${taskId}/skip-review`, { headers: session(user), body: { choice: "bookmarked" } });
    expect(kept.status).toBe(200);

    await report(user, sessionId, { turns: [{ ...first, status: "failed" }] });

    expect(await taskOf(user, taskId)).toMatchObject({ status: "failed", situation: "bookmarked" });
  });

  test("um turno que chega já final cria o turno e o fecha de uma vez; o turno novo reabre a conversa que terminou", async () => {
    const user = newUser();
    const direct = turn({ status: "completed", answer: "Resposta direta." });
    const { sessionId, taskId } = await openChat(user, direct);
    expect(await taskOf(user, taskId)).toMatchObject({ status: "completed", situation: "reviewed" });

    await report(user, sessionId, { turns: [turn({ message: "Mais uma", status: "waiting" })] });

    const task = await taskOf(user, taskId);
    expect(task).toMatchObject({ status: "waiting" });
    expect(task.situation).toBeUndefined();
    expect(task.finishedAt).toBeUndefined();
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
    expect(request.turns?.[0]?.trace?.entries[0]?.summary).toBe('curl -H "Authorization: ***" -u user:pass --key ***');
    expect((await taskOf(user, taskId)).name).not.toContain(key);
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
  });

  test("a primeira chamada sem projeto e a sessão com caracteres inválidos são recusadas (400)", async () => {
    const user = newUser();

    expect((await report(user, newSession(), { turns: [turn()] })).status).toBe(400);
    expect((await report(user, "sessao%20com%20espaco", { turns: [turn()] })).status).toBe(400);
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
  test("a mesma sessão de outro usuário cria outra tarefa, e quem não é dono recebe a resposta das outras rotas", async () => {
    const owner = newUser();
    const stranger = newUser();
    const { sessionId, taskId } = await openChat(owner);
    const strangerProject = await createProject(stranger);

    const theirs = await report(stranger, sessionId, { projectId: strangerProject, turns: [turn()] });

    expect((theirs.json as ReportResult)).toMatchObject({ created: true });
    expect((theirs.json as ReportResult).taskId).not.toBe(taskId);
    const human = (await call("POST", "/api/tasks", { headers: session(owner), body: { name: "Tarefa do dono" } })).json as { taskId: string };
    const readOther = (id: string, route: "tasks" | "requests") => call("GET", `/api/${route}/${id}`, { headers: session(stranger) });
    expect((await readOther(taskId, "tasks")).status).toBe((await readOther(human.taskId, "tasks")).status);
    expect([403, 404]).toContain((await readOther(taskId, "tasks")).status);
    expect((await readOther(taskId, "requests")).status).toBe((await readOther("01HZZZZZZZZZZZZZZZZZZZZZZZ", "requests")).status);
    expect((await requestOf(owner, taskId)).turns).toHaveLength(1);
  });

  test("o projeto de outro usuário responde 404, e nada é criado", async () => {
    const owner = newUser();
    const stranger = newUser();
    const ownerProject = await createProject(owner);

    const response = await report(stranger, newSession(), { projectId: ownerProject, turns: [turn()] });

    expect(response.status).toBe(404);
    const tracked = (await call("GET", "/api/tasks/tracked", { headers: session(stranger) })).json as { kind: string }[];
    expect(tracked.filter((card) => card.kind === "chat")).toEqual([]);
  });
});

describe("a API não executa o turno local", () => {
  test("cancelar um turno local responde que não se aplica, e nenhum job é criado em nenhum momento", async () => {
    const user = newUser();
    const { taskId } = await openChat(user);

    const cancelled = await call("POST", `/api/requests/${taskId}/cancel`, { headers: session(user) });

    expect(cancelled.status).toBe(409);
    expect((cancelled.json as { error: string }).error).toMatch(/desktop/i);
    expect(await taskOf(user, taskId)).toMatchObject({ status: "running" });
    const jobs = await ctx.query<{ n: number }>("SELECT count(*) AS n FROM jobs WHERE task_id = $1 OR payload LIKE $2", [taskId, `%${taskId}%`]);
    expect(Number(jobs.rows[0]?.n)).toBe(0);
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
    expect((await taskOf(user, taskId)).name).toBe("Corrija o teste do desktop");

    await report(user, sessionId, { title: "Teste do desktop", turns: [{ ...first, status: "completed" }] });
    await report(user, sessionId, { title: "Outro nome", turns: [{ ...first, status: "completed" }] });

    expect((await taskOf(user, taskId)).name).toBe("Teste do desktop");
  });
});

describe("o turno aberto sem sinal de vida vira interrompido", () => {
  const sweeper = () => new SweepLocalChatsUseCase(new SqliteLocalChats(ctx.db), () => new Date(Date.now() + LOCAL_CHAT_STALE_AFTER_MS + 60_000));
  const sweepNow = () => new SweepLocalChatsUseCase(new SqliteLocalChats(ctx.db), () => new Date());

  test("o relato recente mantém o turno vivo, e o batimento renova o prazo", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user);

    await sweepNow().execute();
    expect((await taskOf(user, taskId)).status).toBe("running");

    await report(user, sessionId, { turns: [first] });
    expect((await taskOf(user, taskId)).status).toBe("running");
  });

  test("sem relato pelo prazo a API fecha o turno como interrompido, a conversa vai para revisar e um relato tardio não o reabre", async () => {
    const user = newUser();
    const { sessionId, taskId, first } = await openChat(user, turn({ status: "waiting" }));

    const { interrupted } = await sweeper().execute();

    expect(interrupted).toBeGreaterThanOrEqual(1);
    expect(await taskOf(user, taskId)).toMatchObject({ status: "interrupted", situation: "to_review" });
    expect((await requestOf(user, taskId)).turns?.[0]).toMatchObject({ id: first.id, status: "interrupted" });

    const late = await report(user, sessionId, { turns: [{ ...first, status: "running" }] });

    expect(late.status).toBe(200);
    expect((late.json as ReportResult).turns).toEqual([{ id: first.id, status: "interrupted" }]);
    expect((await taskOf(user, taskId)).status).toBe("interrupted");

    const next = turn({ message: "Voltei" });
    await report(user, sessionId, { turns: [next] });
    expect(await taskOf(user, taskId)).toMatchObject({ status: "running" });
  });

  test("o turno que já terminou não é tocado pela varredura", async () => {
    const user = newUser();
    const { taskId } = await openChat(user, turn({ status: "completed", answer: "Ok." }));

    await sweeper().execute();

    expect(await taskOf(user, taskId)).toMatchObject({ status: "completed", situation: "reviewed" });
  });
});

describe("a leitura e a lista trazem a rota local", () => {
  test("o cartão da lista e o pedido na lista de pedidos dizem local, e a conversa do Hermes não", async () => {
    const user = newUser();
    const { taskId } = await openChat(user);

    const tracked = (await call("GET", "/api/tasks/tracked", { headers: session(user) })).json as { id: string; local?: true; hermes?: true }[];
    const listed = (await call("GET", "/api/requests", { headers: session(user) })).json as { id: string; route: string }[];

    expect(tracked.find((card) => card.id === taskId)).toMatchObject({ local: true });
    expect(tracked.find((card) => card.id === taskId)?.hermes).toBeUndefined();
    expect(listed.find((request) => request.id === taskId)?.route).toBe("local");
  });
});
