import { createFauxModel } from "@repo/agents/testing";
import type { RequestDto } from "@repo/contracts";
import { requestSchema } from "@repo/contracts/schemas";
import type { ChoiceCompletion, SchemaCompletion } from "@repo/routing";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { type ApiWorkerSeam, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * A pergunta do Roteador (spec #509, #514) de ponta a ponta na costura API + worker: a API aceita o que o worker gravou, a
 * opcao lida por ela volta como `answerTo` e o agente responde. Os modelos sao de mentira.
 */
let seam: ApiWorkerSeam;

beforeAll(async () => {
  seam = await startApiWorkerSeam();
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(() => seam?.close());

const complete = (async () => ({ answer: "perguntar", model: "roteador-teste" })) as unknown as ChoiceCompletion;
const freeSchema = (async (request: { schema: { safeParse(value: unknown): { success: boolean; data?: unknown } } }) => {
  const parsed = request.schema.safeParse({
    pergunta: "O que você quer fazer com a viagem?",
    opcoes: [{ texto: "Pesquisar voos", quem: "agente_2" }, { texto: "Marcar na agenda", quem: "conversa" }],
  });
  return parsed.success ? { answer: parsed.data, model: "roteador-teste" } : { answer: null, reason: "unavailable" };
}) as unknown as SchemaCompletion;

test("perguntar, ler as opcoes, tocar numa e o agente dela responder", async () => {
  const user = "ask-user-1";
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses(Array.from({ length: 4 }, () => ai.fauxAssistantMessage('{"title":"Viagem"}')) as never);
  await seam.startWorker({ resolved: { faux, ai, model, streamFn } as never, freeModel: complete, freeSchema });
  const read = async (id: string) => (await seam.call<RequestDto>(user, "GET", `/api/requests/${id}`)).json;
  const settled = async (id: string, turns: number, status: string) => {
    await until(async () => {
      const request = await read(id);
      return request.turns?.length === turns && request.turns.at(-1)?.status === status;
    }, 20_000, `o turno ${turns} ficar ${status}`);
    return read(id);
  };

  const sent = await seam.call<{ requestId: string }>(user, "POST", "/api/requests", { userId: user, text: "veja a viagem", clientMessageId: "m1" });
  const id = sent.json.requestId;
  const asked = await settled(id, 1, "waiting");

  expect(requestSchema.parse(asked)).toEqual(asked);
  expect(asked.options).toMatchObject([{ id: "1", text: "Pesquisar voos", agent: { name: "Pesquisador" } }, { id: "2", text: "Marcar na agenda" }]);

  const runId = asked.turns?.[0]?.runId ?? "";
  const tapped = await seam.call(user, "POST", "/api/requests", {
    userId: user, text: "Pesquisar voos", sessionId: id, clientMessageId: "m2", answerTo: { runId, optionId: "1" },
  });
  expect(tapped.status).toBe(202);

  const answered = await settled(id, 2, "completed");
  expect(answered.turns?.[1]).toMatchObject({ text: "Pesquisar voos", agent: { name: "Pesquisador" } });
  expect(answered.turns?.[1]?.options).toBeUndefined();
});
