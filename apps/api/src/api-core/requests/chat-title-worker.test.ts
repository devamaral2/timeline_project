import { describe, expect, test } from "vitest";
import { ChatTitleWorker } from "./chat-title-worker";
import { RequestAgentRunner } from "./request-agent-runner";
import { InMemoryRequestStore } from "./testing/in-memory-request-store";
import { NOW, ScriptedStructuredGateway } from "./testing/request-test-kit";

const LONG = "Monte meus treinos da semana: força na terça e na quinta, corrida no sábado, descanso no domingo";

function setup(over: { prompt?: string; answer?: string; title?: string } = {}) {
  const store = new InMemoryRequestStore(() => NOW);
  const prompt = over.prompt ?? LONG;
  store.seed({
    id: "c1", kind: "chat", prompt, status: "completed", title: over.title ?? "Monte meus treinos da semana: força na terça e…",
    ...(over.answer ? { answer: over.answer } : { answer: "Criei os treinos." }),
  });
  const gateway = new ScriptedStructuredGateway();
  const runner = new RequestAgentRunner(gateway, { clock: () => NOW });
  const worker = new ChatTitleWorker({ store, runner });
  const run = (provisional = store.require("c1").title) => worker.run({ requestId: "c1", turnId: "m1", provisional });
  return { store, gateway, run };
}

describe("titulo da tarefa de chat", () => {
  test("o titulo provisorio vira o que o modelo devolveu", async () => {
    const { store, gateway, run } = setup();
    gateway.outputs.set("chat_title", { title: "Treinos da semana" });

    await run();

    expect(store.require("c1").title).toBe("Treinos da semana");
  });

  test("o modelo recebe a mensagem e a resposta do primeiro turno", async () => {
    const { gateway, run } = setup();
    gateway.outputs.set("chat_title", { title: "Treinos da semana" });

    await run();

    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]?.user).toContain(LONG);
    expect(gateway.calls[0]?.user).toContain("Criei os treinos.");
    // O modelo do agente de roteamento, nao o que o usuario escolheu para a conversa.
    expect(gateway.calls[0]?.model).toBeUndefined();
  });

  test("o titulo sai limpo: uma linha, sem aspas nem ponto final, no maximo 60 caracteres", async () => {
    const { store, gateway, run } = setup();
    gateway.outputs.set("chat_title", { title: `  "Treinos\nda semana."  ` });
    await run();
    expect(store.require("c1").title).toBe("Treinos da semana");

    store.require("c1").title = "provisorio";
    gateway.outputs.set("chat_title", { title: "x".repeat(90) });
    await run("provisorio");
    expect(store.require("c1").title).toHaveLength(60);
    expect(store.require("c1").title.endsWith("…")).toBe(true);
  });

  test("a falha do modelo deixa o titulo provisorio e quem pediu ve o erro, para a fila tentar de novo", async () => {
    const { store, gateway, run } = setup();
    gateway.failure = new Error("fora do ar");

    await expect(run()).rejects.toThrow("fora do ar");

    expect(store.require("c1").title).toBe("Monte meus treinos da semana: força na terça e…");
  });

  test("resposta fora do formato deixa o titulo provisorio", async () => {
    const { store, gateway, run } = setup();
    gateway.outputs.set("chat_title", { title: "   " });

    await expect(run()).rejects.toThrow();

    expect(store.require("c1").title).toBe("Monte meus treinos da semana: força na terça e…");
  });

  test("um titulo que a pessoa ja trocou nao e sobrescrito", async () => {
    const { store, gateway, run } = setup({ title: "Meu nome para a conversa" });
    gateway.outputs.set("chat_title", { title: "Treinos da semana" });

    await run("Monte meus treinos da semana: força na terça e…");

    expect(store.require("c1").title).toBe("Meu nome para a conversa");
  });

  test("conversa apagada: nada a fazer, sem chamar o modelo", async () => {
    const { gateway, run, store } = setup();
    store.requests.clear();

    await run("x");

    expect(gateway.calls).toHaveLength(0);
  });
});
