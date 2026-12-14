import type { AgentRunDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { runExcerpt } from "./thread-detail";
import { situationChoiceOf, situationChoices, situationFromChoice } from "./thread-groups";

const run = (overrides: Partial<AgentRunDto> = {}): AgentRunDto => ({
  id: "r1", kind: "chat-turn", status: "succeeded", prompt: "organize", projectId: null, result: null, error: null,
  createdAt: "2026-12-11T09:00:00.000Z", startedAt: null, finishedAt: null, phase: null, conversationId: "t1", threadId: "t1", meta: {}, ...overrides,
});

test("sem marcacao e a situacao vazia, e a rotina em Rotinas conta como sem marcacao (o padrao dela)", () => {
  expect(situationChoiceOf(null)).toBe("none");
  expect(situationChoiceOf("routines")).toBe("none");
  expect(situationChoiceOf("awaiting_review")).toBe("awaiting_review");
  expect(situationFromChoice("none")).toBe("awaiting_review");
  expect(situationFromChoice("finished")).toBe("finished");
});

test("as quatro escolhas, na ordem da lista; a ultima se chama Sem marcacao, e Padrao (Rotinas) na rotina", () => {
  expect(situationChoices("chat").map(({ value, label, current }) => [value, label, current])).toEqual([
    ["awaiting_review", "Aguardar revisão", "Aguardando revisão"],
    ["reserved", "Reservar", "Reservada"],
    ["finished", "Finalizar", "Finalizada"],
    ["none", "Sem marcação", "Sem marcação"],
  ]);
  expect(situationChoices("routine").at(-1)).toMatchObject({ value: "none", label: "Padrão (Rotinas)", current: "Padrão (Rotinas)" });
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
