import { describe, expect, it } from "vitest";
import {
  encodeMessage,
  parseServiceMessage,
  parseWorkerMessage,
  type ServiceMessage,
  type WorkerMessage,
} from "./service-protocol";

const start: WorkerMessage = {
  type: "start",
  runId: "r1",
  userId: "u1",
  model: { provider: "openrouter", model: "x/y", effort: "medium" },
  messages: [],
  prompt: "oi",
  capabilities: ["web-access"],
};

describe("protocolo worker <-> servico", () => {
  it("cada mensagem do worker vai e volta pelo fio sem mudar", () => {
    const messages: WorkerMessage[] = [
      start,
      { type: "persisted", seq: 3 },
      { type: "persisted", seq: 9, target: "compaction" },
      { ...start, compaction: { seq: 9, summary: "resumo", firstKeptSeq: 4 } },
      { type: "cancel", reason: "lease_lost" },
      { type: "answer", text: "Casa" },
    ];
    for (const message of messages) expect(parseWorkerMessage(encodeMessage(message))).toEqual(message);
  });

  it("cada mensagem do servico vai e volta pelo fio sem mudar", () => {
    const messages: ServiceMessage[] = [
      { type: "message", seq: 0, message: { role: "user", content: "oi" } },
      { type: "update", update: { type: "tool.started", toolCallId: "c1", name: "web_read", args: { url: "x" } } },
      { type: "update", update: { type: "entity.touched", kind: "task", id: "t1", operation: "create", linkedTo: [{ kind: "artifact", id: "a1" }] } },
      { type: "update", update: { type: "entity.touched", kind: "artifact", id: "a1", operation: "update", name: "Nota", artifactType: "text", linkedTo: [] } },
      { type: "usage", purpose: "turn", round: 1, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } },
      { type: "usage", purpose: "compaction", usage: { input: 900, output: 200, cacheRead: 0, cacheWrite: 0, totalTokens: 1100, cost: 0.002 } },
      { type: "awaiting_user", question: "Qual projeto?", toolCallId: "c1" },
      { type: "compaction", seq: 9, summary: "resumo", firstKeptSeq: 4, tokensBefore: 100, tokensAfter: 20, trigger: "auto" },
      { type: "end", reason: "error", message: "provedor fora", retryable: true },
    ];
    for (const message of messages) expect(parseServiceMessage(encodeMessage(message))).toEqual(message);
  });

  it("o start sem lista de mensagens e sem capabilities vale como execucao nova sem capabilities", () => {
    const parsed = parseWorkerMessage(JSON.stringify({ type: "start", runId: "r1", userId: "u1", model: start.type === "start" ? start.model : undefined, prompt: "oi" }));

    expect(parsed).toMatchObject({ type: "start", messages: [], capabilities: [] });
  });

  it("recusa o que nao e JSON, o tipo desconhecido e o que falta num campo obrigatorio", () => {
    expect(parseWorkerMessage("nao e json")).toBeUndefined();
    expect(parseWorkerMessage(JSON.stringify({ type: "ping" }))).toBeUndefined();
    expect(parseWorkerMessage(JSON.stringify({ type: "persisted" }))).toBeUndefined();
    expect(parseWorkerMessage(JSON.stringify({ type: "start", runId: "r1" }))).toBeUndefined();
    expect(parseServiceMessage(JSON.stringify({ type: "end", reason: "boom" }))).toBeUndefined();
  });

  it("uma mensagem da transcricao precisa de um role, e guarda o resto como o pi o escreveu", () => {
    const wire = JSON.stringify({ type: "message", seq: 1, message: { content: "sem role" } });
    expect(parseServiceMessage(wire)).toBeUndefined();

    const message = { role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input: 1 }, extra: true };
    expect(parseServiceMessage(JSON.stringify({ type: "message", seq: 1, message }))).toMatchObject({ message });
  });
});
