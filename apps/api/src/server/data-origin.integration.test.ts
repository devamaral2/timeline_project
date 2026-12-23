import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, type TestIdentity } from "../testing/auth-badges";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * De onde veio o conteudo (ADR 0082) sobre a API montada como em producao. Quem escreve e o cracha e a execucao dele no
 * `agents.db`: nada no corpo do pedido escolhe a classe.
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let agents: AgentsStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "data-origin-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsDatabasePath).close();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { agentsDatabasePath });
  agents = new AgentsStore(openAgentsDatabase(agentsDatabasePath), {});
}, 120_000);

afterAll(async () => {
  await app?.close();
  agents?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const PERSON = "pessoa-da-origem";

type Who = Omit<TestIdentity, "userId"> & { userId?: string };

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, who: Who = {}): Promise<T> {
  const { userId = PERSON, ...extras } = who;
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(userId, extras), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** O pedido com o token de uma execucao nova desta pessoa. */
async function runToken(userId = PERSON): Promise<Who & { runId: string }> {
  const { run } = await agents.enqueueRun({ userId, kind: "general-agent", payload: {} });
  return { userId, credential: "run-token", runId: run.id };
}

const task = (extra: object = {}) => ({ name: "Ler o contrato", description: "o que ficou combinado", ...extra });
const originOfTask = async (taskId: string, who?: Who) => (await call<{ origin: string }>("GET", `/api/tasks/${taskId}`, undefined, who)).origin;

describe("a classe do que a API grava", () => {
  it("a pessoa grava 'person'; a execucao que nao leu nada de fora, 'model'", async () => {
    const mine = await call<{ taskId: string }>("POST", "/api/tasks", task());
    const fromRun = await call<{ taskId: string }>("POST", "/api/tasks", task(), await runToken());

    expect(await originOfTask(mine.taskId)).toBe("person");
    expect(await originOfTask(fromRun.taskId)).toBe("model");
  });

  it("a execucao que leu de fora grava 'tool', e o corpo nao tem campo para mudar isso", async () => {
    const run = await runToken();
    await agents.runs.markOutsideRead(run.runId);

    await expect(call("POST", "/api/tasks", task({ origin: "person" }), run)).rejects.toThrow("400");
    const { taskId } = await call<{ taskId: string }>("POST", "/api/tasks", task(), run);

    expect(await originOfTask(taskId)).toBe("tool");
  });

  it("a chave de acesso, sem execucao nossa, grava 'tool', e um token de execucao desconhecida ou de outra pessoa tambem", async () => {
    const other = await runToken("outra-pessoa");
    const keyed = await call<{ taskId: string }>("POST", "/api/tasks", task(), { credential: "access-key" });
    const unknown = await call<{ taskId: string }>("POST", "/api/tasks", task(), { credential: "run-token", runId: "nao-existe" });
    const borrowed = await call<{ taskId: string }>("POST", "/api/tasks", task(), { credential: "run-token", runId: other.runId });

    for (const { taskId } of [keyed, unknown, borrowed]) expect(await originOfTask(taskId)).toBe("tool");
  });

  it("a edicao por agente nunca melhora a classe, e so o texto escrito pela pessoa a devolve a 'person'", async () => {
    const { taskId } = await call<{ taskId: string }>("POST", "/api/tasks", task(), { credential: "access-key" });
    const revision = async () => (await call<{ revision: number }>("GET", `/api/tasks/${taskId}`)).revision;
    const patch = async (body: object, who?: Who) =>
      call("PATCH", `/api/tasks/${taskId}`, { ...body, expectedRevision: await revision() }, who);

    await patch({ description: "reescrito por uma execucao limpa" }, await runToken());
    expect(await originOfTask(taskId)).toBe("tool");
    // Mover a data e reenviar o mesmo texto nao e escrever o conteudo.
    await patch({ startedAt: "2026-12-20T10:00:00.000Z", description: "reescrito por uma execucao limpa" });
    expect(await originOfTask(taskId)).toBe("tool");
    await patch({ description: "agora com as minhas palavras" });
    expect(await originOfTask(taskId)).toBe("person");
    await patch({ description: "e a execucao mexe de novo" }, await runToken());
    expect(await originOfTask(taskId)).toBe("model");
  });

  it("artefato e serie guardam a classe do mesmo jeito", async () => {
    const run = await runToken();
    await agents.runs.markOutsideRead(run.runId);
    const { artifactId } = await call<{ artifactId: string }>("POST", "/api/artifacts", { type: "text", name: "Pagina", data: { body: "texto" } }, run);
    const { recurrenceId } = await call<{ recurrenceId: string }>(
      "POST",
      "/api/recurrences",
      { frequency: "daily", interval: 1, startsOn: "2027-01-04", timeOfDay: "09:00", timeZone: "America/Sao_Paulo", template: task() },
      await runToken(),
    );

    expect((await call<{ origin: string }>("GET", `/api/artifacts/${artifactId}`)).origin).toBe("tool");
    expect((await call<{ origin: string }>("GET", `/api/recurrences/${recurrenceId}`)).origin).toBe("model");
  });

  it("a execucao que rele um registro 'tool' pela API passa a 'tool'", async () => {
    const { artifactId } = await call<{ artifactId: string }>(
      "POST",
      "/api/artifacts",
      { type: "text", name: "De fora", data: { body: "texto de fora" } },
      { credential: "access-key" },
    );
    const run = await runToken();

    await call("GET", "/api/projects", undefined, run);
    expect(await agents.runs.originOf(run.runId)).toBe("model");

    await call("GET", `/api/artifacts/${artifactId}`, undefined, run);
    expect(await agents.runs.originOf(run.runId)).toBe("tool");
    const { taskId } = await call<{ taskId: string }>("POST", "/api/tasks", task(), run);
    expect(await originOfTask(taskId)).toBe("tool");
  });

  it("a tarefa agendada guarda a classe de quem escreveu a instrucao", async () => {
    const scheduled = async (who?: Who) => {
      const { taskId } = await call<{ taskId: string }>(
        "POST",
        "/api/requests/scheduled",
        { name: "Resumo", description: "resumir o dia", schedule: { mode: "repeat", date: "2027-01-04", time: "09:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo" } },
        who,
      );
      return (await call<{ origin: string }>("GET", `/api/requests/scheduled/${taskId}`)).origin;
    };
    const tainted = await runToken();
    await agents.runs.markOutsideRead(tainted.runId);

    expect(await scheduled()).toBe("person");
    expect(await scheduled(await runToken())).toBe("model");
    expect(await scheduled(tainted)).toBe("tool");
  });
});
