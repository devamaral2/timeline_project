import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { MAX_OPEN_RUNS_PER_USER, MAX_PENDING_TRANSCRIPTIONS_PER_USER, OpenRunLimitError } from "./open-run-limit";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";
import { openTranscriptionRun, TRANSCRIPTION_RUN_KIND } from "./transcription-run";

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 23, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000, retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

type Input = Parameters<AgentsStore["enqueueRun"]>[0];
const enqueue = (extra: Partial<Input> = {}) => store.enqueueRun({ userId: "u1", kind: "agent", payload: {}, ...extra });
const fill = async (extra: Partial<Input> = {}) => {
  for (let index = 0; index < MAX_OPEN_RUNS_PER_USER; index++) await enqueue(extra);
};

describe("teto de execucoes abertas por pessoa", () => {
  it("o teto e de 10", () => {
    expect(MAX_OPEN_RUNS_PER_USER).toBe(10);
  });

  it("recusa a execucao que passa do teto, sem criar nada, e so da pessoa que o atingiu", async () => {
    await fill();

    await expect(enqueue()).rejects.toThrow(OpenRunLimitError);
    expect(await store.runs.list("u1")).toHaveLength(10);
    await expect(enqueue({ userId: "u2" })).resolves.toMatchObject({ created: true });
  });

  it("conta a que roda, e a que termina libera a vaga", async () => {
    await fill();
    const [job] = await store.jobs.claim(["agent"], 1);
    await expect(enqueue()).rejects.toThrow(OpenRunLimitError);

    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    await expect(enqueue()).resolves.toMatchObject({ created: true });
  });

  it("o reenvio com a mesma chave devolve a que existe, mesmo no teto", async () => {
    const first = await enqueue({ dedupeKey: "pedido" });
    for (let index = 1; index < MAX_OPEN_RUNS_PER_USER; index++) await enqueue();

    await expect(enqueue({ dedupeKey: "pedido" })).resolves.toMatchObject({ created: false, run: { id: first.run.id } });
  });

  it("a do proprio sistema nao e recusada nem conta", async () => {
    await fill({ systemOwned: true });
    await expect(fill()).resolves.toBeUndefined();
    await expect(enqueue({ systemOwned: true })).resolves.toMatchObject({ created: true });
  });

  it("o turno recusado nao deixa conversa vazia nem gasta vaga gratis", async () => {
    await fill();

    await expect(
      store.openTurn(
        { userId: "u1", kind: "chat", externalKey: "primeira" },
        { userId: "u1", turnId: "t1", payload: { text: "oi" }, usage: { credential: "free", provider: "groq", model: "gpt-oss", limit: 5 } },
      ),
    ).rejects.toThrow(OpenRunLimitError);

    expect(await store.conversations.list("u1")).toEqual([]);
    expect(await store.usage.freeUsed("u1")).toBe(0);
  });

  it("a execucao relatada de fora, sem job, nao ocupa vaga", async () => {
    for (let index = 0; index < MAX_OPEN_RUNS_PER_USER; index++) await store.recordRun({ userId: "u1", kind: "deploy", payload: {} });

    await expect(enqueue()).resolves.toMatchObject({ created: true });
  });

  it("a execucao agendada que dispara sozinha nao e recusada; o 'Executar agora' e", async () => {
    await fill();
    const due = await store.schedules.create({
      userId: "u1",
      agent: { name: "diaria", config: {} },
      schedule: { type: "daily" },
      nextRunAt: new Date(clock - 1),
    });

    const claimed = await store.schedules.claimDue({ now: new Date(clock), advance: () => new Date(clock + 60_000) });
    expect(claimed).toHaveLength(1);

    const other = await store.schedules.create({ userId: "u1", agent: { name: "manual", config: {} }, schedule: { type: "daily" }, nextRunAt: null });
    await expect(store.schedules.startExecution(other.agentId, "u1")).rejects.toThrow(OpenRunLimitError);
    expect(due.agentId).not.toBe(other.agentId);
  });

  it("o passo seguinte que o fim de um job cria nao e recusado", async () => {
    await enqueue({ systemOwned: true });
    clock += 1;
    await fill();
    const [job] = await store.jobs.claim(["agent"], 1);

    await expect(
      store.jobs.complete(
        { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 },
        { status: "succeeded" },
        { followUp: { userId: "u1", kind: "depois", payload: {} } },
      ),
    ).resolves.toMatchObject({ status: "succeeded" });
    expect((await store.runs.list("u1", { kind: "depois" }))).toHaveLength(1);
  });
});

describe("as transcricoes que esperam o computador de casa tem contagem propria", () => {
  const video = (index: number) => ({ url: "https://youtu.be/x", videoId: `v${String(index).padStart(10, "0")}`, day: "2026-12-23" });
  const askVideos = async () => {
    for (let index = 0; index < MAX_PENDING_TRANSCRIPTIONS_PER_USER; index++) await openTranscriptionRun(store, "u1", video(index));
  };

  it("o teto delas e de 10", () => {
    expect(MAX_PENDING_TRANSCRIPTIONS_PER_USER).toBe(10);
  });

  it("dez transcricoes pendentes nao impedem conversar, e a decima primeira e recusada dizendo que sao videos", async () => {
    await askVideos();

    await expect(fill()).resolves.toBeUndefined();
    await expect(openTranscriptionRun(store, "u1", video(10))).rejects.toThrow("10 vídeos esperando transcrição");
    await expect(openTranscriptionRun(store, "u1", video(10))).rejects.toThrow(OpenRunLimitError);
    expect(await store.runs.list("u1", { kind: TRANSCRIPTION_RUN_KIND })).toHaveLength(10);
    await expect(openTranscriptionRun(store, "u2", video(10))).resolves.toMatchObject({ created: true });
  });

  it("dez execucoes abertas nao impedem pedir uma transcricao", async () => {
    await fill();

    await expect(openTranscriptionRun(store, "u1", video(0))).resolves.toMatchObject({ created: true });
    await expect(enqueue()).rejects.toThrow("10 pedidos em andamento");
  });

  it("o mesmo video, ainda pendente, devolve o que existe mesmo no teto", async () => {
    await askVideos();

    await expect(openTranscriptionRun(store, "u1", video(0))).resolves.toMatchObject({ created: false });
  });
});
