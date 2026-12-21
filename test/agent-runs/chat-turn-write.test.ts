import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { RequestDto } from "@repo/contracts";
import { openUpToDateAppDatabase } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { writeDestination } from "../../apps/worker/src/agents/chat-turn/destinations/write";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";
import { type ApiWorkerSeam, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * O turno de escrita de ponta a ponta na costura API + worker (S11, spec #346): o worker pega o `chat-turn`, o destino `write`
 * roda o modelo roteirizado com a capability de dominio do contexto `agents` de verdade (a mesma de producao, com series,
 * treinos e transcricao), e o que a API entrega (o log, o `RequestDto` do modelo de leitura de `GET /api/requests/:id`)
 * traz os registros que o `app.db` guarda com `created_by_run_id` e `idempotency_key`. Ainda nao ha rota que crie turnos (S20):
 * a execucao e enfileirada pelo store, como a API fara.
 */
let seam: ApiWorkerSeam;
const stores: AgentsStore[] = [];
const WRITE_TURNS = { destinations: [writeDestination], resolveDestination: () => "write" };

beforeAll(async () => {
  // Lease folgado: a API e o worker dividem a thread do teste e, com a maquina carregada, o lease curto padrao vence no meio do turno.
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam.close();
});

function enqueuer() {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(store);
  return store;
}
const rows = <T>(sql: string, params?: unknown[]) => seam.appDb.query<T>(sql, params).then((result) => result.rows);
const toolCall = (resolved: Awaited<ReturnType<typeof createFauxModel>>, args: Record<string, unknown>, id: string) =>
  resolved.ai.fauxAssistantMessage([resolved.ai.fauxToolCall("apply_changes", args as never, { id })], { stopReason: "toolUse" });

const BATCH = {
  tasks: [
    { name: "Arroz e feijão", kind: "meal", startedAt: "2026-12-12T12:00:00-03:00", foods: "300g de arroz, 200g de feijão", foodName: "Arroz e feijão" },
    { name: "Planejar a viagem", status: "todo", project: "Viagem ao Chile" },
  ],
  notes: [{ name: "Para ver depois", content: "https://youtu.be/dQw4w9WgXcQ" }],
  series: [{ name: "Corrida", kind: "training", frequency: "weekly", weekdays: ["mon", "wed"], timeOfDay: "07:00", durationMinutes: 60 }],
};

describe("o turno de escrita pela costura", () => {
  test("refeicao, projeto novo, serie e video: as linhas levam a execucao e a chave, o log tem o passo e o toque, e a leitura compativel devolve as entidades", async () => {
    const user = "write-user-1";
    const store = enqueuer();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([toolCall(resolved, BATCH, "call-1"), resolved.ai.fauxAssistantMessage("Registrei tudo.")]);
    const { conversation } = await store.conversations.create({ userId: user });
    const { run } = await store.enqueueTurn(conversation.id, { userId: user, turnId: "w1", payload: { text: "registra tudo", route: "steps" } });

    await seam.startWorker({ resolved, chatTurn: WRITE_TURNS });
    const done = await seam.finished(user, run.id);

    expect(done.status).toBe("succeeded");
    expect((await store.runs.get(run.id))?.result).toEqual({ text: "Registrei tudo." });

    // app.db: cada linha criada pela execucao leva a marca e a chave, e o video virou pedido de transcricao.
    const tasks = await rows<{ name: string; kind: string; created_by_run_id: string; idempotency_key: string | null; recurrence_id: string | null }>(
      "SELECT name, kind, created_by_run_id, idempotency_key, recurrence_id FROM tasks ORDER BY name",
    );
    // "Leitura diária" e a tarefa do dia que o pedido de transcricao do video cria.
    expect(tasks.map((task) => task.name)).toEqual(["Arroz e feijão", "Corrida", "Leitura diária", "Planejar a viagem"]);
    const written = tasks.filter((task) => task.name !== "Leitura diária");
    expect(written.every((task) => task.created_by_run_id === run.id && task.idempotency_key)).toBe(true);
    expect(tasks.filter((task) => task.recurrence_id)).toHaveLength(1);
    expect(await rows("SELECT 1 FROM recurrences")).toHaveLength(1);
    expect(await rows("SELECT 1 FROM projects WHERE name = 'Viagem ao Chile' AND user_id = ?", [user])).toHaveLength(1);
    expect(await rows("SELECT 1 FROM artifacts WHERE type = 'food' AND created_by_run_id = ?", [run.id])).toHaveLength(1);
    // O pedido de transcricao e a execucao `transcription` do agents.db, liberada depois do lote; nao ha linha de execucao de agente em app.db.
    expect(await rows("SELECT 1 FROM tasks WHERE kind = 'save_content_with_transcription'")).toHaveLength(0);
    expect(await store.runs.list(user, { kind: "transcription" })).toMatchObject([{ status: "queued", phase: "awaiting_transcription" }]);
    expect(await rows("SELECT 1 FROM artifacts WHERE type = 'text'")).toHaveLength(0);

    // O log que a API entrega: o passo `entity` e os toques, todos validos no contrato.
    const page = await seam.call<{ items: { type: string; data: unknown }[] }>(user, "GET", `/api/agent-runs/${run.id}/updates?after=0&limit=500`);
    const finished = page.json.items.filter((item) => item.type === "step.finished").map((item) => item.data);
    expect(finished).toEqual([{ id: "entity", agent: "entity", label: "Criando e atualizando registros", status: "completed" }]);
    const touched = page.json.items.filter((item) => item.type === "entity.touched");
    expect(touched.length).toBeGreaterThanOrEqual(5);
    for (const item of touched) expect(parseAgentRunUpdateData("entity.touched", item.data)?.success).toBe(true);

    // A leitura compativel (S19 + S22a): as entidades saem do app.db com nome.
    const request = await seam.call<RequestDto>(user, "GET", `/api/requests/${conversation.id}`);
    expect(request.status).toBe(200);
    const entities = request.json.turns?.[0]?.entities ?? [];
    expect(entities.map((entity) => entity.name).sort()).toEqual(expect.arrayContaining(["Arroz e feijão", "Corrida", "Planejar a viagem"]));
    expect(entities.every((entity) => entity.operation === "create")).toBe(true);
    expect(request.json.turns?.[0]?.steps).toMatchObject([{ id: "entity", status: "completed" }]);
  });
});

/** O app.db de um worker que cai logo depois da escrita (ou antes dela): o lote entra ou nao, e o outro worker retoma. */
function heldDatabase(real: SqliteDatabase, mode: "before" | "after", skip = 0) {
  let reachedResolve!: () => void;
  const reached = new Promise<void>((resolve) => (reachedResolve = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let toSkip = skip;
  let first = true;
  const proxy = new Proxy(real, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (property !== "transaction") return typeof value === "function" ? value.bind(target) : value;
      return async (...args: unknown[]) => {
        // As primeiras `skip` transacoes passam (cada leitura dos projetos do contexto abre uma): a seguinte e a do lote.
        const hold = toSkip === 0 && first;
        if (toSkip > 0) toSkip -= 1;
        else first = false;
        if (hold && mode === "before") {
          reachedResolve();
          await gate;
        }
        const result = await (value as (...inner: unknown[]) => Promise<unknown>).apply(target, args);
        if (hold && mode === "after") {
          reachedResolve();
          await gate;
        }
        return result;
      };
    },
  });
  return { database: proxy, reached, release };
}

describe("queda do worker no meio da escrita", () => {
  async function crashAndRecover(mode: "before" | "after", user: string) {
    const store = enqueuer();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([toolCall(resolved, { tasks: [{ name: "Estudar", status: "todo" }], series: BATCH.series }, "call-1")]);
    const { run } = await store.enqueueRun({ userId: user, kind: "chat-turn", payload: { text: "quero estudar e corrida toda segunda e quarta", route: "steps" } });
    const heldDb = openUpToDateAppDatabase(seam.appDb.path);
    // Duas leituras antes do lote: a do caminho rapido (sem chave, ele deixa o pedido ao agente) e a do agente de escrita.
    const held = heldDatabase(heldDb, mode, 2);
    const workerA = await seam.startWorker({ resolved, appDatabase: held.database, chatTurn: WRITE_TURNS });
    await held.reached;
    // A cai: o agents.db dele fecha, nada renova o lease. O app.db segue aberto (um processo atrasado, nao morto).
    workerA.crash();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("Pronto: estudar e a corrida.")]);

    await seam.startWorker({ resolved, chatTurn: WRITE_TURNS });
    const detail = await seam.finished(user, run.id);
    if (detail.status !== "succeeded") throw new Error(`a execucao nao terminou: ${JSON.stringify((await store.runs.get(run.id))?.error)}`);
    return { run, detail, held, heldDb, store };
  }

  const rowsOf = (runId: string) =>
    rows<{ name: string; idempotency_key: string }>("SELECT name, idempotency_key FROM tasks WHERE created_by_run_id = ? ORDER BY name", [runId]);

  test("a queda depois do lote: o worker que assume repete a chamada e nada duplica (tarefa, serie e ocorrencia)", async () => {
    const user = "write-crash-after";
    const { run, detail, held, heldDb, store } = await crashAndRecover("after", user);

    expect(detail.status).toBe("succeeded");
    expect((await rowsOf(run.id)).map((row) => row.name)).toEqual(["Corrida", "Estudar"]);
    expect(await rows("SELECT 1 FROM recurrences WHERE user_id = ?", [user])).toHaveLength(1);
    expect(await rows("SELECT 1 FROM tasks WHERE recurrence_id IS NOT NULL AND created_by_run_id = ?", [run.id])).toHaveLength(1);
    expect((await store.runs.get(run.id))?.result).toEqual({ text: "Pronto: estudar e a corrida." });
    const types = (await seam.readStream(user, run.id)).frames.map((frame) => frame.update.type);
    expect(types).toContain("run.resumed");
    // O passo fecha uma vez e os toques nao repetem.
    const log = await store.log.read(run.id);
    expect(log.filter((entry) => entry.type === "step.finished")).toHaveLength(1);
    const touched = log.filter((entry) => entry.type === "entity.touched").map((entry) => JSON.stringify(entry.payload));
    expect(new Set(touched).size).toBe(touched.length);
    held.release();
    heldDb.close();
  });

  test("o worker atrasado que acorda depois escreve com a mesma chave e nao duplica", async () => {
    const user = "write-crash-before";
    const { run, detail, held, heldDb } = await crashAndRecover("before", user);

    expect(detail.status).toBe("succeeded");
    const before = await rowsOf(run.id);
    expect(before).toHaveLength(2);

    held.release();
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(await rowsOf(run.id)).toEqual(before);
    expect(before.map((row) => row.idempotency_key)).toContain(agentWriteKey(run.id, "call-1", 0));
    heldDb.close();
  });
});

describe("cancelamento", () => {
  test("cancelar o turno de escrita em andamento fecha o passo e a execucao como cancelados, sem gravar", async () => {
    const user = "write-cancel";
    const store = enqueuer();
    const resolved = await createFauxModel({ tokensPerSecond: 5 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("Uma resposta bem comprida que demora a chegar ao fim, palavra por palavra, para dar tempo de cancelar.")]);
    const { run } = await store.enqueueRun({ userId: user, kind: "chat-turn", payload: { text: "oi", route: "steps" } });

    await seam.startWorker({ resolved, chatTurn: WRITE_TURNS });
    await until(async () => (await store.log.read(run.id)).some((entry) => entry.type === "step.started"), 15_000, "o passo de escrita abrir");
    const cancelled = await seam.call(user, "POST", `/api/agent-runs/${run.id}/cancel`);
    expect(cancelled.status).toBeLessThan(300);
    const done = await seam.finished(user, run.id);

    expect(done.status).toBe("cancelled");
    await until(async () => (await store.log.read(run.id)).some((entry) => entry.type === "step.finished"), 15_000, "o passo de escrita fechar");
    expect((await store.log.read(run.id)).find((entry) => entry.type === "step.finished")?.payload).toMatchObject({ id: "entity", status: "cancelled" });
    expect(await rows("SELECT 1 FROM tasks WHERE created_by_run_id = ?", [run.id])).toHaveLength(0);
  });
});
