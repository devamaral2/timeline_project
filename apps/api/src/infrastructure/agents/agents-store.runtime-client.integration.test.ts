import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AgentsStoreRuntimeClient } from "./agents-store.runtime-client";

/** O cliente do runtime sobre o `agents.db` de verdade: a API cria, o worker (outra conexao) pega e escreve o log. */
let dir: string;
let path: string;
const opened: AgentsStore[] = [];
const open = (options: { leaseMs?: number; cancelPollMs?: number } = {}): AgentsStore => {
  const store = new AgentsStore(openUpToDateAgentsDatabase(path), options);
  opened.push(store);
  return store;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "api-agents-client-"));
  path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
});
afterEach(() => {
  for (const store of opened.splice(0)) store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("AgentsStoreRuntimeClient", () => {
  test("cria a execucao do agente geral com o pedido e o projeto, e so o dono a le", async () => {
    const client = new AgentsStoreRuntimeClient(open());

    const run = await client.createRun({ userId: "u1", prompt: "organize a semana", projectId: "p1" });

    expect(run).toMatchObject({ userId: "u1", kind: "general-agent", status: "queued", prompt: "organize a semana", projectId: "p1" });
    expect(await client.getRun("u1", run.id)).toMatchObject({ id: run.id, prompt: "organize a semana" });
    expect(await client.getRun("u2", run.id)).toBeUndefined();
  });

  test("lista as execucoes do usuario, com o filtro opcional por projeto", async () => {
    const client = new AgentsStoreRuntimeClient(open());
    const inProject = await client.createRun({ userId: "u1", prompt: "a", projectId: "p1" });
    const loose = await client.createRun({ userId: "u1", prompt: "b" });
    await client.createRun({ userId: "u2", prompt: "c", projectId: "p1" });

    expect((await client.listRuns("u1", {})).map((run) => run.id)).toEqual([loose.id, inProject.id]);
    expect((await client.listRuns("u1", { projectId: "p1" })).map((run) => run.id)).toEqual([inProject.id]);
  });

  test("cancelar uma execucao que espera para na hora; uma que roda so e pedida, com a latencia da consulta do cancelamento, e nao a do lease", async () => {
    const api = open({ leaseMs: 60_000, cancelPollMs: 750 });
    const worker = open({ leaseMs: 60_000, cancelPollMs: 750 });
    const client = new AgentsStoreRuntimeClient(api);
    const claimed = await client.createRun({ userId: "u1", prompt: "a" });
    const waiting = await client.createRun({ userId: "u1", prompt: "b" });
    // O claim pega o job mais antigo: `claimed` passa a rodar no worker, e `waiting` ainda espera na fila.
    await worker.jobs.claim(["general-agent"], 1);

    expect(await client.cancelRun("u1", claimed.id)).toEqual({ outcome: "requested", maxLatencyMs: 750 });
    expect(await client.cancelRun("u1", waiting.id)).toEqual({ outcome: "cancelled", maxLatencyMs: 0 });
    expect((await client.getRun("u1", waiting.id))?.status).toBe("cancelled");
    expect(await client.cancelRun("u1", waiting.id)).toEqual({ outcome: "finished", maxLatencyMs: 0 });
    expect(await client.cancelRun("u2", claimed.id)).toBeUndefined();
  });

  test("as atualizacoes saem do log por cursor, sem o prompt do sistema, e a pagina diz se acabou o que havia", async () => {
    const store = open();
    const client = new AgentsStoreRuntimeClient(store);
    const run = await client.createRun({ userId: "u1", prompt: "oi" });
    await store.log.append(run.id, [
      { type: "message", payload: { message: { role: "system", content: "segredo do prompt" } } },
      { type: "message", payload: { message: { role: "user", content: [{ type: "text", text: "oi" }] } } },
      { type: "text", payload: { delta: "ola" } },
      {
        type: "message",
        payload: { message: { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "create_task", arguments: {} }] } },
      },
      { type: "tool.started", payload: { toolCallId: "c1", name: "create_task" } },
    ]);

    const all = await client.readUpdates("u1", run.id, 0, 100);

    expect(all.drained).toBe(true);
    expect(all.cursor).toBe(6);
    expect(all.updates.map((update) => [update.seq, update.type])).toEqual([
      [1, "run.queued"],
      [3, "message"],
      [4, "text"],
      [5, "message"],
      [6, "tool.started"],
    ]);
    expect(all.updates[1]?.data).toEqual({ role: "user", text: "oi" });
    expect(all.updates[3]?.data).toEqual({ role: "assistant", text: "", toolCalls: [{ id: "c1", name: "create_task" }] });
    expect(JSON.stringify(all.updates)).not.toContain("segredo do prompt");

    // O cursor avanca mesmo sobre uma linha escondida: o proximo pedido nao a le de novo.
    const skipHidden = await client.readUpdates("u1", run.id, 1, 1);
    expect(skipHidden.updates).toEqual([]);
    expect(skipHidden.cursor).toBe(2);
    expect(skipHidden.drained).toBe(false);
    // O log de uma execucao de outro usuario nao existe.
    expect((await client.readUpdates("u2", run.id, 0, 100)).updates).toEqual([]);
  });
});
