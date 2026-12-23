import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sanitizeEntries, sanitizeEntry } from "@repo/sanitizer";
import { AgentsStore } from "./agents-store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

describe("agentes e execucoes", () => {
  it("um agente e uma execucao pertencem a um usuario, e a execucao leva tipo, projeto logico e metadados livres", async () => {
    const agent = await store.agents.create({ userId: "u1", name: "Agenda", config: { model: "faux" } });
    const { run, job, created } = await store.enqueueRun({
      userId: "u1",
      agentId: agent.id,
      kind: "voice",
      projectId: "project-1",
      payload: { prompt: "marque uma reuniao", source: { channel: "voz" } },
    });

    expect(created).toBe(true);
    expect(run).toMatchObject({
      userId: "u1",
      agentId: agent.id,
      kind: "voice",
      projectId: "project-1",
      status: "queued",
      payload: { prompt: "marque uma reuniao", source: { channel: "voz" } },
    });
    expect(job).toMatchObject({ runId: run.id, userId: "u1", kind: "voice", status: "queued" });
    expect(await store.agents.get(agent.id, "u1")).toMatchObject({ name: "Agenda", config: { model: "faux" } });
    expect(await store.agents.get(agent.id, "outro-usuario")).toBeUndefined();
    expect(await store.runs.get(run.id, "outro-usuario")).toBeUndefined();
  });
});

describe("log da execucao", () => {
  const newRun = async () => (await store.enqueueRun({ userId: "u1", kind: "agent", payload: {} })).run;

  it("so grava o que passou pelo sanitizador: o resto nao compila", async () => {
    const run = await newRun();
    // Inventado; o prefixo vai montado para nao parecer uma chave de verdade a quem varre o repositorio.
    const raw = { delta: ["gh", "p_", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV"].join("") };
    // A prova e o `typecheck`: sem o erro de tipo, o `@ts-expect-error` e que falha.
    const refused = () => [
      // @ts-expect-error a carga crua nao e `Sanitized`
      store.log.append(run.id, [{ type: "text", payload: raw }]),
      // @ts-expect-error nem texto solto
      store.log.append(run.id, [{ type: "text", payload: "solto" }]),
    ];
    expect(refused).toBeTypeOf("function");

    await store.log.append(run.id, [sanitizeEntry({ type: "text", payload: raw })]);
    expect((await store.log.read(run.id)).at(-1)?.payload).toEqual({ delta: "[REDACTED:api_key]" });
  });

  // Enfileirar ja registra `run.queued`, o seq 1: o que o teste grava vem depois.
  it("grava em ordem, com seq crescente por execucao, e le por cursor", async () => {
    const run = await newRun();
    const other = await newRun();

    await store.log.append(run.id, sanitizeEntries([{ type: "run.started", payload: { attempt: 1 } }]));
    await store.log.append(run.id, sanitizeEntries([
      { type: "routing.decision", payload: { destination: "agenda", confidence: 0.9 } },
      { type: "text", payload: { delta: "ola" } },
    ]));
    await store.log.append(other.id, sanitizeEntries([{ type: "run.started", payload: {} }]));

    const all = await store.log.read(run.id);
    expect(all.map((event) => [event.seq, event.type])).toEqual([
      [1, "run.queued"],
      [2, "run.started"],
      [3, "routing.decision"],
      [4, "text"],
    ]);
    expect(all[2]?.payload).toEqual({ destination: "agenda", confidence: 0.9 });

    const afterThird = await store.log.read(run.id, { afterSeq: 3 });
    expect(afterThird.map((event) => event.seq)).toEqual([4]);
    expect(await store.log.read(run.id, { afterSeq: 4 })).toEqual([]);
    expect((await store.log.read(other.id)).map((event) => event.seq)).toEqual([1, 2]);
  });

  it("o limite de uma leitura devolve as primeiras e o cursor continua dali", async () => {
    const run = await newRun();
    await store.log.append(run.id, sanitizeEntries([1, 2, 3, 4, 5].map((n) => ({ type: "n", payload: { n } }))));

    const first = await store.log.read(run.id, { afterSeq: 1, limit: 2 });
    const next = await store.log.read(run.id, { afterSeq: first.at(-1)?.seq ?? 0, limit: 2 });

    expect(first.map((event) => event.seq)).toEqual([2, 3]);
    expect(next.map((event) => event.seq)).toEqual([4, 5]);
  });

  it("so o dono le o log pelo usuario", async () => {
    const run = await newRun();
    await store.log.append(run.id, sanitizeEntries([{ type: "run.started", payload: {} }]));

    expect(await store.log.read(run.id, { userId: "u1" })).toHaveLength(2);
    expect(await store.log.read(run.id, { userId: "u2" })).toEqual([]);
  });
});

describe("retencao do conteudo de fora", () => {
  const toolResult = (toolName: string, extra: Record<string, unknown> = {}) =>
    ({ type: "message", payload: { message: { role: "toolResult", toolCallId: "c1", toolName, content: [{ type: "text", text: "de fora" }], isError: false, ...extra } } });
  const compaction = { type: "compaction", payload: { summary: "o e-mail dizia tal coisa", firstKeptSeq: 1, tokensBefore: 10, tokensAfter: 2, trigger: "auto" } };
  const purge = (limit = 10) =>
    store.log.removeOutsideContent({ finishedBefore: new Date(Date.now() + 60_000), fromOutside: (name) => name === "web_read", mark: "saiu", limit });

  async function finishedRun(entries: { type: string; payload?: unknown }[]) {
    const { run } = await store.enqueueRun({ userId: "u1", kind: "agent", payload: {} });
    const [job] = await store.jobs.claim(["agent"], 1);
    if (!job) throw new Error("no job");
    await store.log.append(run.id, sanitizeEntries(entries));
    await store.jobs.complete({ jobId: job.id, fencingToken: job.fencingToken }, { status: "succeeded" });
    return run.id;
  }
  const payloadOf = async (runId: string, type: string) => (await store.log.read(runId)).filter((row) => row.type === type).map((row) => row.payload);

  it("o resumo de compactacao de quem leu conteudo de fora sai junto; o de quem nao leu fica, como o aviso do sistema", async () => {
    const read = await finishedRun([toolResult("web_read"), compaction]);
    const own = await finishedRun([toolResult("list_tasks"), toolResult("web_read", { productNotice: true }), compaction]);
    const before = await store.log.read(own);

    expect(await purge()).toEqual({ runs: 2, results: 1 });

    expect(await payloadOf(read, "compaction")).toEqual([{ ...compaction.payload, summary: "saiu" }]);
    expect(await store.log.read(own)).toEqual(before);
    // Cada execucao passa uma vez so.
    expect(await purge()).toEqual({ runs: 0, results: 0 });
  });

  it("trata um lote por vez, da mais antiga para a mais nova", async () => {
    const first = await finishedRun([toolResult("web_read")]);
    const second = await finishedRun([toolResult("web_read")]);

    expect(await purge(1)).toEqual({ runs: 1, results: 1 });
    expect(JSON.stringify(await store.log.read(first))).not.toContain("de fora");
    expect(JSON.stringify(await store.log.read(second))).toContain("de fora");
    expect(await purge(1)).toEqual({ runs: 1, results: 1 });
  });
});
