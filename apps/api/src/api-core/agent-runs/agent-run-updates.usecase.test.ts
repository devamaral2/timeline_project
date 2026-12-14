import type { AgentRunStatus } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { AgentRunUpdatesUseCase, type AgentRunStreamItem } from "./agent-run-updates.usecase";
import type { AgentRunRecord, AgentRunUpdateRecord, AgentRuntimeClient } from "./agent-runtime-client";

const actor = { userId: "u1" };

/** Um runtime em memoria: o log cresce a cada `append`, e o estado da execucao e o que o teste mandar. */
class FakeRuntime implements AgentRuntimeClient {
  updates: AgentRunUpdateRecord[] = [];
  status: AgentRunStatus = "running";
  /** `seq`s que existem no log mas nao viram atualizacao (o prompt do sistema). */
  hidden = new Set<number>();
  reads = 0;

  append(type: string, data: unknown = null): void {
    this.updates.push({ seq: this.updates.length + 1, type, at: new Date(0), data });
  }
  async createRun(): Promise<AgentRunRecord> {
    throw new Error("n/a");
  }
  async createTurn(): Promise<AgentRunRecord | undefined> {
    throw new Error("n/a");
  }
  async createConversationTurn(): Promise<undefined> {
    throw new Error("n/a");
  }
  async getConversation() {
    return undefined;
  }
  async setRunMeta(): Promise<AgentRunRecord | undefined> {
    return undefined;
  }
  async listRuns(): Promise<AgentRunRecord[]> {
    return [];
  }
  async getRun(userId: string, runId: string): Promise<AgentRunRecord | undefined> {
    if (userId !== "u1" || runId !== "run-1") return undefined;
    return {
      id: "run-1", userId, kind: "general-agent", status: this.status, prompt: "oi", projectId: null, result: null,
      error: null, createdAt: new Date(0), startedAt: null, finishedAt: null, phase: null, conversationId: null, threadId: "t1", meta: {},
    };
  }
  async cancelRun() {
    return undefined;
  }
  async readUpdates(_user: string, _run: string, afterSeq: number, limit: number) {
    this.reads += 1;
    const rows = this.updates.filter((update) => update.seq > afterSeq).slice(0, limit);
    return {
      updates: rows.filter((row) => !this.hidden.has(row.seq)),
      cursor: rows.at(-1)?.seq ?? afterSeq,
      drained: rows.length < limit,
    };
  }
}

async function collect(stream: AsyncIterable<AgentRunStreamItem> | undefined): Promise<AgentRunStreamItem[]> {
  const items: AgentRunStreamItem[] = [];
  if (!stream) return items;
  for await (const item of stream) items.push(item);
  return items;
}
const seqs = (items: AgentRunStreamItem[]) => items.flatMap((item) => ("update" in item ? [item.update.seq] : []));

describe("as atualizacoes por cursor", () => {
  test("a pagina devolve so o que veio depois do cursor, com o cursor da proxima", async () => {
    const runtime = new FakeRuntime();
    for (const type of ["run.queued", "text", "text", "tool.started"]) runtime.append(type);
    const updates = new AgentRunUpdatesUseCase(runtime);

    const page = await updates.page("run-1", 2, undefined, actor);

    expect(page.items.map((item) => item.seq)).toEqual([3, 4]);
    expect(page.cursor).toBe(4);
    expect(page.finished).toBe(false);
  });

  test("a pagina so diz finished quando a execucao acabou e o log foi todo entregue", async () => {
    const runtime = new FakeRuntime();
    for (let index = 0; index < 5; index += 1) runtime.append("text");
    runtime.append("run.finished");
    runtime.status = "succeeded";
    const updates = new AgentRunUpdatesUseCase(runtime);

    const first = await updates.page("run-1", 0, 4, actor);
    expect(first.items).toHaveLength(4);
    expect(first.finished).toBe(false);

    const rest = await updates.page("run-1", first.cursor, 4, actor);
    expect(rest.items.map((item) => item.seq)).toEqual([5, 6]);
    expect(rest.finished).toBe(true);
  });

  test("a execucao de outro usuario ou que nao existe e 404", async () => {
    const updates = new AgentRunUpdatesUseCase(new FakeRuntime());

    await expect(updates.page("run-1", 0, undefined, { userId: "u2" })).rejects.toThrow(/not found/);
    await expect(updates.page("nada", 0, undefined, actor)).rejects.toThrow(/not found/);
    await expect(updates.open("nada", 0, actor, new AbortController().signal)).rejects.toThrow(/not found/);
  });
});

describe("o stream das atualizacoes", () => {
  const fast = { pollMs: 5, keepAliveMs: 1_000_000 };

  test("entrega o que ja existe, segue o que chega depois e fecha depois do ultimo ao acabar", async () => {
    const runtime = new FakeRuntime();
    runtime.append("run.queued");
    runtime.append("text");
    const updates = new AgentRunUpdatesUseCase(runtime, fast);
    const stream = await updates.open("run-1", 0, actor, new AbortController().signal);

    const done = collect(stream);
    await new Promise((resolve) => setTimeout(resolve, 30));
    runtime.append("text");
    runtime.append("run.finished");
    runtime.status = "succeeded";

    expect(seqs(await done)).toEqual([1, 2, 3, 4]);
  });

  test("a reconexao com o cursor recebe so o que perdeu, na ordem, sem repetir", async () => {
    const runtime = new FakeRuntime();
    for (let index = 0; index < 4; index += 1) runtime.append("text");
    runtime.append("run.finished");
    runtime.status = "succeeded";
    const updates = new AgentRunUpdatesUseCase(runtime, fast);

    const replay = await collect(await updates.open("run-1", 2, actor, new AbortController().signal));

    expect(seqs(replay)).toEqual([3, 4, 5]);
  });

  test("uma execucao que acabou e ja foi entregue inteira nao abre stream (204)", async () => {
    const runtime = new FakeRuntime();
    runtime.append("run.finished");
    runtime.status = "failed";
    const updates = new AgentRunUpdatesUseCase(runtime, fast);

    expect(await updates.open("run-1", 1, actor, new AbortController().signal)).toBeUndefined();
    expect(await updates.open("run-1", 0, actor, new AbortController().signal)).toBeDefined();
  });

  test("a execucao aguardando resposta nao tem mais o que dizer: o stream fecha e a pagina acaba (o worker nao a conduz)", async () => {
    const runtime = new FakeRuntime();
    runtime.append("text");
    runtime.append("text");
    runtime.status = "awaiting_user";
    const updates = new AgentRunUpdatesUseCase(runtime, fast);

    expect(seqs(await collect(await updates.open("run-1", 0, actor, new AbortController().signal)))).toEqual([1, 2]);
    expect(await updates.open("run-1", 2, actor, new AbortController().signal)).toBeUndefined();
    expect((await updates.page("run-1", 0, undefined, actor)).finished).toBe(true);
  });

  test("as linhas escondidas avancam o cursor sem virar atualizacao, inclusive no fim do log", async () => {
    const runtime = new FakeRuntime();
    runtime.append("message");
    runtime.append("text");
    runtime.append("message");
    runtime.hidden = new Set([1, 3]);
    runtime.status = "succeeded";
    const updates = new AgentRunUpdatesUseCase(runtime, fast);

    expect(seqs(await collect(await updates.open("run-1", 0, actor, new AbortController().signal)))).toEqual([2]);
    // Depois da ultima linha so ha escondidas: nada a reenviar.
    expect(await updates.open("run-1", 3, actor, new AbortController().signal)).toBeUndefined();
  });

  test("manda um sinal de vida quando nada muda por um tempo e para quando o signal aborta", async () => {
    const runtime = new FakeRuntime();
    const controller = new AbortController();
    const updates = new AgentRunUpdatesUseCase(runtime, { pollMs: 5, keepAliveMs: 20 });
    const stream = await updates.open("run-1", 0, actor, controller.signal);

    const seen: AgentRunStreamItem[] = [];
    for await (const item of stream as AsyncIterable<AgentRunStreamItem>) {
      seen.push(item);
      if (seen.length === 2) controller.abort();
    }

    expect(seen).toEqual([{ keepAlive: true }, { keepAlive: true }]);
  });
});
