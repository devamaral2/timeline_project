import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { FreeLimitReachedError } from "./errors";
import type { AgentSchedule, JobFence } from "./records";
import type { UsageReservation } from "./usage-repository";
import { markTranscriptionPlaced, openTranscriptionRun, TRANSCRIPTION_FORMAT_RUN_KIND, TRANSCRIPTION_RUN_KIND } from "./transcription-run";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * O disparo de tarefa agendada e a transcricao no uso gratis (spec #436, ADR 0068): a vaga e tomada na transacao que cria a
 * execucao, tambem quando quem dispara e o worker.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
let warnings: string[];
const HOUR = 3600_000;
const at = (offset: number) => new Date(clock + offset);

beforeEach(() => {
  clock = Date.UTC(2026, 11, 21, 12, 0, 0);
  temp = openTempAgentsDatabase();
  warnings = [];
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000, retryDelayMs: () => 0, warn: (message) => warnings.push(message) });
});
afterEach(() => temp.cleanup());

const free = (limit: number): UsageReservation => ({ credential: "free", provider: "openrouter", model: "modelo-gratis", limit });
const hourly = (_schedule: AgentSchedule, now: Date) => new Date(now.getTime() + HOUR);

const newSchedule = (userId: string, name = "resumo") =>
  store.schedules.create({
    userId,
    agent: { name, config: { instruction: "resuma o dia" } },
    projectId: "p1",
    schedule: { mode: "repeat", every: 1, unit: "hour", timezone: "America/Sao_Paulo" },
    nextRunAt: at(-HOUR),
  });

async function claim(kind: string, runId: string): Promise<JobFence> {
  const jobs = await store.jobs.claim([kind], 10);
  const job = jobs.find((item) => item.runId === runId);
  if (!job) throw new Error("o job da execucao nao saiu da fila");
  return { jobId: job.id, fencingToken: job.fencingToken };
}

describe("o disparo agendado pelo worker", () => {
  it("conta um, e a falha do provedor depois das novas tentativas devolve a vaga", async () => {
    await newSchedule("ana");

    const [execution] = await store.schedules.claimDue({ advance: hourly, usageFor: async () => free(2), maxAttempts: 1 });

    const runId = execution?.run.id ?? "";
    expect(await store.usage.get(runId)).toMatchObject({ userId: "ana", kind: "scheduled-run", credential: "free", refundedAt: null });
    expect(await store.usage.freeUsed("ana")).toBe(1);

    await store.jobs.complete(await claim("scheduled-run", runId), { status: "failed", error: "502 upstream", retryable: true });

    expect(await store.usage.freeUsed("ana")).toBe(0);
  });

  it("sem saldo, a execucao nasce falhada com o motivo, sem nova tentativa; o proximo horario segue e os outros rodam", async () => {
    const primeira = await newSchedule("ana", "primeira");
    const segunda = await newSchedule("ana", "segunda");
    const outra = await newSchedule("bia");

    const claimed = await store.schedules.claimDue({ advance: hourly, usageFor: async () => free(1) });

    expect(claimed).toHaveLength(3);
    const runOf = (agentId: string) => claimed.find((item) => item.schedule.agentId === agentId)?.run;
    const [rodou, recusada] = [runOf(primeira.agentId), runOf(segunda.agentId)].sort((a, b) => Number(a?.status === "failed") - Number(b?.status === "failed"));
    expect(rodou).toMatchObject({ status: "queued" });
    expect(recusada).toMatchObject({ status: "failed", meta: { noRetry: true, scheduledTaskId: expect.any(String) } });
    expect(recusada?.error).toMatch(/^free_limit_reached: Você já usou os seus 1 pedidos grátis/);
    expect(recusada?.finishedAt).toEqual(at(0));
    expect(runOf(outra.agentId)).toMatchObject({ status: "queued" });
    expect(await store.usage.get(recusada?.id ?? "")).toBeUndefined();
    expect(await store.usage.freeUsed("ana")).toBe(1);
    // A recusada nao sai da fila.
    expect((await store.jobs.claim(["scheduled-run"], 10)).map((job) => job.runId).sort()).toEqual([rodou?.id, runOf(outra.agentId)?.id].sort());
    for (const agentId of [primeira.agentId, segunda.agentId]) {
      expect((await store.schedules.get(agentId, "ana"))?.nextRunAt).toEqual(at(HOUR));
    }
    expect((await store.log.read(recusada?.id ?? "", { afterSeq: 0, limit: 10 })).map((entry) => entry.type)).toEqual(["run.queued", "run.finished"]);
  });
});

describe("o \"Executar agora\"", () => {
  it("conta um, e o cancelamento antes do modelo devolve", async () => {
    const schedule = await newSchedule("ana");

    const result = await store.schedules.startExecution(schedule.agentId, "ana", { usage: free(1) });

    const runId = result.outcome === "started" ? result.run.id : "";
    expect(await store.usage.freeUsed("ana")).toBe(1);
    await store.jobs.requestCancel(runId, "ana");
    expect(await store.usage.freeUsed("ana")).toBe(0);
  });

  it("sem saldo, o pedido e recusado e nada e criado", async () => {
    await store.enqueueRun({ userId: "ana", kind: "chat-turn", usage: free(1) });
    const schedule = await newSchedule("ana");

    await expect(store.schedules.startExecution(schedule.agentId, "ana", { usage: free(1) })).rejects.toBeInstanceOf(FreeLimitReachedError);

    expect((await temp.database.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_runs WHERE kind = 'scheduled-run'`))?.n).toBe(0);
    expect((await store.schedules.get(schedule.agentId, "ana"))?.lastRunId).toBeNull();
  });
});

const VIDEO = { url: "https://www.youtube.com/watch?v=abc123def45", videoId: "abc123def45", day: "2026-12-21" };

async function transcription(userId: string, limit: number, extra: { originRunId?: string } = {}) {
  return openTranscriptionRun(store, userId, { ...VIDEO, usage: free(limit), ...extra });
}

/** O servico local entrega: a transcricao fecha concluida e a formatacao nasce junto, como a API faz. */
async function deliver(userId: string, runId: string) {
  await markTranscriptionPlaced(store, userId, runId, { readingTaskId: "t1", artifactId: "a1" });
  const [job] = await store.jobs.claim([TRANSCRIPTION_RUN_KIND], 1, { userId });
  if (!job) throw new Error("a transcricao nao saiu da fila");
  await store.jobs.complete(
    { jobId: job.id, fencingToken: job.fencingToken },
    { status: "succeeded", result: {} },
    { followUp: { userId, kind: TRANSCRIPTION_FORMAT_RUN_KIND, externalKey: runId, payload: { transcriptionRunId: runId, artifactId: "a1" } } },
  );
  const format = await store.runs.findByExternalKey(userId, TRANSCRIPTION_FORMAT_RUN_KIND, runId);
  if (!format) throw new Error("a formatacao nao nasceu");
  return format.id;
}

describe("a transcricao pedida", () => {
  it("conta um, e a mesma que ainda espera nao conta outra", async () => {
    const first = await transcription("ana", 2);
    const again = await transcription("ana", 2);

    expect(again.run.id).toBe(first.run.id);
    expect(await store.usage.get(first.run.id)).toMatchObject({ kind: "transcription", credential: "free", counted: true });
    expect(await store.usage.freeUsed("ana")).toBe(1);
  });

  it("sem saldo, o pedido e recusado e nada e criado", async () => {
    await store.enqueueRun({ userId: "ana", kind: "chat-turn", usage: free(1) });

    await expect(transcription("ana", 1)).rejects.toBeInstanceOf(FreeLimitReachedError);

    expect((await temp.database.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_runs WHERE kind = 'transcription'`))?.n).toBe(0);
  });

  it("o video que o servico local recusa devolve a vaga, sem aviso de motivo desconhecido", async () => {
    const { run } = await transcription("ana", 1);
    await markTranscriptionPlaced(store, "ana", run.id, { readingTaskId: "t1", artifactId: "a1" });
    const [job] = await store.jobs.claim([TRANSCRIPTION_RUN_KIND], 1);

    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "failed", error: "private", retryable: false });

    expect(await store.usage.freeUsed("ana")).toBe(0);
    expect(warnings).toEqual([]);
  });

  it("cancelada antes da entrega devolve a vaga", async () => {
    const { run } = await transcription("ana", 1);

    await store.jobs.requestCancel(run.id, "ana", { immediate: true });

    expect(await store.usage.freeUsed("ana")).toBe(0);
  });

  it("com o documento formatado, a vaga fica gasta", async () => {
    const { run } = await transcription("ana", 1);
    const formatId = await deliver("ana", run.id);
    await store.jobs.complete(await claim(TRANSCRIPTION_FORMAT_RUN_KIND, formatId), { status: "succeeded", result: {} });

    expect(await store.usage.freeUsed("ana")).toBe(1);
  });

  it.each([
    ["a formatacao falha", "A formatação da transcrição falhou"],
    ["o modelo recusa por dado sensivel", "sensitive_data: não"],
  ])("sem documento porque %s, a vaga volta, mesmo depois de chamar o modelo", async (_name, error) => {
    const { run } = await transcription("ana", 1);
    const formatId = await deliver("ana", run.id);
    const fence = await claim(TRANSCRIPTION_FORMAT_RUN_KIND, formatId);
    await store.usage.takeStep(run.id, 30);

    await store.jobs.complete(fence, { status: "failed", error, retryable: false });

    expect(await store.usage.freeUsed("ana")).toBe(0);
    expect(warnings).toEqual([]);
  });

  it("a formatacao cancelada depois de chamar o modelo tambem devolve", async () => {
    const { run } = await transcription("ana", 1);
    const formatId = await deliver("ana", run.id);
    await store.usage.takeStep(run.id, 30);

    await store.jobs.requestCancel(formatId, "ana");

    expect(await store.usage.freeUsed("ana")).toBe(0);
  });
});

describe("a mensagem que e so o link", () => {
  const turn = async (text: string, limit: number) =>
    (await store.enqueueRun({ userId: "ana", kind: "chat-turn", payload: { text, route: "steps" }, usage: free(limit) })).run;

  it.each([VIDEO.url, `  https://youtu.be/${VIDEO.videoId}?si=x \n`])("conta como uma transcricao, e nao tambem como mensagem (%s)", async (text) => {
    const message = await turn(text, 1);

    const { run } = await transcription("ana", 1, { originRunId: message.id });

    expect(await store.usage.freeUsed("ana")).toBe(1);
    expect(await store.usage.get(message.id)).toMatchObject({ credential: "free", counted: false });
    expect(await store.usage.get(run.id)).toMatchObject({ kind: "transcription", counted: true });
    // A mensagem segue no modelo do app: o registro dela ainda paga os passos.
    expect(await store.usage.takeStep(message.id, 30)).toBe(true);
    // Sem documento a transcricao devolve a vaga dela, e a mensagem, que ja gastou um passo do app, volta a contar.
    await store.jobs.requestCancel(run.id, "ana", { immediate: true });
    expect(await store.usage.freeUsed("ana")).toBe(1);
    expect(await store.usage.get(message.id)).toMatchObject({ counted: true });
  });

  it("com texto alem do link, a mensagem e a transcricao contam", async () => {
    const message = await turn(`guarda esse video ${VIDEO.url}`, 2);

    await transcription("ana", 2, { originRunId: message.id });

    expect(await store.usage.freeUsed("ana")).toBe(2);
  });

  describe("a transcricao sem documento devolve a vaga dela e a mensagem volta a contar", () => {
    /** A pessoa tem uma vaga de duas gasta; manda so o link e o turno do agente pede a transcricao. */
    async function linkWithTranscription() {
      await store.enqueueRun({ userId: "ana", kind: "chat-turn", payload: { text: "oi" }, usage: free(2) });
      const message = await turn(VIDEO.url, 2);
      const { run } = await transcription("ana", 2, { originRunId: message.id });
      expect(await store.usage.freeUsed("ana")).toBe(2);
      return { message, transcriptionId: run.id };
    }
    const finishMessage = async (messageId: string) =>
      store.jobs.complete(await claim("chat-turn", messageId), { status: "succeeded", result: {} });

    it("cancelada pela pessoa: o turno pago da mensagem passa a contar, e o laco nao e de graca", async () => {
      const { message, transcriptionId } = await linkWithTranscription();
      expect(await store.usage.takeStep(message.id, 30)).toBe(true);

      await store.jobs.requestCancel(transcriptionId, "ana", { immediate: true });

      expect(await store.usage.freeUsed("ana")).toBe(2);
      await expect(turn(VIDEO.url, 2)).rejects.toBeInstanceOf(FreeLimitReachedError);
    });

    it("com o servico local recusando o video (privado), a mensagem que terminou antes passa a contar", async () => {
      const { message, transcriptionId } = await linkWithTranscription();
      await store.usage.takeStep(message.id, 30);
      await store.jobs.complete(await claim("chat-turn", message.id), { status: "succeeded", result: {} });
      await markTranscriptionPlaced(store, "ana", transcriptionId, { readingTaskId: "t1", artifactId: "a1" });
      const [job] = await store.jobs.claim([TRANSCRIPTION_RUN_KIND], 1);

      await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "failed", error: "private", retryable: false });

      expect(await store.usage.freeUsed("ana")).toBe(2);
      expect(await store.usage.get(message.id)).toMatchObject({ counted: true, refundedAt: null });
    });

    it("a formatacao que falha tambem devolve a vaga da transcricao, e a mensagem conta", async () => {
      const { message, transcriptionId } = await linkWithTranscription();
      await store.usage.takeStep(message.id, 30);
      const formatId = await deliver("ana", transcriptionId);

      await store.jobs.complete(await claim(TRANSCRIPTION_FORMAT_RUN_KIND, formatId), { status: "failed", error: "A formatação da transcrição falhou", retryable: false });

      expect(await store.usage.freeUsed("ana")).toBe(2);
    });

    it("o turno da mensagem devolvido antes da transcricao (cancelado antes do modelo) nao volta a contar", async () => {
      const { message, transcriptionId } = await linkWithTranscription();

      await store.jobs.requestCancel(message.id, "ana", { immediate: true });
      await store.jobs.requestCancel(transcriptionId, "ana", { immediate: true });

      expect(await store.usage.freeUsed("ana")).toBe(1);
      expect(await store.usage.get(message.id)).toMatchObject({ counted: false });
    });

    it("o turno da mensagem devolvido depois da transcricao devolve a vaga que voltou a contar", async () => {
      const { message, transcriptionId } = await linkWithTranscription();

      await store.jobs.requestCancel(transcriptionId, "ana", { immediate: true });
      expect(await store.usage.freeUsed("ana")).toBe(2);
      await store.jobs.requestCancel(message.id, "ana", { immediate: true });

      expect(await store.usage.freeUsed("ana")).toBe(1);
    });

    it("com o documento pronto a mensagem segue sem contar: uma vaga so, em qualquer ordem de termino", async () => {
      const { message, transcriptionId } = await linkWithTranscription();
      await store.usage.takeStep(message.id, 30);
      await finishMessage(message.id);
      const formatId = await deliver("ana", transcriptionId);
      await store.jobs.complete(await claim(TRANSCRIPTION_FORMAT_RUN_KIND, formatId), { status: "succeeded", result: {} });

      // A vaga que ja estava gasta e a da transcricao: a mensagem nao e uma terceira.
      expect(await store.usage.freeUsed("ana")).toBe(2);
      expect(await store.usage.get(message.id)).toMatchObject({ counted: false });
    });

    it("duas transcricoes do mesmo link: so volta a contar quando nenhuma conta mais", async () => {
      const { message, transcriptionId } = await linkWithTranscription();
      await store.usage.takeStep(message.id, 30);
      const formatId = await deliver("ana", transcriptionId);
      await store.jobs.complete(await claim(TRANSCRIPTION_FORMAT_RUN_KIND, formatId), { status: "succeeded", result: {} });
      const second = await transcription("ana", 3, { originRunId: message.id });

      await store.jobs.requestCancel(second.run.id, "ana", { immediate: true });

      expect(await store.usage.freeUsed("ana")).toBe(2);
      expect(await store.usage.get(message.id)).toMatchObject({ counted: false });
    });
  });
});

describe("o que o gratis atende sem gastar", () => {
  it("o registro coberto nao conta, paga passos e nao e devolvido", async () => {
    const { run } = await store.enqueueRun({ userId: "ana", kind: "food-generation" });

    await store.usage.cover({ runId: run.id, userId: "ana", kind: "food-generation", provider: "openrouter", model: "modelo-gratis" });
    await store.usage.cover({ runId: run.id, userId: "ana", kind: "food-generation", provider: "openrouter", model: "modelo-gratis" });

    expect(await store.usage.get(run.id)).toMatchObject({ credential: "free", counted: false, steps: 0 });
    expect(await store.usage.freeUsed("ana")).toBe(0);
    expect(await store.usage.takeStep(run.id, 30)).toBe(true);
    await store.jobs.requestCancel(run.id, "ana");
    expect(await store.usage.get(run.id)).toMatchObject({ refundedAt: null });
  });
});
