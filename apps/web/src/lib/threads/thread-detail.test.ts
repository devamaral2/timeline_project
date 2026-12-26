import { type AgentRunDto, promptInjectionMessage, promptInjectionText, sensitiveDataSavedText } from "@repo/contracts";
import { expect, test } from "vitest";
import { runExcerpt } from "./thread-detail";

const run = (overrides: Partial<AgentRunDto> = {}): AgentRunDto => ({
  id: "r1", kind: "chat-turn", status: "succeeded", prompt: "organize", projectId: null, result: null, error: null,
  createdAt: "2026-12-11T09:00:00.000Z", startedAt: null, finishedAt: null, phase: null, conversationId: "t1", threadId: "t1", meta: {}, ...overrides,
});

test("o trecho da execucao e uma linha: a pergunta quando aguarda, o erro quando falhou, a resposta quando acabou", () => {
  expect(runExcerpt(run({ status: "awaiting_user", meta: { askUser: { question: "Em qual projeto:\n Casa ou Trabalho?" } } }))).toBe("Em qual projeto: Casa ou Trabalho?");
  expect(runExcerpt(run({ status: "failed", error: "Sem resposta do modelo" }))).toBe("Sem resposta do modelo");
  expect(runExcerpt(run({ result: { text: "\n\nTrês treinos nesta semana.\nMais um detalhe" } }))).toBe("Três treinos nesta semana.");
  expect(runExcerpt(run({ result: { text: "   " } }))).toBe("");
  expect(runExcerpt(run({ result: "texto solto" }))).toBe("");
  expect(runExcerpt(run({ status: "running" }))).toBe("");
  expect(runExcerpt(run({ status: "awaiting_user" }))).toBe("");
});

test("o trecho da execucao barrada nao mostra o codigo do erro", () => {
  const origin = { source: "mcp" as const, tool: "notion_search" };
  expect(runExcerpt(run({ status: "failed", error: promptInjectionMessage(origin) }))).toBe(promptInjectionText(origin));
  expect(runExcerpt(run({ status: "failed", error: "sensitive_data: the request carries a sensitive value (cpf)" }))).toBe(sensitiveDataSavedText("cpf"));
});
