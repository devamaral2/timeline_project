import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { as } from "../../apps/api/src/testing/auth-badges";
import { SCHEDULE } from "../../apps/api/src/testing/scheduled-api-kit";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * O que e de um usuario nao existe para o outro, em HTTP (spec #351): a execucao, o stream, as atualizacoes, o deploy dela e o
 * log de uma etapa, e a tarefa agendada (ler, editar, excluir, executar agora) respondem 404 a quem nao e o dono, o mesmo
 * 404 de um id que nao existe; o dono as le normalmente.
 */
let seam: ApiWorkerSeam;
const OWNER = "isolamento-dono";
const OTHER = "isolamento-outro";

beforeAll(async () => {
  seam = await startApiWorkerSeam();
}, 120_000);
afterAll(() => seam?.close());

const device = (userId: string): Record<string, string> => (as(userId, { credential: "device-key", permission: "deploy:report" }));
const step = (id: string, state: string) => ({ id, name: id, state, light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0 });
const SNAPSHOT = {
  commit: "09a2a336f", message: "Merge pull request #248", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z",
  finishedAt: null, status: "running", conclusion: null,
  sessions: [{ id: "checks", title: "Verificações", steps: [step("unit", "running")] }],
};

async function put(userId: string, path: string, body: unknown) {
  const response = await fetch(`${seam.app.url}${path}`, {
    method: "PUT", headers: { ...device(userId), "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json().catch(() => ({}))) as { taskId?: string } };
}
async function streamStatus(userId: string, runId: string) {
  const response = await fetch(`${seam.app.url}/api/agent-runs/${runId}/stream`, { headers: seam.headers(userId) });
  await response.body?.cancel();
  return response.status;
}

describe("execucao e deploy", () => {
  test("stream, atualizacoes, deploy e log da etapa: o dono le, outro usuario recebe 404", async () => {
    const run = await seam.call<{ id: string }>(OWNER, "POST", "/api/agent-runs", { prompt: "oi" });
    const reported = await put(OWNER, "/api/deploy-report/runs/run-isolamento-deploy", SNAPSHOT);
    expect(reported.status).toBeLessThan(300);
    const deployId = reported.json.taskId ?? "";
    expect((await put(OWNER, "/api/deploy-report/runs/run-isolamento-deploy/steps/unit/log", { offset: 0, bytes: 3, text: "ok\n" })).status).toBeLessThan(300);

    for (const path of [`/api/agent-runs/${run.json.id}`, `/api/agent-runs/${run.json.id}/updates`, `/api/agent-runs/${deployId}/deploy`, `/api/agent-runs/${deployId}/deploy/steps/unit/log`]) {
      expect((await seam.call(OWNER, "GET", path)).status, `dono ${path}`).toBe(200);
      expect((await seam.call(OTHER, "GET", path)).status, `outro ${path}`).toBe(404);
    }
    expect(await streamStatus(OWNER, run.json.id)).toBe(200);
    expect(await streamStatus(OTHER, run.json.id)).toBe(404);
    expect(await streamStatus(OTHER, "01ZZZZZZZZZZZZZZZZZZZZZZZZ")).toBe(404);
  });
});

describe("tarefa agendada", () => {
  test("ler, editar, excluir e executar agora: outro usuario recebe 404 e a tarefa fica como estava", async () => {
    const body = { name: "Resumo", description: "Anote o dia.", schedule: SCHEDULE };
    const created = await seam.call<{ taskId?: string; id?: string }>(OWNER, "POST", "/api/requests/scheduled", body);
    expect(created.status).toBe(201);
    const id = created.json.taskId ?? created.json.id ?? "";

    expect((await seam.call(OWNER, "GET", `/api/requests/scheduled/${id}`)).status).toBe(200);
    expect((await seam.call(OTHER, "GET", `/api/requests/scheduled/${id}`)).status).toBe(404);
    expect((await seam.call(OTHER, "PUT", `/api/requests/scheduled/${id}`, { ...body, name: "Invadida" })).status).toBe(404);
    expect((await seam.call(OTHER, "POST", `/api/requests/scheduled/${id}/runs`)).status).toBe(404);
    expect((await seam.call(OTHER, "POST", `/api/requests/scheduled/${id}/activation`)).status).toBe(404);
    expect((await seam.call(OTHER, "DELETE", `/api/requests/scheduled/${id}`)).status).toBe(404);

    const still = await seam.call<{ name: string }>(OWNER, "GET", `/api/requests/scheduled/${id}`);
    expect(still).toMatchObject({ status: 200, json: { name: "Resumo" } });
    expect((await seam.call<unknown[]>(OTHER, "GET", "/api/requests/scheduled")).json).toEqual([]);
  });
});
