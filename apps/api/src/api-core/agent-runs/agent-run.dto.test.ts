import { agentRunDetailSchema } from "@repo/contracts/schemas";
import { expect, test } from "vitest";
import { toAgentRunDto } from "./agent-run.dto";
import type { AgentRunRecord } from "./agent-runtime-client";

const record = (overrides: Partial<AgentRunRecord> = {}): AgentRunRecord => ({
  id: "run-1", userId: "u1", kind: "general-agent", status: "succeeded", prompt: "pinte a sala", projectId: null,
  result: null, error: null, createdAt: new Date("2026-12-11T12:00:00Z"), startedAt: null, finishedAt: null,
  phase: null, conversationId: null, threadId: "t1", meta: {}, ...overrides,
});

test("a fase e a conversa passam como estao, e a execucao solta sai com nulos e metadados vazios", () => {
  expect(toAgentRunDto(record())).toMatchObject({ phase: null, conversationId: null, threadId: "t1", meta: {} });
  expect(toAgentRunDto(record({ phase: "awaiting_transcription", conversationId: "c1" }))).toMatchObject({
    phase: "awaiting_transcription",
    conversationId: "c1",
  });
});

test("os metadados saem tipados: so as chaves conhecidas, e um valor de tipo errado vindo do banco e descartado", () => {
  const meta = toAgentRunDto(
    record({
      meta: { title: "Tinta", situation: "reviewed", url: "https://x.test", scheduledTaskId: "t1", attempt: 2, outra: { a: 1 }, extra: true },
    }),
  ).meta;
  expect(meta).toEqual({ title: "Tinta", situation: "reviewed", url: "https://x.test", scheduledTaskId: "t1", attempt: 2 });

  const junk = toAgentRunDto(record({ meta: { title: 3, situation: "lixo", url: null, scheduledTaskId: [], attempt: "2", ok: 1 } })).meta;
  expect(junk).toEqual({});
  expect(toAgentRunDto(record({ meta: { attempt: -1 } })).meta).toEqual({});
  expect(toAgentRunDto(record({ meta: { attempt: 1.5 } })).meta).toEqual({});
});

test("a pergunta do agente sai so com o texto; o id da chamada fica no banco", () => {
  const meta = toAgentRunDto(record({ status: "awaiting_user", meta: { askUser: { question: "Casa ou Trabalho?", toolCallId: "call-1" } } })).meta;
  expect(meta).toEqual({ askUser: { question: "Casa ou Trabalho?" } });
  expect(toAgentRunDto(record({ meta: { askUser: { question: 3 } } })).meta).toEqual({});
});

test("o que sai do mapeamento passa no esquema do contrato", () => {
  const dto = { ...toAgentRunDto(record({ meta: { situation: "to_review", lixo: 1 } })), project: null, tasks: [], artifacts: [] };
  expect(agentRunDetailSchema.parse(dto)).toEqual(dto);
});
