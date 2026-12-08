import type { AgentTraceDto } from "@repo/contracts";
import { expect, test, vi } from "vitest";
import { HermesRequestError, HermesRunInterruptedError, notDelivered, type HermesChatInput } from "../../infrastructure/hermes/hermes.client";
import { RetryableJobError } from "../../infrastructure/jobs/jobs.service";
import { HERMES_OFF_MESSAGE, HERMES_OTHER_OWNER_MESSAGE, HermesTurnWorker } from "./hermes-turn-worker";
import { toRequestDto } from "./request-view";
import { InMemoryRequestStore } from "./testing/in-memory-request-store";

const trace = (status: AgentTraceDto["status"], toolStatus: "running" | "done" | "failed" = "done"): AgentTraceDto => ({
  route: "hermes", status, fields: [{ label: "Modelo", value: "m" }],
  entries: [
    { id: "request", kind: "request", label: "Pedido", status: "done" },
    { id: "c1", kind: "tool", label: "Criou uma tarefa", source: "mcp_braid_create_task", status: toolStatus },
  ],
});

function setup(chat?: (input: HermesChatInput) => Promise<{ text: string; trace: AgentTraceDto }>, mcpOwner?: string) {
  const store = new InMemoryRequestStore();
  const first = store.seed({ id: "01FIRST", prompt: "oi", route: "hermes", status: "completed" });
  const request = store.seed({ id: "01NEXT", prompt: "crie uma tarefa", route: "hermes", status: "queued", sessionId: first.id });
  const hermes = chat ? { chat: vi.fn(chat) } : undefined;
  const progress = vi.fn(async () => {});
  const signal = new AbortController().signal;
  return { store, request, hermes, progress, run: (id = request.id) => new HermesTurnWorker(store, hermes, mcpOwner).run(id, { signal, progress }) };
}

test("a mensagem vai na sessao do primeiro pedido; a resposta e o rastro ficam no pedido, que termina", async () => {
  const { store, hermes, progress, run } = setup(async (input) => {
    input.onTrace?.(trace("running", "running"));
    return { text: "Feito.", trace: trace("done") };
  });

  await run();

  expect(hermes?.chat).toHaveBeenCalledWith(expect.objectContaining({ text: "crie uma tarefa", sessionId: "braid-user-1-01FIRST" }));
  expect(progress).toHaveBeenCalledWith({ trace: trace("running", "running") });
  expect(store.require("01NEXT")).toMatchObject({ status: "completed", answer: "Feito.", trace: trace("done") });
  // Sem passos gravados: a lista do chat sai do rastro.
  expect(toRequestDto(store.require("01NEXT"), [], []).steps).toEqual([
    { id: "c1", agent: "mcp_braid_create_task", label: "Criou uma tarefa", status: "completed" },
  ]);
});

test("o primeiro pedido de uma sessao usa o proprio id como sessao do Hermes", async () => {
  const { hermes, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.require("01FIRST").status = "queued";
  await run("01FIRST");
  expect(hermes?.chat).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "braid-user-1-01FIRST" }));
});

test("numa conversa (tarefa chat) a sessao do Hermes e o id da conversa, em todo turno", async () => {
  const { hermes, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.seed({ id: "01CHAT", prompt: "oi", kind: "chat", route: "hermes", status: "queued", sessionId: "01FIRST", turnId: "t1" });
  await run("01CHAT");
  expect(hermes?.chat).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "braid-user-1-01CHAT" }));
});

test("numa conversa o Hermes recebe o id dela como contexto, fora do texto da pessoa; num pedido antigo, nao", async () => {
  const { hermes, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.seed({ id: "01CHAT", prompt: "coloque no projeto Casa", kind: "chat", route: "hermes", status: "queued", turnId: "t1" });

  await run("01CHAT");
  await run();

  const [chat, request] = (hermes?.chat.mock.calls ?? []).map(([input]) => input);
  expect(chat).toMatchObject({ text: "coloque no projeto Casa", context: expect.stringContaining("01CHAT") });
  expect(chat?.context).toContain("set_conversation_project");
  expect(chat?.context).toContain("send_conversation_to_review");
  expect(request?.context).toBeUndefined();
});

test("numa execucao agendada o Hermes e avisado de que nao agenda nada; numa conversa, de como agendar", async () => {
  const { hermes, run, store } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.seed({ id: "01RUN", prompt: "resuma meus e-mails", kind: "cron_run", route: "hermes", status: "queued" });
  store.seed({ id: "01CHAT", prompt: "oi", kind: "chat", route: "hermes", status: "queued", turnId: "t1" });

  await run("01RUN");
  await run("01CHAT");

  const [execution, chat] = (hermes?.chat.mock.calls ?? []).map(([input]) => input.context);
  expect(execution).toContain("execução de uma tarefa agendada");
  expect(execution).toContain("Não crie, altere nem exclua tarefas agendadas");
  expect(chat).toContain("create_scheduled_task");
});

test("o rastro e escrito no progresso no maximo uma vez por intervalo, e uma escrita que falha nao quebra o turno", async () => {
  const { store, progress, run } = setup(async (input) => {
    for (let index = 0; index < 5; index += 1) input.onTrace?.(trace("running"));
    return { text: "ok", trace: trace("done") };
  });
  progress.mockRejectedValue(new Error("db down"));

  await run();

  expect(progress).toHaveBeenCalledTimes(1);
  expect(store.require("01NEXT").status).toBe("completed");
});

test("falha definitiva do Hermes: o pedido falha com um codigo seguro e o ultimo rastro, e o erro sobe para a fila", async () => {
  const { store, run } = setup(async (input) => {
    input.onTrace?.(trace("failed", "failed"));
    throw new HermesRequestError("Hermes responded 500 with a secret");
  });

  await expect(run()).rejects.toBeInstanceOf(HermesRequestError);

  const request = store.require("01NEXT");
  expect(request).toMatchObject({ status: "failed", errorCode: "unavailable", trace: trace("failed", "failed") });
  expect(request.answer).toBeUndefined();
});

test("a execucao que o Hermes devolve como interrompida deixa o pedido interrompido, e o erro dele deixa failed", async () => {
  const stopped = setup(async () => { throw new HermesRunInterruptedError("Hermes run was cancelled"); });
  await expect(stopped.run()).rejects.toBeInstanceOf(HermesRunInterruptedError);
  expect(stopped.store.require("01NEXT")).toMatchObject({ status: "interrupted", finishedAt: expect.any(Date) });

  const broken = setup(async () => { throw new HermesRequestError("Hermes run failed"); });
  await expect(broken.run()).rejects.toBeInstanceOf(HermesRequestError);
  expect(broken.store.require("01NEXT").status).toBe("failed");
});

test("a execucao agendada fica marcada como podendo ter agido antes de o turno sair, a menos que ele nao chegue", async () => {
  // O Hermes age por fora do registro da execucao: e a marca que impede a nova tentativa (ADR 0036).
  const asScheduledRun = (setupResult: ReturnType<typeof setup>) => {
    setupResult.store.require("01NEXT").kind = "cron_run";
    return setupResult;
  };
  const mark = (setupResult: ReturnType<typeof setup>) => setupResult.store.require("01NEXT").mayHaveActed ?? false;

  let whileWorking: boolean | undefined;
  const answered = asScheduledRun(setup(async () => {
    whileWorking = mark(answered);
    return { text: "ok", trace: trace("done") };
  }));
  await answered.run();
  expect(whileWorking).toBe(true);
  expect(mark(answered)).toBe(true);

  const lost = asScheduledRun(setup(async () => { throw new HermesRequestError("Lost the connection to Hermes"); }));
  await expect(lost.run()).rejects.toBeInstanceOf(HermesRequestError);
  expect(mark(lost)).toBe(true);

  const refused = asScheduledRun(setup(async () => { throw notDelivered(new HermesRequestError("Hermes responded 400")); }));
  await expect(refused.run()).rejects.toBeInstanceOf(HermesRequestError);
  expect(mark(refused)).toBe(false);

  // Fora de uma execucao agendada nada e marcado.
  const chat = setup(async () => ({ text: "ok", trace: trace("done") }));
  await chat.run();
  expect(mark(chat)).toBe(false);
});

test("a execucao agendada que volta a fila ja marcada nao e entregue de novo: termina interrompida", async () => {
  // Uma tentativa anterior do job pode ter entregue o turno e caido antes de encerrar a execucao (ADR 0036).
  const { store, hermes, run } = setup(async () => ({ text: "ok", trace: trace("done") }));
  Object.assign(store.require("01NEXT"), { kind: "cron_run", status: "running", mayHaveActed: true });

  await run();

  expect(hermes?.chat).not.toHaveBeenCalled();
  expect(store.require("01NEXT")).toMatchObject({ status: "interrupted", errorCode: "unavailable", mayHaveActed: true });
});

test("com o dono do MCP definido, a execucao agendada de outra pessoa nao vai ao Hermes; o pedido comum vai", async () => {
  // O que o Hermes faz pelas ferramentas sai na conta do dono do MCP (ADR 0019).
  const { store, hermes, run } = setup(async () => ({ text: "ok", trace: trace("done") }), "dono-do-mcp");
  store.seed({ id: "01RUN", prompt: "resuma meus e-mails", kind: "cron_run", route: "hermes", status: "queued" });

  await run("01RUN");

  expect(hermes?.chat).not.toHaveBeenCalled();
  expect(store.require("01RUN")).toMatchObject({ status: "failed", errorCode: "forbidden", answer: HERMES_OTHER_OWNER_MESSAGE });
  expect(store.require("01RUN").mayHaveActed).toBeUndefined();

  await run();
  expect(hermes?.chat).toHaveBeenCalledTimes(1);

  const owner = setup(async () => ({ text: "ok", trace: trace("done") }), "user-1");
  owner.store.require("01NEXT").kind = "cron_run";
  await owner.run();
  expect(owner.hermes?.chat).toHaveBeenCalledTimes(1);
});

test("erro que a fila ainda vai tentar de novo nao encerra o pedido", async () => {
  const { store, run } = setup(async () => { throw new RetryableJobError("Hermes responded 503"); });
  await expect(run()).rejects.toBeInstanceOf(RetryableJobError);
  expect(store.require("01NEXT").status).toBe("running");
});

test("com o Hermes desligado o pedido falha na hora com o aviso, sem tentar de novo", async () => {
  const { store, run } = setup();
  await run();
  expect(store.require("01NEXT")).toMatchObject({ status: "failed", errorCode: "unavailable", answer: HERMES_OFF_MESSAGE });
});

test("pedido cancelado ou ja terminado nao chama o Hermes", async () => {
  const { store, hermes, run } = setup(async () => ({ text: "ok", trace: trace("done") }));
  await store.cancel("01NEXT");
  await run();
  expect(hermes?.chat).not.toHaveBeenCalled();
});

test("o worker que perdeu a posse do job nao entrega a execucao ao Hermes, e o pedido segue aberto", async () => {
  const { store, hermes, run } = setup(async () => ({ text: "ok", trace: trace("done") }));
  store.require("01NEXT").kind = "cron_run";
  vi.spyOn(store, "setMayHaveActed").mockRejectedValueOnce(new RetryableJobError("posse perdida"));

  await expect(run()).rejects.toBeInstanceOf(RetryableJobError);

  expect(hermes?.chat).not.toHaveBeenCalled();
  expect(store.require("01NEXT").mayHaveActed).toBeUndefined();
});
