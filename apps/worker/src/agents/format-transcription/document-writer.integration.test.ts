import { Artifact, type ArtifactModel, Task } from "@repo/domain";
import { SqliteArtifactRepository, SqliteEntityBatchWriter, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentWriteKey } from "../domain-capability/domain-capability";
import { createDomainDocumentWriter, DOCUMENT_KEY } from "./document-writer";
import { composeVideoArticle } from "./video-article";

/**
 * A porta que poe o documento da transcricao na Leitura diaria, sobre o `app.db` de verdade: as mesmas situacoes que o
 * `DailyReadingGate` da API cobre no pedido de transcricao (o documento do pedido some, a leitura some, a pessoa mexeu no
 * texto), mais a prova de que a escrita da execucao nao duplica.
 */
let ctx: SqliteTestContext;
let tasks: SqliteTaskRepository;
let artifacts: SqliteArtifactRepository;
const USER = "u1";
const DAY = "2026-08-17";
const VIDEO = { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", videoId: "dQw4w9WgXcQ" };
const WRITER: ArtifactModel = { provider: "anthropic", model: "claude-haiku-5-5" };
const NOW = new Date("2026-08-17T15:00:00.000Z");

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  tasks = new SqliteTaskRepository(ctx.db);
  artifacts = new SqliteArtifactRepository(ctx.db);
}, 60_000);
beforeEach(async () => {
  await ctx.reset();
});
afterAll(async () => {
  await ctx?.stop();
});

const writer = () => createDomainDocumentWriter({ appDatabase: ctx.database, clock: () => NOW });
const batch = () => new SqliteEntityBatchWriter(ctx.db);

/** O pedido como o deixa a criacao dele: a leitura do dia ligada ao documento provisorio. */
async function seedRequest(options: { readingStatus?: "todo" | "done" } = {}) {
  const provisional = composeVideoArticle(VIDEO, "Transcrição na fila");
  const artifact = Artifact.create({
    userId: USER, name: provisional.name, type: provisional.type, data: { body: provisional.body },
  });
  const reading = Task.create({
    userId: USER, name: "Leitura diária", status: options.readingStatus ?? "todo", startedAt: new Date("2026-08-17T21:00:00.000Z"),
    finishedAt: options.readingStatus === "done" ? NOW : undefined,
    artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
  });
  await batch().commit({ userId: USER, origin: "person", artifacts: [{ op: "create", entity: artifact }], tasks: [{ op: "create", entity: reading }] });
  return { artifactId: artifact.id, readingId: reading.id };
}

const article = (text = "## Transcrição\n\nOi") => composeVideoArticle(VIDEO, text, { title: "Entrevista longa", byline: "Canal" });
const input = (artifactId: string, overrides: Partial<Parameters<ReturnType<typeof writer>["place"]>[0]> = {}) => ({
  userId: USER, runId: "run-1", day: DAY, artifactId, article: article(), writer: WRITER, ...overrides,
});
const bodyOf = async (id: string) => {
  const found = await artifacts.findById(id);
  if (!found) throw new Error(`sem documento ${id}`);
  return (found.data as { body: string }).body;
};
const rows = (table: string) => ctx.query<{ id: string; created_by_run_id: string | null; idempotency_key: string | null }>(
  `SELECT id, created_by_run_id, idempotency_key FROM ${table} WHERE deleted_at IS NULL AND user_id = '${USER}'`,
);

describe("pôr o documento da transcrição na Leitura diária", () => {
  it("atualiza o documento do pedido no lugar, assina a IA e devolve a leitura, mesmo concluída, para a fazer", async () => {
    const { artifactId, readingId } = await seedRequest({ readingStatus: "done" });

    const placed = await writer().place(input(artifactId));

    expect(placed).toMatchObject({ artifactId, readingTaskId: readingId, artifactCreated: false, readingCreated: false, changed: true });
    const saved = await artifacts.findById(artifactId);
    expect(saved?.name).toBe("Transcrição do vídeo Entrevista longa");
    expect(saved?.model).toEqual(WRITER);
    expect(await bodyOf(artifactId)).toContain("## Transcrição\n\nOi");
    expect(await tasks.findById(readingId)).toMatchObject({ status: "todo", finishedAt: undefined });
    expect((await rows("artifacts")).rowCount).toBe(1);
  });

  it("repetir a mesma escrita (o retry, o worker atrasado) não muda nada: nem a revisão, nem a leitura que a pessoa concluiu", async () => {
    const { artifactId, readingId } = await seedRequest();
    await writer().place(input(artifactId));
    const revision = (await artifacts.findById(artifactId))?.revision;
    const reading = await tasks.findById(readingId);
    if (!reading) throw new Error("sem leitura");
    await tasks.update(reading.revise({ status: "done", finishedAt: NOW }, NOW), USER, reading.revision);

    const again = await writer().place(input(artifactId));

    expect(again).toMatchObject({ artifactId, changed: false });
    expect((await artifacts.findById(artifactId))?.revision).toBe(revision);
    expect(await tasks.findById(readingId)).toMatchObject({ status: "done" });
  });

  it("o documento do pedido foi apagado: nasce outro, com a execução e a chave, ligado à leitura", async () => {
    const { artifactId, readingId } = await seedRequest();
    await artifacts.delete(artifactId, USER);

    const placed = await writer().place(input(artifactId));

    expect(placed.artifactCreated).toBe(true);
    expect(placed.artifactId).not.toBe(artifactId);
    expect(await bodyOf(placed.artifactId)).toContain("## Transcrição");
    const created = await artifacts.findById(placed.artifactId);
    expect(created).toMatchObject({ createdByRunId: "run-1", idempotencyKey: agentWriteKey("run-1", DOCUMENT_KEY) });
    expect((await tasks.findById(readingId))?.artifactLinks.map((link) => link.artifactId)).toContain(placed.artifactId);
  });

  it("a mesma escrita depois de o documento ter nascido atualiza o que nasceu, sem um segundo", async () => {
    const { artifactId } = await seedRequest();
    await artifacts.delete(artifactId, USER);
    const first = await writer().place(input(artifactId));

    const second = await writer().place(input(artifactId, { article: article("## Transcrição\n\nOutro") }));

    expect(second).toMatchObject({ artifactId: first.artifactId, artifactCreated: false });
    expect((await rows("artifacts")).rows.filter((row) => row.created_by_run_id === "run-1")).toHaveLength(1);
  });

  it("a leitura e o documento foram apagados: nasce outra leitura, a fazer, com o documento novo, os dois com a execução", async () => {
    const { artifactId, readingId } = await seedRequest();
    await artifacts.delete(artifactId, USER);
    await tasks.delete(readingId, USER);

    const placed = await writer().place(input(artifactId));

    expect(placed).toMatchObject({ readingCreated: true, artifactCreated: true });
    const reading = await tasks.findById(placed.readingTaskId);
    expect(reading).toMatchObject({ name: "Leitura diária", status: "todo", createdByRunId: "run-1" });
    expect(reading?.idempotencyKey).toBe(agentWriteKey("run-1", DOCUMENT_KEY, 1));
    expect(reading?.artifactLinks.map((link) => link.artifactId)).toEqual([placed.artifactId]);
    expect(await artifacts.findById(placed.artifactId)).toMatchObject({ createdByRunId: "run-1" });
  });

  it("a pessoa tirou a linha da fonte do documento: é ele que a formatação atualiza, não outro", async () => {
    const { artifactId } = await seedRequest();
    const saved = await artifacts.findById(artifactId);
    if (!saved) throw new Error("sem documento");
    await artifacts.update(saved.revise({ data: { body: "Minhas anotações" } }), USER, saved.revision);

    const placed = await writer().place(input(artifactId));

    expect(placed).toMatchObject({ artifactId, artifactCreated: false });
    expect(await bodyOf(artifactId)).toContain("## Transcrição");
    expect((await rows("artifacts")).rowCount).toBe(1);
  });

  it("o documento de outra pessoa nunca é tocado", async () => {
    const { artifactId } = await seedRequest();

    const placed = await writer().place(input(artifactId, { userId: "u2" }));

    expect(placed.artifactCreated).toBe(true);
    expect(await bodyOf(artifactId)).toContain("Transcrição na fila");
  });
});
