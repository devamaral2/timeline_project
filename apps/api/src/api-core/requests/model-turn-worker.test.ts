import type { AgentTraceDto } from "@repo/contracts";
import { expect, test, vi } from "vitest";
import type { ClaudeCodeChat, ClaudeCodeTurnInput } from "../../infrastructure/claude-code/claude-code-agent";
import { RetryableJobError } from "../../infrastructure/jobs/jobs.service";
import { ModelRequestError } from "../../infrastructure/model-agent/model-agent";
import { CLAUDE_CODE_INTERRUPTED_MESSAGE, CLAUDE_CODE_OWNER_ONLY_MESSAGE, MODEL_OFF_MESSAGE, ModelTurnWorker } from "./model-turn-worker";
import { InMemoryRequestStore } from "./testing/in-memory-request-store";

const trace = (status: AgentTraceDto["status"]): AgentTraceDto => ({
  route: "model", status, fields: [{ label: "Modelo", value: "claude-opus-5-5" }],
  entries: [{ id: "request", kind: "request", label: "Pedido", status: "done" }],
});

// 2026-11-18 14:30 em Sao Paulo.
const NOW = new Date("2026-11-18T17:30:00.000Z");
const CLAUDE = { provider: "claude_code", model: "default", effort: "medium" } as const;
const SIGNAL = new AbortController().signal;
const progress = vi.fn(async () => {});

// Os provedores do pi: o turno vira um passo do agente geral; o resto do modo modelo e o agente geral que faz (ver os testes de API).
for (const provider of ["anthropic", "openai", "openrouter", "opencode_go"] as const) {
  test(`com ${provider} o turno passa a um passo do agente geral, na rota por passos`, async () => {
    const store = new InMemoryRequestStore();
    store.seed({ id: "01CHAT", prompt: "oi", kind: "chat", route: "model", status: "queued", model: { provider, model: "m", effort: "high" }, turnId: "t1" });

    await new ModelTurnWorker(store, { general: true }).run("01CHAT", { signal: SIGNAL, progress });

    expect(store.require("01CHAT")).toMatchObject({ route: "steps", status: "running" });
    expect((await store.steps({ id: "01CHAT" })).map((step) => [step.agent, step.status])).toEqual([["geral", "queued"]]);
  });
}

test("sem os agentes pi neste ambiente a escolha de um provedor termina com o aviso, sem passo", async () => {
  const store = new InMemoryRequestStore();
  store.seed({ id: "01CHAT", prompt: "oi", kind: "chat", route: "model", status: "queued", model: { provider: "openai", model: "m", effort: "high" }, turnId: "t1" });

  await new ModelTurnWorker(store).run("01CHAT", { signal: SIGNAL, progress });

  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "unavailable", answer: MODEL_OFF_MESSAGE });
  expect(await store.steps({ id: "01CHAT" })).toEqual([]);
});

test("pedido de outra rota ou ja terminado nao e entregue a ninguem", async () => {
  const store = new InMemoryRequestStore();
  store.seed({ id: "01HERMES", prompt: "oi", route: "hermes", status: "queued", model: { provider: "openai", model: "m", effort: "high" } });
  store.seed({ id: "01DONE", prompt: "oi", route: "model", status: "completed", answer: "x", model: { provider: "openai", model: "m", effort: "high" } });

  const worker = new ModelTurnWorker(store, { general: true });
  await worker.run("01HERMES", { signal: SIGNAL, progress });
  await worker.run("01DONE", { signal: SIGNAL, progress });

  expect(await store.steps({ id: "01HERMES" })).toEqual([]);
  expect(await store.steps({ id: "01DONE" })).toEqual([]);
});

function claudeSetup(claudeCode?: ClaudeCodeChat) {
  const store = new InMemoryRequestStore();
  store.seed({ id: "01CHAT", prompt: "/context", kind: "chat", route: "model", status: "queued", model: CLAUDE, turnId: "t1" });
  const worker = new ModelTurnWorker(store, { general: true, clock: () => NOW, ...(claudeCode ? { claudeCode } : {}) });
  return { store, run: () => worker.run("01CHAT", { signal: SIGNAL, progress }) };
}

test("com a assinatura do Claude o turno vai ao Claude Code, nao ao agente geral; a sessao dele fica na conversa e o turno seguinte a retoma", async () => {
  const claudeCode = {
    owner: "user-1",
    chat: vi.fn(async (input: ClaudeCodeTurnInput) => {
      await input.onSession?.("sess-1");
      return { text: "Contexto: 12%", trace: trace("done") };
    }),
  };
  const { store, run } = claudeSetup(claudeCode);

  await run();

  const first = claudeCode.chat.mock.calls[0]?.[0];
  expect(first).toMatchObject({ selection: CLAUDE, text: "/context", context: expect.stringContaining("2026-11-18T14:30:00-03:00") });
  expect(first?.context).toContain("Claude Code");
  expect(first).not.toHaveProperty("resume");
  expect(store.require("01CHAT")).toMatchObject({ route: "model", status: "completed", answer: "Contexto: 12%", claudeSessionId: "sess-1" });
  expect(await store.steps({ id: "01CHAT" })).toEqual([]);

  Object.assign(store.require("01CHAT"), { status: "queued", prompt: "e agora?", turnId: "t2" });
  await run();
  expect(claudeCode.chat.mock.calls[1]?.[0]).toMatchObject({ text: "e agora?", resume: "sess-1" });
});

test("numa conversa o Claude Code recebe o id dela, para pedir a troca de projeto; numa execucao agendada, a nota da execucao", async () => {
  const claudeCode = { owner: "user-1", chat: vi.fn(async (_input: ClaudeCodeTurnInput) => ({ text: "ok", trace: trace("done") })) };
  const { store, run } = claudeSetup(claudeCode);
  await run();
  store.seed({ id: "01RUN", prompt: "resuma", kind: "cron_run", route: "model", status: "queued", model: CLAUDE });
  await new ModelTurnWorker(store, { claudeCode }).run("01RUN", { signal: SIGNAL, progress });

  const [chat, execution] = claudeCode.chat.mock.calls.map(([input]) => input.context);
  expect(chat).toContain("01CHAT");
  expect(chat).toContain("set_conversation_project");
  expect(execution).toContain("execução de uma tarefa agendada");
  expect(execution).not.toContain("set_conversation_project");
});

test("sem o Claude Code neste ambiente a escolha dele termina com o aviso, sem cair no agente geral", async () => {
  const { store, run } = claudeSetup();
  await run();
  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "unavailable", answer: MODEL_OFF_MESSAGE });
  expect(await store.steps({ id: "01CHAT" })).toEqual([]);
});

test("o turno do Claude Code de outra pessoa (nao o dono desta maquina) falha sem chegar ao claude", async () => {
  const claudeCode = { owner: "dono", chat: vi.fn(async () => ({ text: "nao devia", trace: trace("done") })) };
  const { store, run } = claudeSetup(claudeCode);

  await run();

  expect(claudeCode.chat).not.toHaveBeenCalled();
  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "forbidden", answer: CLAUDE_CODE_OWNER_ONLY_MESSAGE });
});

test("falha definitiva do Claude Code termina o pedido com o ultimo rastro; a que a fila repete deixa o pedido aberto", async () => {
  const definitive = claudeSetup({
    owner: "user-1",
    chat: async (input) => {
      input.onTrace?.(trace("failed"));
      throw new ModelRequestError("recusou");
    },
  });
  await expect(definitive.run()).rejects.toBeInstanceOf(ModelRequestError);
  expect(definitive.store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "unavailable", trace: trace("failed") });

  const retried = claudeSetup({ owner: "user-1", chat: async () => { throw new RetryableJobError("429"); } });
  await expect(retried.run()).rejects.toBeInstanceOf(RetryableJobError);
  expect(retried.store.require("01CHAT").status).toBe("running");
});

test("o turno do Claude Code que volta da fila ja rodando (a API reiniciou) termina sem repetir; o que nem comecou roda", async () => {
  const claudeCode = { owner: "user-1", chat: vi.fn(async () => ({ text: "ok", trace: trace("done") })) };
  const { store, run } = claudeSetup(claudeCode);
  store.require("01CHAT").status = "running";

  await run();
  expect(claudeCode.chat).not.toHaveBeenCalled();
  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "internal", answer: CLAUDE_CODE_INTERRUPTED_MESSAGE });

  Object.assign(store.require("01CHAT"), { status: "starting", turnId: "t2" });
  await run();
  expect(claudeCode.chat).toHaveBeenCalledOnce();
});
