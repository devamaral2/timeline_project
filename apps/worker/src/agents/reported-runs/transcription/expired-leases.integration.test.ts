import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentsStore, markTranscriptionPlaced, openAgentsDatabase, openTranscriptionRun, openUpToDateAgentsDatabase,
  TRANSCRIPTION_AWAITING_PHASE, TRANSCRIPTION_MAX_ATTEMPTS, TRANSCRIPTION_RUN_KIND,
} from "@repo/agents/store";
import { Artifact, Task } from "@repo/domain";
import { SqliteArtifactRepository, SqliteEntityBatchWriter, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { createDomainDocumentWriter } from "../../format-transcription/document-writer";
import { composeVideoArticle } from "../../format-transcription/video-article";
import { createExpiredLeasesFeature, LEASE_EXPIRED_NOTICE } from "./expired-leases";
import { SweepExpiredTranscriptionLeasesUseCase } from "./sweep-expired-leases";

/**
 * O servico local reservou o pedido e sumiu, reserva apos reserva: sem ninguem chamando a reserva da API, o lease vencido nao
 * era recuperado e o pedido ficava `running` para sempre. A varredura do worker o falha e o documento diz o motivo.
 */
const USER = "u1";
const DAY = "2026-12-12";
const VIDEO = { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", videoId: "dQw4w9WgXcQ", day: DAY };
const LEASE_MS = 1000;
const quiet = { warn() {}, error() {} };
let ctx: SqliteTestContext;
let dir: string;
let store: AgentsStore;
let clock: number;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
}, 60_000);
beforeEach(async () => {
  await ctx.reset();
  dir = mkdtempSync(join(tmpdir(), "worker-leases-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  clock = Date.UTC(2026, 11, 12, 12, 0, 0);
  store = new AgentsStore(openUpToDateAgentsDatabase(path), { now: () => new Date(clock) });
});
afterEach(() => {
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});
afterAll(async () => {
  await ctx?.stop();
});

/** O pedido como a API o deixa: a execucao esperando o servico local e o documento "na fila" na leitura do dia. */
async function seedRequest() {
  const provisional = composeVideoArticle(VIDEO, "Transcrição na fila");
  const artifact = Artifact.create({ userId: USER, name: provisional.name, type: provisional.type, data: { body: provisional.body } });
  const reading = Task.create({
    userId: USER, name: "Leitura diária", status: "done", startedAt: new Date("2026-12-12T21:00:00.000Z"), finishedAt: new Date(clock),
    artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
  });
  await new SqliteEntityBatchWriter(ctx.db).commit({ userId: USER, origin: "person", artifacts: [{ op: "create", entity: artifact }], tasks: [{ op: "create", entity: reading }] });
  const { run } = await openTranscriptionRun(store, USER, VIDEO);
  await markTranscriptionPlaced(store, USER, run.id, { readingTaskId: reading.id, artifactId: artifact.id });
  return { run, artifactId: artifact.id, readingId: reading.id };
}
const reserve = () => store.jobs.claim([TRANSCRIPTION_RUN_KIND], 1, { userId: USER, phase: TRANSCRIPTION_AWAITING_PHASE, leaseMs: LEASE_MS });
const sweep = () => new SweepExpiredTranscriptionLeasesUseCase(store, createDomainDocumentWriter({ appDatabase: ctx.database })).execute();

test("o lease vencido na ultima reserva falha o pedido sem ninguem reservar, e o documento diz o motivo", async () => {
  const { run, artifactId, readingId } = await seedRequest();
  for (let attempt = 1; attempt <= TRANSCRIPTION_MAX_ATTEMPTS; attempt += 1) {
    expect(await reserve()).toHaveLength(1);
    clock += LEASE_MS + 1;
    // As reservas anteriores voltam para a fila pela propria varredura; so a ultima falha o pedido.
    if (attempt < TRANSCRIPTION_MAX_ATTEMPTS) expect(await sweep()).toEqual({ failed: 0 });
  }

  expect(await sweep()).toEqual({ failed: 1 });

  const failed = await store.runs.get(run.id);
  expect(failed).toMatchObject({ status: "failed", meta: { noticePlaced: true, artifactId, readingTaskId: readingId } });
  const document = await new SqliteArtifactRepository(ctx.db).findById(artifactId);
  expect((document as unknown as { data: { body: string } }).data.body).toContain(LEASE_EXPIRED_NOTICE);
  expect(await new SqliteTaskRepository(ctx.db).findById(readingId)).toMatchObject({ status: "todo" });
  expect(await sweep()).toEqual({ failed: 0 });
});

test("o lease ainda valido nao e tocado", async () => {
  const { run } = await seedRequest();
  await reserve();

  expect(await sweep()).toEqual({ failed: 0 });

  expect(await store.runs.get(run.id)).toMatchObject({ status: "running" });
});

test("a feature varre sozinha", async () => {
  const { run } = await seedRequest();
  for (let attempt = 1; attempt <= TRANSCRIPTION_MAX_ATTEMPTS; attempt += 1) {
    await reserve();
    clock += LEASE_MS + 1;
    if (attempt < TRANSCRIPTION_MAX_ATTEMPTS) await store.jobs.recover({ kinds: [TRANSCRIPTION_RUN_KIND] });
  }
  const feature = createExpiredLeasesFeature({ store, writer: createDomainDocumentWriter({ appDatabase: ctx.database }), logger: quiet, intervalMs: 10 });

  await feature.start();
  try {
    const deadline = Date.now() + 5_000;
    while ((await store.runs.get(run.id))?.status !== "failed" && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    await feature.stop();
  }

  expect(await store.runs.get(run.id)).toMatchObject({ status: "failed", meta: { noticePlaced: true } });
});
