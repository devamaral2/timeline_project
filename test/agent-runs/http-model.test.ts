import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AGENT_DEFAULT_ANSWER, AGENT_MODEL, FAILURE_ONCE_CALLS, FAILURE_ONCE_WORD, FAILURE_WORD } from "../e2e/model-mocks.mjs";
import { type ApiWorkerSeam, type DetailDto, startApiWorkerSeam, startHttpModelMock } from "../integration/api-worker-seam";

/**
 * O mock HTTP do modelo (`test/e2e/model-mocks.mjs`) como o worker o usa: o provedor `openrouter` de verdade do pi-ai resolve o
 * modelo no catalogo e faz chat completions por HTTP (SSE) contra o endpoint simulado por MSW, e a execucao criada pela API
 * termina com o que o roteiro mandou. Os mesmos roteiros (`AGENT_SCRIPTS`) servem ao e2e, onde o worker e um processo a parte.
 */

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

let seam: ApiWorkerSeam;
let stopMock: () => void;

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam();
}, 120_000);

afterAll(async () => {
  await seam?.close();
  stopMock?.();
});

async function runAndFinish(userId: string, prompt: string): Promise<DetailDto> {
  const created = await seam.call<{ id: string }>(userId, "POST", "/api/agent-runs", { prompt });
  expect(created.status).toBe(201);
  const worker = await seam.startWorker({ http: true });
  try {
    return await seam.finished(userId, created.json.id);
  } finally {
    await worker.stop();
  }
}

describe("o worker resolve o provedor do pi-ai e chama o mock por HTTP", () => {
  test("um roteiro com ferramenta: a tarefa fica ligada a execucao e o texto final chega ao log", async () => {
    const user = "http-user-1";
    const detail = await runAndFinish(user, "fumaca-worker-tarefa 1");

    expect(detail.status).toBe("succeeded");
    expect(detail.tasks.map((task) => [task.name, task.createdByRunId])).toEqual([["Tarefa criada pelo agente (fumaca)", detail.id]]);
    const frames = (await seam.readStream(user, detail.id)).frames;
    expect(JSON.stringify(frames.map((frame) => frame.update))).toContain("Pronto: criei a tarefa.");
    expect(frames.at(-1)?.update.type).toBe("run.finished");
  });

  test("um prompt sem roteiro recebe a resposta padrao", async () => {
    const user = "http-user-2";
    const detail = await runAndFinish(user, "qualquer coisa sem roteiro");

    expect(detail.status).toBe("succeeded");
    const frames = (await seam.readStream(user, detail.id)).frames;
    expect(JSON.stringify(frames.map((frame) => frame.update))).toContain(AGENT_DEFAULT_ANSWER);
  });

  test("a palavra de falha faz o modelo responder 400 e a execucao termina failed", async () => {
    const detail = await runAndFinish("http-user-3", `${FAILURE_WORD} agora`);

    expect(detail.status).toBe("failed");
  });
});

describe("o endpoint de chat completions simulado", () => {
  const body = (prompt: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ model: AGENT_MODEL, messages: [{ role: "system", content: "x" }, { role: "user", content: prompt }], ...extra });
  const post = (payload: string) => fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: payload });

  test("sem stream devolve o corpo unico, com texto ou com chamadas de ferramenta", async () => {
    const plain = (await (await post(body("agente-rapido 1"))).json()) as { choices: { message: { content: string }; finish_reason: string }[]; usage: { total_tokens: number } };
    expect(plain.choices[0]).toMatchObject({ finish_reason: "stop", message: { role: "assistant", content: "Feito." } });
    expect(plain.usage.total_tokens).toBeGreaterThan(0);

    const tools = (await (await post(body("agente-cria-registros 1234567"))).json()) as {
      choices: { message: { tool_calls: { id: string; type: string; function: { name: string; arguments: string } }[] }; finish_reason: string }[];
    };
    expect(tools.choices[0]?.finish_reason).toBe("tool_calls");
    expect(tools.choices[0]?.message.tool_calls.map((call) => [call.function.name, JSON.parse(call.function.arguments)])).toEqual([
      ["create_task", { name: "Tarefa do agente 1234567" }],
      ["create_artifact", { name: "Artefato do agente 1234567", body: "Texto escrito pelo agente." }],
    ]);
  });

  test("com stream devolve os deltas, o usage e o [DONE], e a rodada de depois de uma ferramenta segue o roteiro", async () => {
    const response = await post(body("agente-rapido 1", { stream: true }));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const frames = (await response.text()).split("\n\n").filter(Boolean).map((block) => block.replace(/^data: /, ""));
    expect(frames.at(-1)).toBe("[DONE]");
    const parsed = frames.slice(0, -1).map((frame) => JSON.parse(frame) as { choices: { delta?: { content?: string }; finish_reason: string | null }[]; usage?: unknown });
    expect(parsed.flatMap((frame) => frame.choices.map((choice) => choice.delta?.content ?? "")).join("")).toBe("Feito.");
    expect(parsed.some((frame) => frame.choices.some((choice) => choice.finish_reason === "stop"))).toBe(true);
    expect(parsed.at(-1)?.usage).toBeTruthy();

    // O numero de mensagens do assistente no pedido escolhe o passo do roteiro.
    const second = JSON.stringify({
      model: AGENT_MODEL,
      messages: [
        { role: "user", content: "fumaca-worker-tarefa 1" },
        { role: "assistant", content: null, tool_calls: [{ id: "call_fumaca_1", type: "function", function: { name: "create_task", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "call_fumaca_1", content: "ok" },
      ],
    });
    const next = (await (await post(second)).json()) as { choices: { message: { content: string } }[] };
    expect(next.choices[0]?.message.content).toBe("Pronto: criei a tarefa.");
  });

  test("qualquer modelo do endpoint e o agente (o que o chat do web escolhe) e a falha so nas primeiras tentativas cai depois", async () => {
    const ask = (content: string, model = "e2e/modelo") =>
      fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content }] }) });
    const answer = async (response: Response) => ((await response.json()) as { choices: { message: { content: string } }[] }).choices[0]!.message.content;

    const schedule = await ask("resuma meus e-mails");
    expect(schedule.status).toBe(200);
    expect(await answer(schedule)).toBe("A que horas devo fazer isso?");

    const text = `${FAILURE_ONCE_WORD} so no teste`;
    for (let call = 0; call < FAILURE_ONCE_CALLS; call += 1) expect((await ask(text)).status).toBe(400);
    const recovered = await ask(text);
    expect(recovered.status).toBe(200);
    expect(await answer(recovered)).toBe(AGENT_DEFAULT_ANSWER);
  });
});
