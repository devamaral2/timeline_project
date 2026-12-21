import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { FreeLimitReachedError } from "./errors";
import type { UsageReservation } from "./usage-repository";
import type { UsageChildCommand, UsageChildReply } from "./testing/usage-child";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * O registro de uso e a reserva da vaga gratis (spec #436, ADR 0068): na mesma transacao que cria a execucao, presa ao id
 * dela.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

const free = (limit: number): UsageReservation => ({ credential: "free", provider: "openrouter", model: "modelo-gratis", limit });
const enqueue = (userId: string, dedupeKey: string, usage: UsageReservation) => store.enqueueRun({ userId, kind: "chat-turn", dedupeKey, usage });
const count = async (table: "agent_runs" | "agent_jobs" | "agent_usage" | "agent_conversations" | "agent_threads") =>
  (await temp.database.get<{ n: number }>(sql`SELECT count(*) AS n FROM ${sql.raw(table)}`))?.n;

describe("a reserva na criacao da execucao", () => {
  it("o registro guarda pessoa, execucao, tipo, origem da credencial e modelo", async () => {
    const { run } = await enqueue("ana", "m1", free(3));

    expect(await store.usage.get(run.id)).toMatchObject({ runId: run.id, userId: "ana", kind: "chat-turn", credential: "free", provider: "openrouter", model: "modelo-gratis", steps: 0 });
    expect(await store.usage.freeUsed("ana")).toBe(1);
  });

  it("todo pedido e registrado; so os gratis contam no limite", async () => {
    await enqueue("ana", "m1", { credential: "own", provider: "groq", model: "gpt-oss" });
    await enqueue("ana", "m2", { credential: "admin" });
    await enqueue("ana", "m3", free(1));

    expect(await count("agent_usage")).toBe(3);
    expect(await store.usage.freeUsed("ana")).toBe(1);
  });

  it("no limite nada e criado, e o erro diz o usado e o limite; o total e de cada pessoa", async () => {
    await enqueue("ana", "m1", free(2));
    await enqueue("ana", "m2", free(2));

    const refused = await enqueue("ana", "m3", free(2)).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(FreeLimitReachedError);
    expect(refused).toMatchObject({ used: 2, limit: 2 });
    expect([await count("agent_runs"), await count("agent_jobs"), await count("agent_usage"), await count("agent_threads")]).toEqual([2, 2, 2, 2]);
    await enqueue("bia", "m1", free(2));
    // Subir o limite libera na hora.
    await enqueue("ana", "m3", free(3));
    expect(await store.usage.freeUsed("ana")).toBe(3);
  });

  it("reenviar a mesma mensagem devolve a execucao que ja existe, sem gastar, mesmo no limite", async () => {
    const first = await enqueue("ana", "m1", free(1));

    const again = await enqueue("ana", "m1", free(1));

    expect(again).toMatchObject({ created: false, run: { id: first.run.id } });
    expect(await count("agent_usage")).toBe(1);
  });

  it("apagar a execucao nao devolve a vaga", async () => {
    const { run } = await enqueue("ana", "m1", free(1));
    await temp.database.execute(sql`DELETE FROM agent_jobs WHERE run_id = ${run.id}`);
    await temp.database.execute(sql`DELETE FROM agent_runs WHERE id = ${run.id}`);

    expect(await store.usage.freeUsed("ana")).toBe(1);
  });

  it("muitos pedidos ao mesmo tempo com uma vaga: so um entra", async () => {
    const results = await Promise.allSettled(Array.from({ length: 25 }, (_, index) => enqueue("ana", `m${index}`, free(1))));

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected" && result.reason instanceof FreeLimitReachedError)).toHaveLength(24);
    expect([await count("agent_runs"), await count("agent_usage")]).toEqual([1, 1]);
  });

  it("muitos pedidos ao mesmo tempo em dois processos com uma vaga: so um entra", async () => {
    const spawn = async (): Promise<ChildProcess> => {
      const child = fork(join(__dirname, "testing/usage-child.ts"), [], { cwd: resolve(__dirname, "../../.."), execArgv: ["--import", "tsx"] });
      await once(child, "message");
      return child;
    };
    const children = await Promise.all([spawn(), spawn()]);
    try {
      const replies = children.map(async (child, index) => {
        const reply = once(child, "message") as Promise<[UsageChildReply]>;
        child.send({ path: temp.path, userId: "ana", attempts: 15, limit: 1, prefix: `p${index}` } satisfies UsageChildCommand);
        return (await reply)[0];
      });
      const done = (await Promise.all(replies)).map((reply) => reply as Extract<UsageChildReply, { type: "done" }>);

      expect(done.flatMap((reply) => reply.errors)).toEqual([]);
      expect(done.reduce((sum, reply) => sum + reply.reserved, 0)).toBe(1);
      expect(done.reduce((sum, reply) => sum + reply.refused, 0)).toBe(29);
      expect(await count("agent_usage")).toBe(1);
    } finally {
      for (const child of children) child.kill();
    }
  }, 60_000);
});

describe("a conversa e o turno nascem juntos", () => {
  const open = (externalKey: string, usage: UsageReservation) =>
    store.openTurn({ userId: "ana", kind: "chat", externalKey }, { userId: "ana", turnId: externalKey, payload: { text: "oi" }, usage });

  it("cria a conversa e o turno, e o reenvio devolve os mesmos, sem gastar", async () => {
    const first = await open("m1", free(1));
    const again = await open("m1", free(1));

    expect(again).toMatchObject({ created: false, run: { id: first.run.id, conversationId: first.run.conversationId } });
    expect(await count("agent_conversations")).toBe(1);
    expect(await count("agent_usage")).toBe(1);
  });

  it("no limite nao sobra conversa nem thread vazia", async () => {
    await open("m1", free(1));

    await expect(open("m2", free(1))).rejects.toBeInstanceOf(FreeLimitReachedError);

    expect([await count("agent_conversations"), await count("agent_threads"), await count("agent_runs")]).toEqual([1, 1, 1]);
  });
});

describe("o teto de passos de um pedido gratis", () => {
  it("cada passo e contado no registro, que e um so para o agente e os sub-agentes e sobrevive a nova tentativa", async () => {
    const { run } = await enqueue("ana", "m1", free(1));

    expect([await store.usage.takeStep(run.id, 2), await store.usage.takeStep(run.id, 2), await store.usage.takeStep(run.id, 2)]).toEqual([true, true, false]);
    expect(await store.usage.get(run.id)).toMatchObject({ steps: 2 });
  });
});
