import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { TranscriptionResult } from "@repo/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { TRANSCRIPTION_FORMAT_KIND } from "../../apps/worker/src/agents/format-transcription/format-transcription";
import { as } from "../../apps/api/src/testing/auth-badges";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * `POST /api/agent-runs/:runId/cancel` segue a regra de cada tipo, a mesma de `POST /api/requests/:id/cancel`: o alimento
 * responde 409 (apague o artefato), o pedido de transcricao acerta o documento e a formatacao dele tambem responde 409.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
const USER = "cancel-por-tipo-user";
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const RESULT: TranscriptionResult = {
  video: { title: "Entrevista", channel: "Canal", durationSeconds: 60, description: "", chapters: [] },
  source: "whisper",
  segments: [{ startSeconds: 0, endSeconds: 4, speaker: "Falante 1", text: "Bem-vindos." }],
  hotMoments: [],
  comments: [],
};

beforeAll(async () => {
  seam = await startApiWorkerSeam();
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
}, 120_000);
beforeEach(() => seam.appDb.reset());
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  await seam?.close();
});

const device = (): Record<string, string> => (as(USER, { credential: "device-key", permission: "transcription:work" }));
async function post<T>(path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; json: T }> {
  const response = await fetch(`${seam.app.url}${path}`, {
    method: "POST",
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}
const documentOf = async (artifactId: string) => (await seam.appDb.query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [artifactId])).rows[0]?.data ?? "";

describe("cancelar uma execucao pela rota generica", () => {
  test("a geracao de alimento responde 409 e segue na fila", async () => {
    const created = await seam.call<{ artifactId: string }>(USER, "POST", "/api/artifacts", { type: "food", data: { inputText: "arroz 100 g" } });
    const [run] = await agents.runs.list(USER, { kind: "food-generation", limit: 10 });
    expect(created.status).toBe(201);

    const cancel = await seam.call<{ message?: string }>(USER, "POST", `/api/agent-runs/${run?.id}/cancel`);

    expect(cancel.status).toBe(409);
    expect((await agents.runs.get(run?.id ?? ""))?.status).toBe("queued");
  });

  test("o pedido de transcricao cancela a execucao e o documento passa a dizer que foi cancelado", async () => {
    const requested = await post<{ requestId: string; artifactId: string }>("/api/tasks/transcription-requests", seam.headers(USER), { url: VIDEO });
    const { requestId, artifactId } = requested.json;

    const cancel = await seam.call<{ outcome: string }>(USER, "POST", `/api/agent-runs/${requestId}/cancel`);

    expect(cancel.status).toBe(200);
    expect(cancel.json.outcome).toBe("cancelled");
    expect((await agents.runs.get(requestId))?.status).toBe("cancelled");
    expect(await documentOf(artifactId)).toContain("Transcrição cancelada");
  });

  test("a formatacao da transcricao responde 409: cancela-se o pedido", async () => {
    const requested = await post<{ requestId: string }>("/api/tasks/transcription-requests", seam.headers(USER), { url: VIDEO });
    const { requestId } = requested.json;
    const reserved = await post<{ leaseToken: string }>("/api/transcription-worker/next", device());
    await post("/api/transcription-worker/deliver", device(), { requestId, leaseToken: reserved.json.leaseToken, outcome: "completed", result: RESULT });
    const format = await agents.runs.findByExternalKey(USER, TRANSCRIPTION_FORMAT_KIND, requestId);

    const cancel = await seam.call(USER, "POST", `/api/agent-runs/${format?.id}/cancel`);

    expect(cancel.status).toBe(409);
    expect((await agents.runs.get(format?.id ?? ""))?.status).toBe("queued");
  });
});
