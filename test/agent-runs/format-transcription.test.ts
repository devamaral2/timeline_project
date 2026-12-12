import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { TranscriptionResult } from "@repo/contracts";
import { Artifact, Task } from "@repo/domain";
import { openUpToDateAppDatabase, SqliteEntityBatchWriter } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { zonedTimeAt } from "@repo/timeline";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";
import { DOCUMENT_KEY } from "../../apps/worker/src/agents/format-transcription/document-writer";
import { TRANSCRIPTION_FORMAT_KIND } from "../../apps/worker/src/agents/format-transcription/format-transcription";
import { composeVideoArticle } from "../../apps/worker/src/agents/format-transcription/video-article";
import { type ApiWorkerSeam, type DetailDto, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * O handler `transcription-format` de ponta a ponta na costura "API + worker": a execucao `transcription` (o resultado cru que
 * o servico local entregou) e o documento provisorio ja existem, a execucao de formatacao entra no agents.db, o worker de
 * verdade a pega, o modelo roteirizado do pi responde e o documento sai em `app.db` com a execucao e a chave. A API so le
 * (detalhe e stream da execucao). Ainda nao ha rota que crie esta execucao: a entrega da transcricao (S25) a enfileirara.
 */
let seam: ApiWorkerSeam;
const USER = "seam-transcriber";
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const REQUESTED_AT = new Date("2026-08-17T15:00:00.000Z");

const RESULT: TranscriptionResult = {
  video: { title: "Entrevista", channel: "Canal", durationSeconds: 60, description: "", chapters: [] },
  source: "whisper",
  segments: [
    { startSeconds: 0, endSeconds: 4, speaker: "Falante 1", text: "Bem-vindos." },
    { startSeconds: 4, endSeconds: 9, speaker: "Falante 2", text: "Obrigado." },
  ],
  hotMoments: [],
  comments: [],
};
const FORMAT_REPLY = {
  speakers: [{ label: "Falante 1", name: "Ana" }],
  topics: [{ title: "Abertura", summary: "O começo.", startSegment: 0, minute: 0 }],
  hotMoments: [],
};

const stores: AgentsStore[] = [];
const openStore = (options: ConstructorParameters<typeof AgentsStore>[1] = {}) => {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath), options);
  stores.push(store);
  return store;
};

beforeAll(async () => {
  seam = await startApiWorkerSeam();
}, 120_000);
beforeEach(async () => {
  await seam.appDb.reset();
});
afterEach(async () => {
  await seam.stopWorkers();
  for (const store of stores.splice(0)) store.database.close();
});
afterAll(() => seam.close());

/** O pedido entregue: o documento provisorio e a leitura do dia em `app.db`, e a execucao `transcription` com o resultado. */
async function delivered(options: { dropDocument?: boolean } = {}) {
  const provisional = composeVideoArticle({ url: VIDEO, videoId: "dQw4w9WgXcQ" }, "Transcrição na fila");
  const artifact = Artifact.create({ userId: USER, name: provisional.name, type: provisional.type, data: { body: provisional.body } });
  const reading = Task.create({
    userId: USER, name: "Leitura diária", status: "todo", startedAt: zonedTimeAt("2026-08-17", "18:00"),
    artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
  });
  await new SqliteEntityBatchWriter(seam.appDb.db).commit({ userId: USER, artifacts: [{ op: "create", entity: artifact }], tasks: [{ op: "create", entity: reading }] });
  if (options.dropDocument) await seam.appDb.query("UPDATE artifacts SET deleted_at = datetime('now') WHERE id = $1", [artifact.id]);

  const { run: transcription } = await openStore({ now: () => REQUESTED_AT }).recordRun({
    userId: USER, kind: "transcription", status: "succeeded", payload: { url: VIDEO }, result: RESULT,
  });
  const { run } = await openStore().enqueueRun({
    userId: USER, kind: TRANSCRIPTION_FORMAT_KIND, payload: { transcriptionRunId: transcription.id, artifactId: artifact.id },
  });
  return { runId: run.id, artifactId: artifact.id, readingId: reading.id };
}

const documents = async () =>
  (await seam.appDb.query<{ id: string; name: string; created_by_run_id: string | null; idempotency_key: string | null; data: string }>(
    "SELECT id, name, created_by_run_id, idempotency_key, data FROM artifacts WHERE user_id = $1 AND deleted_at IS NULL", [USER],
  )).rows;
const scripted = async (...replies: unknown[][]) => {
  const resolved = await createFauxModel();
  const { faux, ai } = resolved;
  faux.setResponses(replies.map(([name, args]) => ai.fauxAssistantMessage([ai.fauxToolCall(name as string, args as never)], { stopReason: "toolUse" })));
  return resolved;
};

describe("formatar a transcrição no worker", () => {
  test("o worker pega a execução, o log chega pela API e o documento que nasce leva a execução e a chave", async () => {
    const { runId, readingId } = await delivered({ dropDocument: true });
    const resolved = await scripted(["transcription_format", FORMAT_REPLY]);

    await seam.startWorker({ resolved });
    const detail = await seam.finished(USER, runId);

    expect(detail.status).toBe("succeeded");
    const [document, ...others] = await documents();
    expect(others).toEqual([]);
    expect(document).toMatchObject({ name: "Transcrição do vídeo Entrevista", created_by_run_id: runId, idempotency_key: agentWriteKey(runId, DOCUMENT_KEY) });
    expect(document?.data).toContain("## Transcrição");
    expect(detail.artifacts.map((item) => [item.id, item.createdByRunId])).toEqual([[document?.id, runId]]);
    const stream = await seam.readStream(USER, runId);
    const types = stream.frames.map((frame) => frame.update.type);
    expect(types).toEqual(expect.arrayContaining(["run.queued", "progress", "usage", "entity.touched", "run.finished"]));
    expect(stream.frames.find((frame) => frame.update.type === "entity.touched")?.update.data).toMatchObject({
      kind: "artifact", id: document?.id, operation: "create", linkedTo: [{ kind: "task", id: readingId }],
    });
    expect(stream.frames.at(-1)?.update).toMatchObject({ type: "run.finished", data: { status: "succeeded" } });
  });

  test("o documento do pedido que ainda existe é atualizado no lugar: um só, com a IA que o escreveu", async () => {
    const { runId, artifactId } = await delivered();
    const resolved = await scripted(["transcription_format", FORMAT_REPLY]);

    await seam.startWorker({ resolved });
    await seam.finished(USER, runId);

    const [document, ...others] = await documents();
    expect(others).toEqual([]);
    expect(document?.id).toBe(artifactId);
    expect(document?.data).toContain("## Transcrição");
    expect(document?.data).toContain("**Ana:** Bem-vindos.");
  });

  test("o worker atrasado que acorda depois de outro ter terminado grava com a mesma chave e não duplica", async () => {
    const { runId } = await delivered({ dropDocument: true });
    const held = heldDatabase(openUpToDateAppDatabase(seam.appDb.path));
    const resolvedA = await scripted(["transcription_format", FORMAT_REPLY]);
    const workerA = await seam.startWorker({ resolved: resolvedA, appDatabase: held.database });
    await held.reached;
    // A cai: o agents.db dele fecha e o lease deixa de ser renovado; o app.db dele segue aberto, com a escrita parada.
    workerA.crash();

    await seam.startWorker({ resolved: await scripted(["transcription_format", FORMAT_REPLY]) });
    const detail = await seam.finished(USER, runId);
    expect(detail.status).toBe("succeeded");
    expect(await documents()).toHaveLength(1);
    const before = (await seam.readStream(USER, runId)).frames;

    held.release();
    await new Promise((resolve) => setTimeout(resolve, 400));

    const after = await documents();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ created_by_run_id: runId, idempotency_key: agentWriteKey(runId, DOCUMENT_KEY) });
    expect((await seam.readStream(USER, runId)).frames).toEqual(before);
    expect((await seam.call<DetailDto>(USER, "GET", `/api/agent-runs/${runId}`)).json.artifacts).toHaveLength(1);
    held.database.close?.();
  });

  test("o cancelamento pela API chega ao worker no meio da chamada e o documento fica como estava", async () => {
    const { runId, artifactId } = await delivered();
    // Um modelo lento: a execucao fica `running` no meio da resposta.
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage([resolved.ai.fauxToolCall("transcription_format", { ...FORMAT_REPLY, filler: "palavra ".repeat(400) })], { stopReason: "toolUse" }),
    ]);
    await seam.startWorker({ resolved });
    await until(async () => (await seam.call<{ status: string }>(USER, "GET", `/api/agent-runs/${runId}`)).json.status === "running", 15_000, "a execucao rodar");

    // A API recusa cancelar a formatacao (409: cancela-se o pedido); o pedido de cancelamento que chega ao worker e o do job.
    expect((await seam.call(USER, "POST", `/api/agent-runs/${runId}/cancel`)).status).toBe(409);
    expect(await openStore().jobs.requestCancel(runId, USER)).toBe("requested");
    const detail = await seam.finished(USER, runId);

    expect(detail.status).toBe("cancelled");
    const [document] = await documents();
    expect(document?.id).toBe(artifactId);
    expect(document?.data).toContain("Transcrição na fila");
    expect(document?.data).not.toContain("## Transcrição");
  });
});

/** O `app.db` de um worker com um ponto de espera na primeira transacao (a escrita do documento): ela so segue ao `release`. */
function heldDatabase(real: SqliteDatabase) {
  let reachedResolve!: () => void;
  const reached = new Promise<void>((resolve) => (reachedResolve = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let first = true;
  const database = new Proxy(real, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (property !== "transaction") return typeof value === "function" ? value.bind(target) : value;
      return async (...args: unknown[]) => {
        const hold = first;
        first = false;
        if (hold) {
          reachedResolve();
          await gate;
        }
        return (value as (...inner: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  });
  return { database, reached, release };
}
