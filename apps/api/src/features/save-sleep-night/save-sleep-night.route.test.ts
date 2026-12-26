import { expect, test, vi } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance } from "../../server/route-registrar";
import type { SaveSleepNightUseCase } from "./save-sleep-night.usecase";
import { saveSleepNightRoute } from "./save-sleep-night.route";
import { as, registerApiRoutes } from "../../testing/auth-badges";

const session = as("owner-1");

const night = {
  date: "2026-12-02",
  trackedSleepTime: 195,
  score: 41,
  bedtime: "01:44",
  wakeTime: "05:01",
  deepMinutes: 48,
  awakenings: 0,
};

function setup(result = { taskId: "t1", artifactId: "a1", taskCreated: true, artifactCreated: true }) {
  const execute = vi.fn(async () => result);
  const app = createFastifyInstance();
  registerApiRoutes(app, [saveSleepNightRoute({ execute } as unknown as SaveSleepNightUseCase)], {
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
  });
  return { app, execute };
}

async function post(app: ReturnType<typeof setup>["app"], body: unknown, headers: Record<string, string> = {}, identity = session) {
  const response = await app.inject({
    method: "POST",
    url: "/api/tasks/sleep-night",
    headers: { ...identity, "content-type": "application/json", ...headers },
    payload: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("POST /api/tasks/sleep-night entrega a noite e a identidade ao caso de uso", async () => {
  const { app, execute } = setup();

  const response = await post(app, night);

  expect(response.status).toBe(200);
  expect(response.body).toEqual({ taskId: "t1", artifactId: "a1", taskCreated: true, artifactCreated: true });
  expect(execute).toHaveBeenCalledWith(night, { userId: "owner-1", credential: "session" }, undefined, undefined);
  await app.close();
});

test("os cabeçalhos do modelo viram o modelo que escreveu a noite", async () => {
  const { app, execute } = setup();

  await post(app, night, { "x-braid-model-provider": "openai", "x-braid-model": "gpt-6.2-sol" }, as("owner-1", { credential: "run-token", runId: "run-1" }));

  expect(execute).toHaveBeenCalledWith(night, { userId: "owner-1", credential: "run-token", runId: "run-1", origin: "tool" }, { provider: "openai", model: "gpt-6.2-sol" }, "run-1");
  await app.close();
});

test("a mesma chave de idempotência com o mesmo corpo devolve a resposta guardada sem gravar de novo", async () => {
  const { app, execute } = setup();

  const first = await post(app, night, { "idempotency-key": "sono:2026-12-02" });
  const again = await post(app, night, { "idempotency-key": "sono:2026-12-02" });

  expect(again).toEqual(first);
  expect(execute).toHaveBeenCalledTimes(1);
  await app.close();
});

test.each([
  ["sem data", { ...night, date: undefined }],
  ["data fora do formato", { ...night, date: "02/12/2026" }],
  ["data que não existe", { ...night, date: "2026-02-30" }],
  ["horário fora de HH:MM", { ...night, bedtime: "1h44" }],
  ["minutos negativos", { ...night, deepMinutes: -1 }],
  ["despertares fracionados", { ...night, awakenings: 1.5 }],
  ["frequência cardíaca zero", { ...night, restingHeartRateBpm: 0 }],
  ["sem o tempo total", { ...night, trackedSleepTime: undefined }],
  ["campo desconhecido", { ...night, extra: true }],
])("recusa a noite %s com 400 e mensagem, sem chamar o caso de uso", async (_case, body) => {
  const { app, execute } = setup();

  const response = await post(app, body);

  expect(response.status).toBe(400);
  expect(typeof (response.body as { error: string }).error).toBe("string");
  expect((response.body as { error: string }).error.length).toBeGreaterThan(0);
  expect(execute).not.toHaveBeenCalled();
  await app.close();
});
