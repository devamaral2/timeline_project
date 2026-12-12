import type { AgentTraceDto } from "@repo/contracts";
import { expect, test, vi } from "vitest";
import { type ClaudeCodeChat, type ClaudeCodeReply, type ClaudeCodeTurnInput, emptyUsage } from "@repo/claude-code";
import { ModelRequestError, type ModelChatInput } from "../../infrastructure/model-agent/model-agent";
import { RetryableJobError } from "../../infrastructure/jobs/jobs.service";
import { CLAUDE_CODE_INTERRUPTED_MESSAGE, CLAUDE_CODE_OWNER_ONLY_MESSAGE, MODEL_OFF_MESSAGE, ModelTurnWorker } from "./model-turn-worker";
import { toRequestDto } from "./request-view";
import { InMemoryRequestStore } from "./testing/in-memory-request-store";

const trace = (status: AgentTraceDto["status"], toolStatus: "running" | "done" | "failed" = "done"): AgentTraceDto => ({
  route: "model", status, fields: [{ label: "Modelo", value: "claude-opus-5-5" }],
  entries: [
    { id: "request", kind: "request", label: "Pedido", status: "done" },
    { id: "toolu_1", kind: "tool", label: "Criou uma tarefa", source: "create_task", status: toolStatus },
  ],
});

const SELECTION = { provider: "openai", model: "gpt-6.2-sol", effort: "high" } as const;

// 2026-11-18 14:30 em Sao Paulo.
const NOW = new Date("2026-11-18T17:30:00.000Z");

function setup(chat?: (input: ModelChatInput) => Promise<{ text: string; trace: AgentTraceDto }>) {
  const store = new InMemoryRequestStore();
  const first = store.seed({ id: "01FIRST", prompt: "oi", route: "steps", status: "completed", answer: "Olá! Em que posso ajudar?" });
  store.seed({ id: "01LOST", prompt: "isso falhou", route: "model", status: "failed", sessionId: first.id });
  const request = store.seed({ id: "01NEXT", prompt: "crie uma tarefa", route: "model", status: "queued", sessionId: first.id, model: SELECTION });
  // Outro usuario na mesma sessao nao entra na conversa.
  store.seed({ id: "01ALIEN", prompt: "segredo", route: "model", status: "completed", answer: "x", userId: "outro", sessionId: first.id });
  const agent = chat ? { chat: vi.fn(chat) } : undefined;
  const progress = vi.fn(async () => {});
  const signal = new AbortController().signal;
  return {
    store, request, agent, progress,
    run: (id = request.id) => new ModelTurnWorker(store, agent, () => NOW).run(id, { signal, progress }),
  };
}

test("as trocas anteriores da sessao vao junto, so as respondidas; a resposta e o rastro ficam no pedido", async () => {
  const { store, agent, progress, run } = setup(async (input) => {
    input.onTrace?.(trace("running", "running"));
    return { text: "Feito.", trace: trace("done") };
  });

  await run();

  expect(agent?.chat).toHaveBeenCalledWith(expect.objectContaining({
    selection: SELECTION,
    text: "crie uma tarefa",
    history: [{ role: "user", text: "oi" }, { role: "assistant", text: "Olá! Em que posso ajudar?" }],
    context: expect.stringContaining("2026-11-18T14:30:00-03:00"),
  }));
  expect(progress).toHaveBeenCalledWith({ trace: trace("running", "running") });
  expect(store.require("01NEXT")).toMatchObject({ status: "completed", answer: "Feito.", trace: trace("done") });
  // Sem passos gravados: a lista do chat sai do rastro.
  expect(toRequestDto(store.require("01NEXT"), [], []).steps).toEqual([
    { id: "toolu_1", agent: "create_task", label: "Criou uma tarefa", status: "completed" },
  ]);
});

test("o primeiro pedido de uma sessao vai sem historico", async () => {
  const { agent, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.require("01FIRST").route = "model";
  store.require("01FIRST").status = "queued";
  store.require("01FIRST").model = SELECTION;
  await run("01FIRST");
  expect(agent?.chat).toHaveBeenCalledWith(expect.objectContaining({ text: "oi", history: [] }));
});

test("numa conversa o modelo recebe o id dela, para pedir a troca de projeto; num pedido antigo, nao", async () => {
  const { agent, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.seed({ id: "01CHAT", prompt: "coloque no projeto Casa", kind: "chat", route: "model", status: "queued", model: SELECTION, turnId: "t1" });

  await run("01CHAT");
  await run();

  const [chat, request] = (agent?.chat.mock.calls ?? []).map(([input]) => input.context);
  expect(chat).toContain("01CHAT");
  expect(chat).toContain("set_conversation_project");
  expect(chat).toContain("send_conversation_to_review");
  expect(request).not.toContain("set_conversation_project");
  expect(request).not.toContain("send_conversation_to_review");
});

test("numa execucao agendada o modelo nao recebe a ferramenta de agendar; nos demais pedidos, recebe", async () => {
  const { agent, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.seed({ id: "01RUN", prompt: "resuma", kind: "cron_run", route: "model", status: "queued", model: SELECTION });

  await run("01RUN");
  await run();

  const [execution, request] = (agent?.chat.mock.calls ?? []).map(([input]) => input);
  expect(execution?.withheldTools).toEqual(["create_scheduled_task"]);
  expect(execution?.context).toContain("execução de uma tarefa agendada");
  expect(request?.withheldTools).toBeUndefined();
});

test("a execucao agendada em que o modelo vai agir fica marcada, e continua marcada se o turno falhar", async () => {
  // O que o modelo grava pelo MCP nao fica ligado a execucao: e a marca que impede a nova tentativa (ADR 0036).
  const { store, run } = setup(async (input) => {
    await input.onActing?.();
    throw new ModelRequestError("O modelo demorou demais para responder.");
  });
  store.require("01NEXT").kind = "cron_run";

  await expect(run()).rejects.toBeInstanceOf(ModelRequestError);

  expect(store.require("01NEXT")).toMatchObject({ status: "failed", mayHaveActed: true });
});

test("a execucao agendada marcada que volta ao worker termina interrompida, sem chegar ao modelo de novo", async () => {
  const { agent, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  Object.assign(store.require("01NEXT"), { kind: "cron_run", mayHaveActed: true });

  await run();

  expect(agent?.chat).not.toHaveBeenCalled();
  expect(store.require("01NEXT")).toMatchObject({ status: "interrupted", errorCode: "unavailable" });
});

test("o worker que perdeu a posse do job nao marca a execucao nem age, e o pedido segue aberto", async () => {
  const { store, run } = setup(async (input) => {
    await input.onActing?.();
    return { text: "Feito.", trace: trace("done") };
  });
  store.require("01NEXT").kind = "cron_run";
  vi.spyOn(store, "setMayHaveActed").mockRejectedValueOnce(new RetryableJobError("posse perdida"));

  await expect(run()).rejects.toBeInstanceOf(RetryableJobError);

  expect(store.require("01NEXT").status).toBe("running");
  expect(store.require("01NEXT").mayHaveActed).toBeUndefined();
});

test("sem nenhuma chave de provedor o pedido termina com o aviso, sem tentar de novo", async () => {
  const { store, run } = setup();
  await run();
  expect(store.require("01NEXT")).toMatchObject({ status: "failed", errorCode: "unavailable", answer: MODEL_OFF_MESSAGE });
});

test("pedido de outra rota ou ja terminado nao chega ao modelo", async () => {
  const { agent, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.require("01NEXT").route = "hermes";
  await run();
  await run("01FIRST");
  expect(agent?.chat).not.toHaveBeenCalled();
});

test("falha definitiva termina o pedido com o ultimo rastro; a que a fila repete deixa o pedido aberto", async () => {
  const definitive = setup(async (input) => {
    input.onTrace?.(trace("failed", "failed"));
    throw new ModelRequestError("recusou");
  });
  await expect(definitive.run()).rejects.toBeInstanceOf(ModelRequestError);
  expect(definitive.store.require("01NEXT")).toMatchObject({ status: "failed", errorCode: "unavailable", trace: trace("failed", "failed") });

  const retried = setup(async () => { throw new RetryableJobError("429"); });
  await expect(retried.run()).rejects.toBeInstanceOf(RetryableJobError);
  expect(retried.store.require("01NEXT").status).toBe("running");
});

/** A resposta do Claude Code com o que o turno do worker tambem le (o consumo); a fila antiga so usa o texto e o rastro. */
const claudeReply = (text: string): ClaudeCodeReply => ({ text, trace: trace("done"), usage: emptyUsage(), costUsd: 0 });

const CLAUDE = { provider: "claude_code", model: "default", effort: "medium" } as const;

function claudeSetup(claudeCode?: ClaudeCodeChat) {
  const store = new InMemoryRequestStore();
  store.seed({ id: "01CHAT", prompt: "/context", kind: "chat", route: "model", status: "queued", model: CLAUDE, turnId: "t1" });
  const agent = { chat: vi.fn(async () => ({ text: "nao devia", trace: trace("done") })) };
  const progress = vi.fn(async () => {});
  const worker = new ModelTurnWorker(store, agent, () => NOW, claudeCode);
  return { store, agent, run: () => worker.run("01CHAT", { signal: new AbortController().signal, progress }) };
}

test("com a assinatura do Claude o turno vai ao Claude Code, sem historico; a sessao dele fica na conversa e o turno seguinte a retoma", async () => {
  const claudeCode = {
    owner: "user-1",
    chat: vi.fn(async (input: ClaudeCodeTurnInput) => {
      await input.onSession?.("sess-1");
      return claudeReply("Contexto: 12%");
    }),
  };
  const { store, agent, run } = claudeSetup(claudeCode);

  await run();

  expect(agent.chat).not.toHaveBeenCalled();
  const first = claudeCode.chat.mock.calls[0]?.[0];
  expect(first).toMatchObject({ selection: CLAUDE, text: "/context", context: expect.stringContaining("2026-11-18T14:30:00-03:00") });
  expect(first?.context).toContain("Claude Code");
  expect(first).not.toHaveProperty("resume");
  expect(store.require("01CHAT")).toMatchObject({ status: "completed", answer: "Contexto: 12%", claudeSessionId: "sess-1" });

  Object.assign(store.require("01CHAT"), { status: "queued", prompt: "e agora?", turnId: "t2" });
  await run();
  expect(claudeCode.chat.mock.calls[1]?.[0]).toMatchObject({ text: "e agora?", resume: "sess-1" });
});

test("sem o Claude Code neste ambiente a escolha dele termina com o aviso, sem cair no outro provedor", async () => {
  const { store, agent, run } = claudeSetup();
  await run();
  expect(agent.chat).not.toHaveBeenCalled();
  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "unavailable", answer: MODEL_OFF_MESSAGE });
});

test("o turno do Claude Code de outra pessoa (nao o dono desta maquina) falha sem chegar ao claude", async () => {
  const claudeCode = { owner: "dono", chat: vi.fn(async () => claudeReply("nao devia")) };
  const { store, agent, run } = claudeSetup(claudeCode);

  await run();

  expect(claudeCode.chat).not.toHaveBeenCalled();
  expect(agent.chat).not.toHaveBeenCalled();
  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "forbidden", answer: CLAUDE_CODE_OWNER_ONLY_MESSAGE });
});

test("o turno do Claude Code que volta da fila ja rodando (a API reiniciou) termina sem repetir; o que nem comecou roda", async () => {
  const claudeCode = { owner: "user-1", chat: vi.fn(async () => claudeReply("ok")) };
  const { store, run } = claudeSetup(claudeCode);
  store.require("01CHAT").status = "running";

  await run();
  expect(claudeCode.chat).not.toHaveBeenCalled();
  expect(store.require("01CHAT")).toMatchObject({ status: "failed", errorCode: "internal", answer: CLAUDE_CODE_INTERRUPTED_MESSAGE });

  Object.assign(store.require("01CHAT"), { status: "starting", turnId: "t2" });
  await run();
  expect(claudeCode.chat).toHaveBeenCalledOnce();
});
