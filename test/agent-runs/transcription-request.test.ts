import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { TranscriptionResult } from "@repo/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { TRANSCRIPTION_FORMAT_KIND } from "../../apps/worker/src/agents/format-transcription/format-transcription";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * O pedido de transcricao de ponta a ponta na costura "API + worker" (S25 da #354): a extensao pede o video pela API (a execucao
 * `transcription` nasce no agents.db e o documento "Transcricao na fila" em app.db), o servico local reserva e entrega pela API,
 * a entrega enfileira a formatacao na mesma transacao que fecha a execucao, o worker de verdade a roda (S17) e o documento
 * sai atualizado. A API de pedidos (S19) le a execucao como `save_content_with_transcription`.
 */
let seam: ApiWorkerSeam;
const USER = "seam-transcription-user";
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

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
const openStore = () => {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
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

const device = (): Record<string, string> => ({ ...seam.headers(USER), "x-auth-device-key-id": "device-key-1", "x-auth-permissions": "transcription:work" });
async function post<T>(path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; json: T }> {
  const response = await fetch(`${seam.app.url}${path}`, {
    method: "POST",
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}
const documents = async () =>
  (await seam.appDb.query<{ id: string; data: string; created_by_run_id: string | null }>(
    "SELECT id, data, created_by_run_id FROM artifacts WHERE user_id = $1 AND deleted_at IS NULL", [USER],
  )).rows;

describe("o pedido de transcrição pela API e pelo worker", () => {
  test("pedir, reservar, entregar e formatar: o documento do pedido sai atualizado e nenhuma tarefa de agente nasce", async () => {
    const requested = await post<{ requestId: string; artifactId: string; created: boolean }>("/api/tasks/transcription-requests", seam.headers(USER), { url: VIDEO });
    expect(requested.status).toBe(200);
    const { requestId, artifactId } = requested.json;
    expect((await documents()).map((document) => [document.id, document.created_by_run_id])).toEqual([[artifactId, requestId]]);

    const reserved = await post<{ requestId: string; leaseToken: string }>("/api/transcription-worker/next", device());
    expect(reserved.json.requestId).toBe(requestId);
    const delivered = await post("/api/transcription-worker/deliver", device(), { requestId, leaseToken: reserved.json.leaseToken, outcome: "completed", result: RESULT });
    expect(delivered.json).toEqual({ requestId, status: "running" });

    // A execucao `transcription` fechou com o resultado cru e a formatacao entrou na fila, juntas.
    const store = openStore();
    expect(await store.runs.get(requestId)).toMatchObject({ status: "succeeded", result: RESULT });
    const format = await store.runs.findByExternalKey(USER, TRANSCRIPTION_FORMAT_KIND, requestId);
    expect(format).toMatchObject({ status: "queued", payload: { transcriptionRunId: requestId, artifactId } });

    // O worker de verdade pega a formatacao (nenhum handler pegou o job do servico local).
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage([resolved.ai.fauxToolCall("transcription_format", FORMAT_REPLY as never)], { stopReason: "toolUse" })]);
    await seam.startWorker({ resolved });
    const detail = await seam.finished(USER, format?.id ?? "");

    expect(detail.status).toBe("succeeded");
    const [document, ...others] = await documents();
    expect(others).toEqual([]);
    expect(document?.id).toBe(artifactId);
    expect(document?.data).toContain("## Transcrição");
    expect(document?.data).toContain("**Ana:** Bem-vindos.");
    const agentTasks = await seam.appDb.query<{ count: number }>("SELECT count(*) AS count FROM tasks WHERE user_id = $1 AND actor = 'agent'", [USER]);
    expect(agentTasks.rows[0]?.count).toBe(0);
  });

  test("o modelo de leitura dos pedidos devolve a execução como save_content_with_transcription", async () => {
    const requested = await post<{ requestId: string }>("/api/tasks/transcription-requests", seam.headers(USER), { url: VIDEO });
    const { requestId } = requested.json;

    const viewed = await seam.call<{ id: string; kind: string; route: string; status: string }>(USER, "GET", `/api/requests/${requestId}`);

    expect(viewed.status).toBe(200);
    expect(viewed.json).toMatchObject({ id: requestId, kind: "save_content_with_transcription", route: "steps", status: "queued" });
    const run = await seam.call<{ kind: string }>(USER, "GET", `/api/agent-runs/${requestId}`);
    expect(run.json.kind).toBe("transcription");
  });
});
