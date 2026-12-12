import type { AgentRunUpdateDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { applyUpdates, emptyTimeline } from "./timeline";

let next = 0;
const update = (type: string, data: unknown, seq = ++next): AgentRunUpdateDto => ({ seq, type, at: "2026-12-11T12:00:00.000Z", data });

test("uma conversa vira a lista de mensagens, na ordem, e o cursor e o ultimo seq", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("run.queued", { kind: "general-agent" }),
    update("message", { role: "user", text: "organize a semana" }),
    update("message", { role: "assistant", text: "Pronto." }),
  ]);
  expect(state.cursor).toBe(3);
  expect(state.entries.map((entry) => [entry.kind, entry.kind === "message" ? entry.role : "", entry.kind === "message" ? entry.text : ""])).toEqual([
    ["message", "user", "organize a semana"],
    ["message", "assistant", "Pronto."],
  ]);
});

test("atualizacao ja vista (a pagina e o stream se sobrepoem) nao entra duas vezes", () => {
  next = 0;
  const first = [update("message", { role: "user", text: "oi" }), update("message", { role: "assistant", text: "ola" })];
  const state = applyUpdates(applyUpdates(emptyTimeline(), first), [first[1], update("message", { role: "assistant", text: "mais" })]);
  expect(state.entries.map((entry) => (entry.kind === "message" ? entry.text : ""))).toEqual(["oi", "ola", "mais"]);
  expect(state.cursor).toBe(3);
});

test("lacuna no seq (o prompt do sistema nao sai) nao atrapalha", () => {
  const state = applyUpdates(emptyTimeline(), [update("message", { role: "user", text: "oi" }, 2), update("message", { role: "assistant", text: "ola" }, 5)]);
  expect(state.cursor).toBe(5);
  expect(state.entries).toHaveLength(2);
});

test("o texto que chega aos poucos aparece uma vez, e a mensagem do agente o substitui em vez de repeti-lo", () => {
  next = 0;
  const midway = applyUpdates(emptyTimeline(), [
    update("message", { role: "user", text: "oi" }),
    update("text", { delta: "Estou " }),
    update("text", { delta: "pensando" }),
  ]);
  expect(midway.pending).toBe("Estou pensando");
  const done = applyUpdates(midway, [update("message", { role: "assistant", text: "Estou pensando. Pronto." })]);
  expect(done.pending).toBe("");
  expect(done.entries.map((entry) => (entry.kind === "message" ? entry.text : ""))).toEqual(["oi", "Estou pensando. Pronto."]);
});

test("a resposta descartada leva o texto provisorio junto", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("text", { delta: "meio de frase" }), update("message.discarded", { stopReason: "error" })]);
  expect(state.pending).toBe("");
  expect(state.entries).toEqual([]);
});

test("recarregar no meio e continuar do cursor da o mesmo que ter visto tudo de uma vez", () => {
  next = 0;
  const all = [
    update("run.queued", { kind: "general-agent" }),
    update("message", { role: "user", text: "oi" }),
    update("text", { delta: "ola " }),
    update("text", { delta: "mundo" }),
    update("tool.started", { toolCallId: "t1", name: "create_task", args: {} }),
    update("tool.finished", { toolCallId: "t1", name: "create_task", isError: false }),
    update("message", { role: "assistant", text: "ola mundo" }),
    update("run.finished", { status: "succeeded", error: null }),
  ];
  const whole = applyUpdates(emptyTimeline(), all);
  const reloaded = applyUpdates(applyUpdates(emptyTimeline(), all.slice(0, 4)), all.slice(2));
  expect(reloaded).toEqual(whole);
});

test("uma ferramenta aparece rodando e depois concluida ou com erro, pelo toolCallId", () => {
  next = 0;
  const running = applyUpdates(emptyTimeline(), [update("tool.started", { toolCallId: "t1", name: "create_task", args: {} })]);
  expect(running.entries).toEqual([{ kind: "tool", seq: 1, toolCallId: "t1", name: "create_task", state: "running" }]);
  const done = applyUpdates(running, [
    update("tool.finished", { toolCallId: "t1", name: "create_task", isError: false }),
    update("tool.started", { toolCallId: "t2", name: "create_artifact", args: {} }),
    update("tool.finished", { toolCallId: "t2", name: "create_artifact", isError: true }),
  ]);
  expect(done.entries.map((entry) => (entry.kind === "tool" ? [entry.toolCallId, entry.state] : null))).toEqual([["t1", "done"], ["t2", "failed"]]);
});

test("o fim de uma ferramenta cujo inicio ficou numa tentativa anterior entra como uma linha so", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("tool.finished", { toolCallId: "t9", name: "list_tasks", isError: false, replayed: true })]);
  expect(state.entries).toEqual([{ kind: "tool", seq: 1, toolCallId: "t9", name: "list_tasks", state: "done" }]);
});

test("retomada, nova tentativa e lease vencido viram avisos; o que o runtime guarda so para si some", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("run.queued", { kind: "general-agent" }),
    update("run.started", { attempt: 1 }),
    update("job.lease_expired", { attempt: 1 }),
    update("run.retry", { attempt: 1, error: "queda" }),
    update("run.resumed", { unansweredToolCalls: ["t1"] }),
  ]);
  expect(state.entries.map((entry) => (entry.kind === "notice" ? entry.notice : null))).toEqual(["lease_expired", "retry", "resumed"]);
});

test("a atualizacao que fecha a execucao guarda o desfecho", () => {
  next = 0;
  expect(applyUpdates(emptyTimeline(), [update("run.finished", { status: "cancelled", error: null })]).finished).toEqual({ status: "cancelled", error: null });
  expect(applyUpdates(emptyTimeline(), [update("run.finished", { status: "failed", error: "sem modelo" })]).finished).toEqual({ status: "failed", error: "sem modelo" });
  expect(applyUpdates(emptyTimeline(), [update("message", { role: "user", text: "oi" })]).finished).toBeUndefined();
});

test("as tool messages (resultado de ferramenta) nao viram fala", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("message", { role: "tool", text: "{...}", toolName: "x", isError: false })]);
  expect(state.entries).toEqual([]);
  expect(state.cursor).toBe(1);
});
