import { rowDecoder, sql, c } from "@repo/sqlite";
import { sanitizeEntry } from "@repo/sanitizer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { openTempAgentsStore, type TempAgentsStore } from "./store-testing";

/** De onde veio o que uma execucao faz (spec #534, #539, ADR 0082). */
let temp: TempAgentsStore;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsStore();
  store = temp.store;
});
afterEach(() => temp.cleanup());

const run = async (extra: Partial<Parameters<AgentsStore["enqueueRun"]>[0]> = {}) =>
  (await store.enqueueRun({ userId: "u1", kind: "general-agent", payload: {}, ...extra })).run.id;
/** Abre uma conversa e devolve o primeiro turno dela. */
const open = async () => {
  const { run } = await store.openTurn({ userId: "u1", kind: "chat" }, { userId: "u1", turnId: `t${++turns}`, payload: {} });
  return { first: run.id, conversationId: run.conversationId as string };
};
let turns = 0;
const next = async (conversationId: string) => (await store.enqueueTurn(conversationId, { userId: "u1", turnId: `t${++turns}`, payload: {} })).run.id;

describe("a classe da execucao", () => {
  it("nasce 'model', sobe a 'tool' quando le algo de fora, fica depois de uma queda e nao desce", async () => {
    const id = await run();
    expect(await store.runs.originOf(id, "u1")).toBe("model");
    expect(await store.runs.originOf(id, "u2")).toBeUndefined();

    await store.runs.markOutsideRead(id);
    // Outro processo, o mesmo arquivo: o worker que retoma depois da queda.
    const after = new AgentsStore(store.database);
    expect(await after.runs.originOf(id)).toBe("tool");
    await expect(store.database.execute(sql`UPDATE agent_runs SET origin = 'model' WHERE id = ${id}`)).rejects.toThrow(/only rises/);
  });

  it("o turno que le o historico de um turno contaminado comeca contaminado, mesmo marcado depois de enfileirado", async () => {
    const { first, conversationId } = await open();
    const second = await next(conversationId);
    expect(await store.runs.originOf(second)).toBe("model");

    await store.runs.markOutsideRead(first);

    expect(await store.runs.originOf(second)).toBe("tool");
    expect(await store.runs.originOf(await next(conversationId))).toBe("tool");
    expect(await store.runs.originOf((await open()).first)).toBe("model");
    expect(await store.runs.originOf(await run())).toBe("model");
  });

  it("o turno marcado nao contamina os de antes", async () => {
    const { first, conversationId } = await open();
    await store.runs.markOutsideRead(await next(conversationId));
    expect(await store.runs.originOf(first)).toBe("model");
  });

  it("a execucao que outra causou herda a classe dela", async () => {
    const cause = await run();
    await store.runs.markOutsideRead(cause);
    expect(await store.runs.originOf(await run({ originRunId: cause }))).toBe("tool");
    // So a da mesma pessoa.
    expect(await store.runs.originOf(await run({ userId: "u2", originRunId: cause }))).toBe("model");
  });

  it("cada linha do log guarda a classe que a execucao tinha quando foi gravada, e ela nao muda", async () => {
    const id = await run();
    await store.log.append(id, [sanitizeEntry({ type: "antes", payload: {} })]);
    await store.runs.markOutsideRead(id);
    await store.log.append(id, [sanitizeEntry({ type: "depois", payload: {} })]);

    const rows = await store.database.all(
      sql`SELECT type AS "type", origin AS "origin" FROM agent_run_events WHERE run_id = ${id} AND type IN ('antes', 'depois') ORDER BY seq`,
      rowDecoder({ type: c.text, origin: c.text }),
    );
    expect(rows).toEqual([{ type: "antes", origin: "model" }, { type: "depois", origin: "tool" }]);
    await expect(store.database.execute(sql`UPDATE agent_run_events SET origin = 'model' WHERE run_id = ${id}`)).rejects.toThrow();
  });
});

describe("a tarefa agendada", () => {
  const create = async (origin: "person" | "model" | "tool", author: "person" | "agent") => {
    const created = await store.schedules.createLimited({
      userId: "u1", agent: { name: "Resumo", config: { instruction: "resuma o site" } }, schedule: {}, nextRunAt: new Date(),
      maxActive: 9, maxPending: 9, author, origin,
    });
    if (created.outcome !== "created") throw new Error(created.outcome);
    return created.schedule;
  };
  const originOf = async (agentId: string) => (await store.schedules.get(agentId, "u1"))?.origin;

  it("guarda a classe de quem pediu, e a execucao de uma 'tool' nasce 'tool'", async () => {
    const tainted = await create("tool", "agent");
    const clean = await create("person", "person");
    // Uma tarefa de agente nunca e 'person', mesmo que quem a chame nao diga a classe certa.
    expect((await create("person", "agent")).origin).toBe("model");

    const started = await store.schedules.startExecution(tainted.agentId, "u1");
    const fine = await store.schedules.startExecution(clean.agentId, "u1");

    if (started.outcome !== "started" || fine.outcome !== "started") throw new Error("not started");
    expect(await store.runs.originOf(started.run.id)).toBe("tool");
    expect(await store.runs.originOf(fine.run.id)).toBe("model");
  });

  it("o agente nunca melhora a classe, e a pessoa so a devolve a 'person' escrevendo a instrucao", async () => {
    const { agentId } = await create("tool", "agent");
    const edit = (change: { name?: string; instruction?: string; projectId?: string }, author: "person" | "agent", origin: "person" | "model" | "tool") =>
      store.schedules.edit(agentId, "u1", change, { maxActive: 9, author, origin });

    await edit({ instruction: "outra" }, "agent", "model");
    expect(await originOf(agentId)).toBe("tool");
    // O formulario reenvia a instrucao igual e troca o nome e o projeto.
    await edit({ name: "Meu resumo", instruction: "outra", projectId: "p1" }, "person", "person");
    expect(await originOf(agentId)).toBe("tool");
    await edit({ instruction: "o que eu quero" }, "person", "person");
    expect(await originOf(agentId)).toBe("person");
    await edit({ name: "x" }, "agent", "model");
    expect(await originOf(agentId)).toBe("model");
  });
});
