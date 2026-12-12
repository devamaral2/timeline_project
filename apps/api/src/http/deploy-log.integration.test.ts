import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * O log da etapa do deploy pelo Fastify, com SQLite de verdade (spec #249, ticket #253; storage em `agent_run_logs`
 * do `agents.db` desde a #354): o relator manda pedaços por deslocamento em bytes do arquivo de log, a API anexa so no
 * deslocamento certo, e a tela le a partir de um deslocamento.
 */

const GATEWAY_KEY = "deploy-log-gateway-key-32-bytes-ok";
let ctx: SqliteTestContext;
let app: ApiTestApp;
let agentsDir: string;

const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
});

const device = (userId: string, permissions = "deploy:report"): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-device-key-id": "device-key-1",
  "x-auth-permissions": permissions,
});

const newUser = () => `log-user-${randomUUID()}`;
const newRun = () => `run-${randomUUID()}`;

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

const step = (id: string, state: string, extra: Record<string, unknown> = {}) => ({
  id, name: id, state, light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0, ...extra,
});

const snapshot = (overrides: Record<string, unknown> = {}, steps = [step("unit", "running"), step("lint", "passed")]) => ({
  commit: "09a2a336f", message: "Merge pull request #248", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z",
  finishedAt: null, status: "running", conclusion: null,
  sessions: [{ id: "checks", title: "Verificações", steps }],
  ...overrides,
});

const report = (userId: string, runId: string, body: unknown) =>
  call("PUT", `/api/deploy-report/runs/${runId}`, { headers: device(userId), body });

const append = (userId: string, runId: string, stepId: string, body: unknown, headers = device(userId)) =>
  call("PUT", `/api/deploy-report/runs/${runId}/steps/${stepId}/log`, { headers, body });

const read = (userId: string, taskId: string, stepId: string, offset?: number | string, headers = session(userId)) =>
  call("GET", `/api/agent-runs/${taskId}/deploy/steps/${stepId}/log${offset === undefined ? "" : `?offset=${offset}`}`, { headers });

interface LogRead {
  chunks: { offset: number; bytes: number; text: string; receivedAt: string }[];
  nextOffset: number;
  cut: boolean;
  running: boolean;
}
const textOf = (body: unknown) => (body as LogRead).chunks.map((chunk) => chunk.text).join("");

/** Uma execucao em andamento, com a etapa `unit` rodando. */
async function startedRun() {
  const user = newUser();
  const runId = newRun();
  const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
  return { user, runId, taskId };
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  agentsDir = mkdtempSync(join(tmpdir(), "deploy-log-agents-"));
  openAgentsDatabase(join(agentsDir, "agents.sqlite")).close();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    AI_AUTOMATION: "off",
    AI_JOBS_POLL_MS: "60000",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
  }, { agentsDatabasePath: join(agentsDir, "agents.sqlite") });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(agentsDir, { recursive: true, force: true });
});

describe("o pedaço de log anexa só no deslocamento certo", () => {
  test("o primeiro pedaço começa em zero e responde o tamanho; o seguinte continua dali", async () => {
    const { user, runId } = await startedRun();

    const first = await append(user, runId, "unit", { offset: 0, bytes: 6, text: "um\ndoi" });
    const second = await append(user, runId, "unit", { offset: 6, bytes: 3, text: "s\n!" });

    expect(first).toEqual({ status: 200, json: { size: 6 } });
    expect(second).toEqual({ status: 200, json: { size: 9 } });
  });

  test("o pedaço repetido é ignorado e responde o tamanho atual, sem duplicar o texto", async () => {
    const { user, runId, taskId } = await startedRun();
    await append(user, runId, "unit", { offset: 0, bytes: 4, text: "abcd" });
    await append(user, runId, "unit", { offset: 4, bytes: 4, text: "efgh" });

    const again = await append(user, runId, "unit", { offset: 0, bytes: 4, text: "abcd" });

    expect(again).toEqual({ status: 200, json: { size: 8 } });
    expect(textOf((await read(user, taskId, "unit")).json)).toBe("abcdefgh");
  });

  test("com buraco responde 409 com o tamanho atual, para o relator reenviar dali, e nada é guardado", async () => {
    const { user, runId, taskId } = await startedRun();
    await append(user, runId, "unit", { offset: 0, bytes: 4, text: "abcd" });

    const gap = await append(user, runId, "unit", { offset: 10, bytes: 2, text: "zz" });

    expect(gap.status).toBe(409);
    expect(gap.json).toMatchObject({ size: 4 });
    expect(textOf((await read(user, taskId, "unit")).json)).toBe("abcd");
    expect(await append(user, runId, "unit", { offset: 4, bytes: 2, text: "ef" })).toEqual({ status: 200, json: { size: 6 } });
  });

  test("o deslocamento conta bytes do arquivo, não os do texto: a redação não desloca nada", async () => {
    const { user, runId, taskId } = await startedRun();

    // 32 bytes do arquivo viraram "***" depois da redação.
    expect(await append(user, runId, "unit", { offset: 0, bytes: 32, text: "chave ***\n" })).toEqual({ status: 200, json: { size: 32 } });
    expect(await append(user, runId, "unit", { offset: 32, bytes: 3, text: "ok\n" })).toEqual({ status: 200, json: { size: 35 } });

    const body = (await read(user, taskId, "unit")).json as LogRead;
    expect(body.nextOffset).toBe(35);
    expect(body.chunks.map((chunk) => [chunk.offset, chunk.bytes])).toEqual([[0, 32], [32, 3]]);
  });

  test("guarda o texto como veio, com acento e bytes de controle, e tira só o NUL", async () => {
    const { user, runId, taskId } = await startedRun();
    const text = "\u001b[31mfalhou\u001b[0m ação ✓ 🚀\n";

    await append(user, runId, "unit", { offset: 0, bytes: Buffer.byteLength(text), text });
    await append(user, runId, "unit", { offset: Buffer.byteLength(text), bytes: 3, text: "a\u0000b" });

    expect(textOf((await read(user, taskId, "unit")).json)).toBe(`${text}ab`);
  });

  test("a execução e a etapa precisam existir: os dois casos são 404, para o relator tentar de novo depois do instantâneo", async () => {
    const { user, runId } = await startedRun();

    expect((await append(user, newRun(), "unit", { offset: 0, bytes: 1, text: "a" })).status).toBe(404);
    expect((await append(user, runId, "nao-existe", { offset: 0, bytes: 1, text: "a" })).status).toBe(404);
    expect((await append(newUser(), runId, "unit", { offset: 0, bytes: 1, text: "a" })).status).toBe(404);
  });

  test("o pedaço inválido é 400: sem bytes, deslocamento negativo, campo a mais ou texto acima do teto do pedaço", async () => {
    const { user, runId } = await startedRun();

    for (const body of [
      { offset: 0, bytes: 0, text: "a" },
      { offset: -1, bytes: 1, text: "a" },
      { offset: 0, bytes: 1, text: "a", extra: true },
      { offset: 0, bytes: 1 },
      { offset: 0, bytes: 70_000, text: "a".repeat(64 * 1024 + 1) },
    ]) {
      expect((await append(user, runId, "unit", body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect((await append(user, runId, "unit", { offset: 0, bytes: 64 * 1024, text: "a".repeat(64 * 1024) })).status).toBe(200);
  });

  test("só a chave de deploy escreve: a sessão e a chave de transcrição são 403", async () => {
    const { user, runId } = await startedRun();
    const chunk = { offset: 0, bytes: 1, text: "a" };

    expect((await append(user, runId, "unit", chunk, session(user))).status).toBe(403);
    expect((await append(user, runId, "unit", chunk, device(user, "transcription:work"))).status).toBe(403);
    expect((await call("PUT", `/api/deploy-report/runs/${runId}/steps/unit/log`, { body: chunk })).status).toBe(401);
  });
});

describe("o instantâneo final só entra com o log completo", () => {
  const finalSnapshot = (logBytes: number, status = "completed") =>
    snapshot(
      { status, finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "fim" },
      [step("unit", "passed", { finishedAt: "2026-12-04T13:01:00.000Z", logBytes }), step("lint", "passed")],
    );

  test("responde 409 antes de o log chegar inteiro, não muda a tarefa, e aceita depois", async () => {
    const { user, runId, taskId } = await startedRun();
    await append(user, runId, "unit", { offset: 0, bytes: 4, text: "abcd" });

    const early = await report(user, runId, finalSnapshot(10));

    expect(early.status).toBe(409);
    const stillRunning = ((await call("GET", `/api/agent-runs/${taskId}`, { headers: session(user) })).json as { status: string }).status;
    expect(stillRunning).toBe("running");
    await append(user, runId, "unit", { offset: 4, bytes: 6, text: "efghij" });
    expect((await report(user, runId, finalSnapshot(10))).status).toBe(200);
    const done = ((await call("GET", `/api/agent-runs/${taskId}`, { headers: session(user) })).json as { status: string }).status;
    expect(done).toBe("succeeded");
  });

  test("vale também para a execução que falhou, e a etapa sem log declarado não pede nada", async () => {
    const { user, runId } = await startedRun();

    expect((await report(user, runId, finalSnapshot(1, "failed"))).status).toBe(409);
    expect((await report(user, runId, finalSnapshot(0, "failed"))).status).toBe(200);
  });

  test("o instantâneo em andamento passa mesmo declarando mais log do que chegou", async () => {
    const { user, runId } = await startedRun();

    const running = snapshot({}, [step("unit", "running", { logBytes: 500 }), step("lint", "passed")]);

    expect((await report(user, runId, running)).status).toBe(200);
  });

  test("a execução interrompida não espera pelo log: o pipeline que morreu não o completa", async () => {
    const { user, runId } = await startedRun();

    expect((await report(user, runId, finalSnapshot(500, "interrupted"))).status).toBe(200);
  });
});

describe("a leitura do log por deslocamento", () => {
  test("devolve só o novo, o próximo deslocamento e a hora de chegada de cada pedaço", async () => {
    const { user, runId, taskId } = await startedRun();
    await append(user, runId, "unit", { offset: 0, bytes: 4, text: "abcd" });
    await append(user, runId, "unit", { offset: 4, bytes: 4, text: "efgh" });

    const all = (await read(user, taskId, "unit", 0)).json as LogRead;
    const news = (await read(user, taskId, "unit", 4)).json as LogRead;
    const nothing = (await read(user, taskId, "unit", 8)).json as LogRead;

    expect(all.chunks.map((chunk) => chunk.text)).toEqual(["abcd", "efgh"]);
    expect(all.nextOffset).toBe(8);
    expect(all.chunks.every((chunk) => !Number.isNaN(Date.parse(chunk.receivedAt)))).toBe(true);
    expect(news.chunks.map((chunk) => chunk.text)).toEqual(["efgh"]);
    expect(news.nextOffset).toBe(8);
    expect(nothing).toMatchObject({ chunks: [], nextOffset: 8, cut: false });
  });

  test("sem deslocamento lê do começo, e etapa sem log ainda devolve vazio", async () => {
    const { user, runId, taskId } = await startedRun();
    await append(user, runId, "unit", { offset: 0, bytes: 2, text: "oi" });

    expect(textOf((await read(user, taskId, "unit")).json)).toBe("oi");
    expect((await read(user, taskId, "lint")).json).toMatchObject({ chunks: [], nextOffset: 0, cut: false, running: false });
  });

  test("diz se a etapa ainda roda: só enquanto a execução e a etapa rodam", async () => {
    const { user, runId, taskId } = await startedRun();
    expect(((await read(user, taskId, "unit")).json as LogRead).running).toBe(true);

    const done = snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "fim" }, [
      step("unit", "passed", { finishedAt: "2026-12-04T13:01:00.000Z" }),
      step("lint", "passed"),
    ]);
    await report(user, runId, done);

    expect(((await read(user, taskId, "unit")).json as LogRead).running).toBe(false);
  });

  test("o log de uma etapa de outra execução do mesmo dono não aparece nesta", async () => {
    const { user, runId, taskId } = await startedRun();
    const other = (await report(user, newRun(), snapshot())).json as { taskId: string };
    await append(user, runId, "unit", { offset: 0, bytes: 3, text: "abc" });

    expect(textOf((await read(user, other.taskId, "unit")).json)).toBe("");
    expect(textOf((await read(user, taskId, "unit")).json)).toBe("abc");
  });

  test("outro usuário recebe a mesma resposta da leitura de execução de outro usuário (404)", async () => {
    const { taskId } = await startedRun();
    const other = newUser();

    const runRead = await call("GET", `/api/agent-runs/${taskId}`, { headers: session(other) });
    const logRead = await read(other, taskId, "unit");

    expect(runRead.status).toBe(404);
    expect(logRead.status).toBe(404);
  });

  test("execução inexistente, que não é de deploy ou etapa desconhecida: 404; deslocamento inválido: 400", async () => {
    const { user, taskId } = await startedRun();
    const plain = await app.runtime.agents?.recordRun({ userId: user, kind: "save-content", externalKey: "k" });

    expect((await read(user, "nao-existe", "unit")).status).toBe(404);
    expect((await read(user, plain?.run.id ?? "", "unit")).status).toBe(404);
    expect((await read(user, taskId, "nao-existe")).status).toBe(404);
    for (const offset of ["-1", "abc", "1.5"]) expect((await read(user, taskId, "unit", offset)).status, offset).toBe(400);
  });

  test("a chave de dispositivo não lê o log", async () => {
    const { user, taskId } = await startedRun();

    expect((await read(user, taskId, "unit", 0, device(user))).status).toBe(403);
  });
});

describe("o teto de tamanho do log (1 MiB por etapa)", () => {
  test("um log maior que o teto guarda o começo e o fim, marca o corte, e o tamanho segue contando tudo", async () => {
    const { user, runId, taskId } = await startedRun();
    const line = (index: number) => `linha ${String(index).padStart(6, "0")} ${"x".repeat(40)}\n`;
    const lineBytes = Buffer.byteLength(line(0));
    const perChunk = Math.floor((48 * 1024) / lineBytes);
    const total = Math.ceil((1024 * 1024 * 1.4) / lineBytes);

    let sent = 0;
    for (let index = 0; index < total; index += perChunk) {
      const text = Array.from({ length: Math.min(perChunk, total - index) }, (_, k) => line(index + k)).join("");
      const bytes = Buffer.byteLength(text);
      expect((await append(user, runId, "unit", { offset: sent, bytes, text })).status).toBe(200);
      sent += bytes;
    }

    const body = (await read(user, taskId, "unit", 0)).json as LogRead;
    expect(body.cut).toBe(true);
    expect(body.nextOffset).toBe(sent);
    expect(body.chunks[0]?.offset).toBe(0);
    const last = body.chunks.at(-1);
    expect(last && last.offset + last.bytes).toBe(sent);
    expect(body.chunks.reduce((sum, chunk) => sum + Buffer.byteLength(chunk.text), 0)).toBeLessThanOrEqual(1024 * 1024);
    const starts = body.chunks.map((chunk) => chunk.offset);
    expect(starts.some((start, index) => index > 0 && start !== (body.chunks[index - 1] as { offset: number; bytes: number }).offset + (body.chunks[index - 1] as { bytes: number }).bytes)).toBe(true);
    // O fim chega inteiro e o começo também.
    expect(textOf(body)).toContain(line(0));
    expect(textOf(body)).toContain(line(total - 1));
    expect(textOf(body).includes(line(Math.floor(total * 0.15)))).toBe(false);
  }, 60_000);
});
