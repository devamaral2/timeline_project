import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { callTool, SCRIPTED_MODEL, ScriptedPiProvider, say } from "../infrastructure/pi/testing/scripted-pi-provider";
import { newUser, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * Com `AGENT_RUNTIME=hermes` (a producao ate o ticket #334) o modo modelo continua funcionando (spec #321): o turno do
 * `/modelo` e o `config` do JEV vao ao agente `geral` do pi, no provedor da conversa, porque o ModelAgent antigo saiu.
 * O resto do despacho nao muda: nenhum perfil novo vira destino e o Hermes segue como fallback.
 */

const provider = new ScriptedPiProvider();
let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi({ runtime: "hermes", hermes: true, pi: { configureRuntime: provider.configureRuntime } });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  provider.script();
});

const selection = { provider: "openrouter", model: SCRIPTED_MODEL, effort: "high" } as const;

test("o turno do modo modelo roda o agente geral do pi, com o runtime hermes", async () => {
  const userId = newUser();
  provider.script(say("Respondi pelo modelo."));

  const turn = await api.operations.startModel({ userId, text: "oi, modelo", clientMessageId: "m1", model: selection }, { userId });
  await api.drain();

  expect(await api.request(userId, turn.id)).toMatchObject({
    status: "completed", route: "steps", agent: "geral", message: "Respondi pelo modelo.",
  });
  expect(provider.requests.map((request) => [request.provider, request.model, request.reasoning])).toEqual([["openrouter", SCRIPTED_MODEL, "high"]]);
});

test("o turno do modo modelo grava na agenda pelas ferramentas do perfil geral", async () => {
  const userId = newUser();
  provider.script(
    callTool("apply_changes", {
      tasks: [{ kind: "common", status: "todo", priority: null, longRunning: null, startedAt: null, estimatedFinishAt: null, description: null, name: "Reunião" }],
      artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [],
    }),
    say("Registrei."),
  );

  const turn = await api.operations.startModel({ userId, text: "reunião às 15h", clientMessageId: "m2", model: selection }, { userId });
  await api.drain();

  expect(await api.request(userId, turn.id)).toMatchObject({ status: "completed", message: "Registrei." });
  const { rows } = await api.query<{ total: number }>("SELECT count(*) AS total FROM tasks WHERE name = 'Reunião' AND kind <> 'chat'");
  expect(Number(rows[0]?.total)).toBe(1);
});

test("sem a chave do provedor da escolha o turno falha com o aviso, sem chamar o modelo", async () => {
  const userId = newUser();

  const turn = await api.operations.startModel(
    { userId, text: "oi", clientMessageId: "m3", model: { provider: "anthropic", model: SCRIPTED_MODEL, effort: "low" } }, { userId },
  );
  await api.drain();

  expect(await api.request(userId, turn.id)).toMatchObject({ status: "failed" });
  expect(provider.requests).toHaveLength(0);
});

test("o /hermes continua na rota do Hermes: o agente geral so serve o modo modelo", async () => {
  const userId = newUser();

  const turn = await api.operations.startHermes({ userId, text: "oi", clientMessageId: "h1" }, { userId });

  expect(turn).toMatchObject({ route: "hermes" });
  const { rows } = await api.query<{ kind: string }>("SELECT kind FROM jobs WHERE task_id = $1", [turn.id]);
  expect(rows.map((row) => row.kind)).toEqual(["hermes-turn"]);
});
