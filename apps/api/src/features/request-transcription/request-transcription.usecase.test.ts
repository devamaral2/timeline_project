import { afterEach, expect, test } from "vitest";
import { AgentsStoreTranscriptionRuns } from "../../api-core/transcription/agents-store-transcription-runs";
import { openTempAgentsStore } from "@repo/agents/store/testing";
import { TRANSCRIPTION_RUN_KIND } from "../../api-core/transcription/transcription-runs";
import { InMemoryTaskCardQuery } from "../../api-core/tasks/testing/in-memory-task-card.query";
import { createTasksKit, type TasksKitOptions } from "../../api-core/tasks/testing/in-memory-tasks-kit";
import { Artifact, Task, TaskValidationError } from "@repo/domain";
import { DailyReadingGate } from "../../api-core/tasks/daily-reading.gate";
import { RequestTranscriptionUseCase } from "./request-transcription.usecase";

const actor = { userId: "auth-user-1" };
// 17/08/2026, 12:00 em Sao Paulo.
const now = new Date("2026-08-17T15:00:00.000Z");
// 17/08/2026, 18:00 em Sao Paulo.
const sixPm = new Date("2026-08-17T21:00:00.000Z");

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const QUEUE_BODY = `Fonte: [YouTube](${VIDEO})\n\nTranscrição na fila\n`;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup(options: TasksKitOptions = {}) {
  const kit = createTasksKit({ ...options, clock: () => now });
  const temp = openTempAgentsStore({ now: () => now });
  cleanups.push(temp.cleanup);
  const runs = new AgentsStoreTranscriptionRuns(temp.store, async () => ({ credential: "own" }));
  const gate = new DailyReadingGate(
    new InMemoryTaskCardQuery(kit.database),
    kit.artifactRepository,
    kit.artifactBuilder,
    kit.createTask,
    kit.batchWriter,
    undefined,
    () => now,
  );
  const useCase = new RequestTranscriptionUseCase(gate, runs);
  return { ...kit, useCase, runs, store: temp.store };
}

function reading(overrides: Partial<Parameters<typeof Task.create>[0]> = {}): Task {
  return Task.create({ id: "hoje", userId: actor.userId, name: "Leitura diária", startedAt: new Date("2026-08-17T11:00:00.000Z"), ...overrides });
}

const bodyOf = (artifact: Artifact | null) => (artifact?.data as { body?: string } | undefined)?.body;

/** As execuções `transcription` da pessoa, da mais antiga à mais nova. */
const runsOf = async (store: ReturnType<typeof setup>["store"], userId = actor.userId) =>
  (await store.runs.list(userId, { kind: TRANSCRIPTION_RUN_KIND, limit: 50 })).reverse();

test("sem a leitura do dia, ela nasce a fazer às 18h, com o documento na fila e a execução aguardando, e nenhuma linha de execução de agente", async () => {
  const { useCase, taskRepository, artifactRepository, batchWriter, database, store } = setup();

  const result = await useCase.execute({ url: VIDEO }, actor);

  expect(result.created).toBe(true);
  expect(batchWriter.commits).toHaveLength(1);

  const readingTask = await taskRepository.findById(result.taskId);
  expect(readingTask).toMatchObject({
    userId: actor.userId,
    name: "Leitura diária",
    status: "todo",
    startedAt: sixPm,
    artifactLinks: [{ artifactId: result.artifactId, relation: "creates", fromRecurrence: false }],
  });

  const artifact = await artifactRepository.findById(result.artifactId);
  expect(artifact).toMatchObject({ userId: actor.userId, type: "youtube_transcript", createdByRunId: result.requestId });
  expect(bodyOf(artifact)).toBe(QUEUE_BODY);

  // O pedido é a execução do agents.db; o app.db não ganha linha de execução de agente (D9).
  expect(database.tasks).toHaveLength(1);
  expect(await store.runs.get(result.requestId)).toMatchObject({
    userId: actor.userId,
    kind: TRANSCRIPTION_RUN_KIND,
    status: "queued",
    phase: "awaiting_transcription",
    externalKey: "2026-08-17:dQw4w9WgXcQ:1",
    payload: { url: VIDEO },
    meta: { day: "2026-08-17", videoId: "dQw4w9WgXcQ", readingTaskId: result.taskId, artifactId: result.artifactId },
  });
  expect(await store.jobs.forRun(result.requestId)).toMatchObject({ kind: TRANSCRIPTION_RUN_KIND, status: "queued" });
});

test("com a leitura do dia concluída, o pedido a devolve para a fazer e liga o documento a ela, sem criar outra", async () => {
  const { useCase, database, taskRepository } = setup({
    tasks: [reading({ status: "done", finishedAt: new Date("2026-08-17T12:00:00.000Z") })],
  });

  const result = await useCase.execute({ url: VIDEO }, actor);

  expect(result).toMatchObject({ taskId: "hoje", created: true });
  const revised = await taskRepository.findById("hoje");
  expect(revised).toMatchObject({
    status: "todo",
    startedAt: new Date("2026-08-17T11:00:00.000Z"),
    artifactLinks: [{ artifactId: result.artifactId, relation: "creates" }],
    revision: 2,
  });
  expect(revised?.finishedAt).toBeUndefined();
  expect(database.tasks).toHaveLength(1);
});

test("o mesmo vídeo no mesmo dia, com o pedido esperando o serviço local, devolve o pedido que existe e não grava nada", async () => {
  const { useCase, batchWriter, database, store } = setup();
  const first = await useCase.execute({ url: VIDEO }, actor);
  const commits = batchWriter.commits.length;

  const again = await useCase.execute({ url: "https://youtu.be/dQw4w9WgXcQ?t=90" }, actor);

  expect(again).toEqual({ ...first, created: false });
  expect(batchWriter.commits).toHaveLength(commits);
  expect(database.artifacts).toHaveLength(1);
  expect(await runsOf(store)).toHaveLength(1);
});

test("o mesmo vídeo no mesmo dia, com a transcrição entregue e a formatação aberta, devolve o mesmo pedido", async () => {
  const { useCase, runs, store } = setup();
  const first = await useCase.execute({ url: VIDEO }, actor);
  const reservation = await runs.reserve(actor.userId);
  if (!reservation) throw new Error("sem reserva");
  await runs.accept(actor.userId, {
    requestId: first.requestId,
    leaseToken: reservation.leaseToken,
    result: { video: { title: "t", channel: "c", durationSeconds: 1, description: "", chapters: [] }, source: "whisper", segments: [], hotMoments: [], comments: [] },
    artifactId: first.artifactId,
  });

  const again = await useCase.execute({ url: VIDEO }, actor);

  expect(again).toEqual({ ...first, created: false });
  expect(await runsOf(store)).toHaveLength(1);
});

test.each(["succeeded-formatted", "failed"] as const)(
  "o mesmo vídeo no mesmo dia, com o pedido já terminado (%s), cria outro pedido que atualiza o mesmo documento e devolve a leitura para a fazer",
  async (ending) => {
    const { useCase, runs, store, database, artifactRepository, taskRepository } = setup();
    const first = await useCase.execute({ url: VIDEO }, actor);
    const reservation = await runs.reserve(actor.userId);
    if (!reservation) throw new Error("sem reserva");
    if (ending === "failed") {
      await runs.reject(actor.userId, { requestId: first.requestId, leaseToken: reservation.leaseToken, code: "private" });
    } else {
      await runs.accept(actor.userId, {
        requestId: first.requestId,
        leaseToken: reservation.leaseToken,
        result: { video: { title: "t", channel: "c", durationSeconds: 1, description: "", chapters: [] }, source: "whisper", segments: [], hotMoments: [], comments: [] },
        artifactId: first.artifactId,
      });
      // O worker fechou a formatação.
      const format = await store.runs.findByExternalKey(actor.userId, "transcription-format", first.requestId);
      if (!format) throw new Error("sem formatação");
      const [job] = await store.jobs.claim(["transcription-format"], 1);
      await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded", result: {} });
    }
    const readingTask = await taskRepository.findById(first.taskId);
    if (!readingTask) throw new Error("sem leitura");
    database.tasks = database.tasks.map((task) => (task.id === readingTask.id ? readingTask.revise({ status: "done", finishedAt: now }, now) : task));
    const document = await artifactRepository.findById(first.artifactId);
    if (!document) throw new Error("o documento não foi criado");
    await artifactRepository.update(document.revise({ data: { body: `Fonte: [YouTube](${VIDEO})\n\nTexto pronto.\n` } }), actor.userId, 1);

    const second = await useCase.execute({ url: VIDEO }, actor);

    expect(second).toMatchObject({ created: true, taskId: first.taskId, artifactId: first.artifactId });
    expect(second.requestId).not.toBe(first.requestId);
    expect(database.artifacts).toHaveLength(1);
    expect(bodyOf(await artifactRepository.findById(first.artifactId))).toBe(QUEUE_BODY);
    expect((await store.runs.get(second.requestId))?.externalKey).toBe("2026-08-17:dQw4w9WgXcQ:2");
    const revised = await taskRepository.findById(first.taskId);
    expect(revised).toMatchObject({ status: "todo" });
    expect(revised?.finishedAt).toBeUndefined();
    expect(await runsOf(store)).toHaveLength(2);
  },
);

test("a queda entre a execução e o documento: o pedido repetido grava o documento e liga a execução a ele", async () => {
  const { useCase, runs, store, artifactRepository, database } = setup();
  // A execução nasceu (placing) e a queda veio antes do documento.
  const opened = await runs.open(actor.userId, { url: VIDEO, videoId: "dQw4w9WgXcQ", day: "2026-08-17" });
  expect(opened.created).toBe(true);
  expect(database.artifacts).toEqual([]);

  const again = await useCase.execute({ url: VIDEO }, actor);

  expect(again).toMatchObject({ requestId: opened.requestId, created: false });
  expect(bodyOf(await artifactRepository.findById(again.artifactId))).toBe(QUEUE_BODY);
  expect((await artifactRepository.findById(again.artifactId))?.createdByRunId).toBe(opened.requestId);
  expect(await store.runs.get(opened.requestId)).toMatchObject({
    phase: "awaiting_transcription",
    meta: { readingTaskId: again.taskId, artifactId: again.artifactId },
  });
  expect(await runsOf(store)).toHaveLength(1);
});

test("a execução em placing não é reservada pelo serviço local", async () => {
  const { runs } = setup();
  await runs.open(actor.userId, { url: VIDEO, videoId: "dQw4w9WgXcQ", day: "2026-08-17" });

  await expect(runs.reserve(actor.userId)).resolves.toBeUndefined();
});

test("o pedido em aberto de outro dia não vale: o vídeo pedido hoje vai para a leitura de hoje", async () => {
  const { useCase, runs } = setup();
  const yesterday = await runs.open(actor.userId, { url: VIDEO, videoId: "dQw4w9WgXcQ", day: "2026-08-16" });

  const result = await useCase.execute({ url: VIDEO }, actor);

  expect(result.created).toBe(true);
  expect(result.requestId).not.toBe(yesterday.requestId);
});

test("o pedido em aberto de outra pessoa não vale", async () => {
  const { useCase } = setup();
  const first = await useCase.execute({ url: VIDEO }, actor);

  const other = await useCase.execute({ url: VIDEO }, { userId: "auth-user-2" });

  expect(other.created).toBe(true);
  expect(other.requestId).not.toBe(first.requestId);
  expect(other.taskId).not.toBe(first.taskId);
});

test("outro vídeo no mesmo dia vira outro documento e outro pedido na mesma leitura", async () => {
  const { useCase, taskRepository } = setup();
  const first = await useCase.execute({ url: VIDEO }, actor);

  const second = await useCase.execute({ url: "https://www.youtube.com/shorts/abcdefghijk" }, actor);

  expect(second).toMatchObject({ created: true, taskId: first.taskId });
  expect(second.artifactId).not.toBe(first.artifactId);
  expect((await taskRepository.findById(first.taskId))?.artifactLinks.map((link) => link.artifactId)).toEqual([first.artifactId, second.artifactId]);
});

test("dois cliques ao mesmo tempo no mesmo vídeo dão um pedido só", async () => {
  const { useCase, database, store } = setup();

  const [first, second] = await Promise.all([useCase.execute({ url: VIDEO }, actor), useCase.execute({ url: VIDEO }, actor)]);

  expect([first.created, second.created]).toEqual([true, false]);
  expect(second.requestId).toBe(first.requestId);
  expect(database.artifacts).toHaveLength(1);
  expect(await runsOf(store)).toHaveLength(1);
});

test.each([
  "https://www.youtube.com/@canal",
  "https://www.youtube.com/playlist?list=PL123",
  "https://www.youtube.com/results?search_query=juros",
  "https://www.youtube.com/watch?v=curto",
  "https://vimeo.com/123456789",
  "chrome://extensions",
  "não é endereço",
])("%s é recusado antes de qualquer gravação", async (url) => {
  const { useCase, batchWriter, store } = setup();

  await expect(useCase.execute({ url }, actor)).rejects.toThrow(TaskValidationError);
  expect(batchWriter.commits).toEqual([]);
  expect(await runsOf(store)).toEqual([]);
});

test("se a gravação do documento falha, fica a execução em placing, sem documento, e o próximo pedido a conclui", async () => {
  const { useCase, batchWriter, database, store } = setup();
  const commit = batchWriter.commit.bind(batchWriter);
  batchWriter.commit = async () => {
    batchWriter.commit = commit;
    throw new Error("banco fora do ar");
  };

  await expect(useCase.execute({ url: VIDEO }, actor)).rejects.toThrow("banco fora do ar");
  expect(database.artifacts).toEqual([]);
  const [orphan] = await runsOf(store);
  expect(orphan).toMatchObject({ status: "queued", phase: "placing" });

  const retried = await useCase.execute({ url: VIDEO }, actor);

  expect(retried).toMatchObject({ requestId: orphan?.id, created: false });
  expect(await store.runs.get(retried.requestId)).toMatchObject({ phase: "awaiting_transcription" });
  expect(await runsOf(store)).toHaveLength(1);
});

test("o título, as tags e os metadados entram no documento, também quando o vídeo já estava na fila", async () => {
  const { useCase, artifactRepository } = setup();
  const first = await useCase.execute({ url: VIDEO, title: " Entrevista ", tags: ["clippings"], metadata: { author: "AntiCast" } }, actor);
  expect(await artifactRepository.findById(first.artifactId)).toMatchObject({
    name: "Entrevista", tags: ["clippings"], data: { body: QUEUE_BODY, metadata: { author: "AntiCast" } },
  });

  const again = await useCase.execute({ url: VIDEO, tags: ["rádio"] }, actor);
  expect(again).toMatchObject({ created: false, artifactId: first.artifactId });
  expect(await artifactRepository.findById(first.artifactId)).toMatchObject({
    name: "Entrevista", tags: ["clippings", "rádio"], data: { body: QUEUE_BODY, metadata: { author: "AntiCast" } },
  });
});
