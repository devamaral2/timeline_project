import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAgentsContext } from "..";
import type { FreeUsageOptions } from "../free-usage/free-run";

/**
 * O disparo agendado do administrador (spec #436, ticket #492): nao ha pedido nem identidade, entao o worker pergunta ao auth,
 * a cada disparo, se a pessoa e administradora. Sim: o disparo e do administrador, sem vaga e sem limite. Nao, falha da pergunta
 * ou sem caminho para o auth: regra comum, com a vaga do total dela.
 */
let app: SqliteTestContext;
let dir: string;
let store: AgentsStore;
const stores: AgentsStore[] = [];
const logger = { warn: () => undefined, error: () => undefined };
const MODEL = "~deepseek/deepseek-flash-latest";

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  dir = mkdtempSync(join(tmpdir(), "worker-scheduled-admin-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  store = new AgentsStore(openUpToDateAgentsDatabase(path));
  stores.push(store);
  await store.providerCatalog.publish([]);
});
afterEach(() => {
  for (const each of stores.splice(0)) each.database.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Uma varredura de verdade, so a das tarefas agendadas: nenhum job de execucao e pego. */
async function sweep(freeUsage: FreeUsageOptions): Promise<void> {
  const context = createAgentsContext({ store, appDatabase: app.database, logger, scheduled: { sweepMs: 3_600_000 }, freeUsage });
  const feature = context.features.find((item) => item.name === "scheduled-tasks");
  if (!feature) throw new Error("a varredura das tarefas agendadas nao esta no contexto");
  await feature.start();
  await feature.stop();
}

const due = (name: string, userId = "u1") =>
  store.schedules.create({ userId, agent: { name, config: { instruction: "resuma o dia" } }, projectId: undefined, schedule: {}, nextRunAt: new Date("2020-01-01T00:00:00Z") });

/** As origens de credencial dos disparos da pessoa, na ordem em que nasceram. */
async function credentials(userId = "u1"): Promise<(string | undefined)[]> {
  const runs = (await store.runs.list(userId, {})).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return Promise.all(runs.map(async (run) => (await store.usage.get(run.id))?.credential));
}

describe("o worker pergunta ao auth a cada disparo", () => {
  it("o administrador dispara sem vaga, mesmo com o total da pessoa comum esgotado", async () => {
    await store.enqueueRun({ userId: "u1", kind: "chat-turn", usage: { credential: "free", provider: "openrouter", model: MODEL, limit: 1 } });
    const asked: string[] = [];
    await due("resumo");

    await sweep({ settings: { model: MODEL, limit: 1 }, isAdmin: async (userId) => (asked.push(userId), true) });

    const [task] = await store.runs.list("u1", { kind: "scheduled-run" });
    expect(await store.usage.get(task?.id ?? "")).toMatchObject({ credential: "admin", model: MODEL, kind: "scheduled-run" });
    expect(task?.status).not.toBe("failed");
    expect(await store.usage.freeUsed("u1")).toBe(1);
    expect(asked).toEqual(["u1"]);
  });

  it("quem deixa de ser administrador perde o acesso no disparo seguinte", async () => {
    let admin = true;
    const freeUsage: FreeUsageOptions = { settings: { model: MODEL, limit: 1 }, isAdmin: async () => admin };
    await due("primeira");
    await sweep(freeUsage);
    admin = false;
    await due("segunda");
    await sweep(freeUsage);
    await due("terceira");
    await sweep(freeUsage);

    const runs = (await store.runs.list("u1", { kind: "scheduled-run" })).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(await Promise.all(runs.map(async (run) => [run.status === "failed" ? run.error?.split(":")[0] : "ok", (await store.usage.get(run.id))?.credential]))).toEqual([
      ["ok", "admin"],
      ["ok", "free"],
      ["free_limit_reached", undefined],
    ]);
  });

  it.each([
    ["o auth diz que nao", { isAdmin: async () => false }],
    [
      "a pergunta falha",
      {
        isAdmin: async () => {
          throw new Error("auth fora do ar");
        },
      },
    ],
    ["nao ha caminho para o auth", {}],
  ])("%s: a regra comum, com a vaga do total da pessoa", async (_name, extra) => {
    await due("resumo");
    await sweep({ settings: { model: MODEL, limit: 1 }, ...extra });
    await due("outra");
    await sweep({ settings: { model: MODEL, limit: 1 }, ...extra });

    const runs = (await store.runs.list("u1", { kind: "scheduled-run" })).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(runs.map((run) => run.status === "failed" && run.error?.startsWith("free_limit_reached"))).toEqual([false, true]);
    expect(await credentials()).toEqual(["free", undefined]);
  });
});

