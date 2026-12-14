import { expect, test } from "vitest";
import {
  agentRunDetailSchema,
  agentRunSchema,
  agentRunUpdatesPageSchema,
  cancelAgentRunResultSchema,
  createAgentRunInputSchema,
} from "../schemas";
import { AGENT_RUN_STATUSES, isActiveAgentRun, isFinishedAgentRun, isOpenAgentRun, legacyAgentRun } from "./agent-run-status";

const run = {
  id: "run-1",
  kind: "general-agent",
  status: "running",
  prompt: "organize a semana",
  projectId: null,
  result: null,
  error: null,
  createdAt: "2026-12-11T12:00:00.000Z",
  startedAt: "2026-12-11T12:00:01.000Z",
  finishedAt: null,
  phase: null,
  conversationId: null,
  threadId: "01H0THREADAAAAAAAAAAAAAAAA",
  meta: {},
};

test("uma execucao em andamento e uma que acabou tem a mesma forma, com datas nulas onde nao chegou", () => {
  expect(agentRunSchema.parse(run)).toEqual(run);
  const done = { ...run, status: "succeeded", result: { text: "feito" }, finishedAt: "2026-12-11T12:00:09.000Z" };
  expect(agentRunSchema.parse(done)).toEqual(done);
  expect(agentRunSchema.safeParse({ ...run, status: "paused" }).success).toBe(false);
  expect(agentRunSchema.safeParse({ ...run, userId: "u1" }).success).toBe(false);
});

test("a fase, a conversa e os metadados tipados acompanham a execucao", () => {
  const meta = { title: "Tinta", situation: "bookmarked", url: "https://exemplo.com", scheduledTaskId: "t1", attempt: 2 };
  const turn = { ...run, phase: "awaiting_transcription", conversationId: "c1", meta };
  expect(agentRunSchema.parse(turn)).toEqual(turn);
  // Uma chave que o contrato nao conhece nao quebra quem le (os metadados crescem por tipo de execucao)...
  expect(agentRunSchema.parse({ ...run, meta: { title: "x", novo: 1 } }).meta).toEqual({ title: "x" });
  // ...mas um valor de tipo errado numa chave conhecida e recusado.
  expect(agentRunSchema.safeParse({ ...run, meta: { situation: "lixo" } }).success).toBe(false);
  expect(agentRunSchema.safeParse({ ...run, meta: { attempt: "2" } }).success).toBe(false);
  expect(agentRunSchema.safeParse({ ...run, phase: 3 }).success).toBe(false);
  expect(agentRunSchema.safeParse({ ...run, meta: undefined }).success).toBe(false);
  expect(agentRunDetailSchema.parse({ ...turn, project: null, tasks: [], artifacts: [] }).conversationId).toBe("c1");
});

test("a pergunta do agente (askUser) acompanha a execucao so com o texto, sem o id da chamada", () => {
  const asked = { ...run, status: "awaiting_user", meta: { askUser: { question: "Em qual projeto: Casa ou Trabalho?" } } };
  expect(agentRunSchema.parse(asked)).toEqual(asked);
  expect(agentRunSchema.parse({ ...run, meta: { askUser: { question: "Qual?", toolCallId: "call-1" } } }).meta).toEqual({ askUser: { question: "Qual?" } });
  expect(agentRunSchema.safeParse({ ...run, meta: { askUser: { question: 3 } } }).success).toBe(false);
});

test("o detalhe leva o projeto e o que a execucao criou", () => {
  const detail = { ...run, project: null, tasks: [], artifacts: [] };
  expect(agentRunDetailSchema.parse(detail)).toEqual(detail);
  expect(agentRunDetailSchema.safeParse({ ...detail, tasks: [{ id: "x" }] }).success).toBe(false);
});

test("o pedido de criacao exige o texto e aceita o projeto", () => {
  expect(createAgentRunInputSchema.parse({ prompt: "  oi  " })).toEqual({ prompt: "oi" });
  expect(createAgentRunInputSchema.parse({ prompt: "oi", projectId: "p1" })).toEqual({ prompt: "oi", projectId: "p1" });
  expect(createAgentRunInputSchema.parse({ prompt: "oi", conversationId: "c1" })).toEqual({ prompt: "oi", conversationId: "c1" });
  expect(createAgentRunInputSchema.safeParse({ prompt: "oi", conversationId: "" }).success).toBe(false);
  expect(createAgentRunInputSchema.safeParse({ prompt: "   " }).success).toBe(false);
  expect(createAgentRunInputSchema.safeParse({ prompt: "oi", userId: "u2" }).success).toBe(false);
});

test("uma pagina de atualizacoes traz o cursor e se a execucao acabou", () => {
  const page = {
    items: [{ seq: 3, type: "text", at: "2026-12-11T12:00:02.000Z", data: { delta: "oi" } }],
    cursor: 3,
    finished: false,
  };
  expect(agentRunUpdatesPageSchema.parse(page)).toEqual(page);
  expect(agentRunUpdatesPageSchema.safeParse({ ...page, items: [{ ...page.items[0], seq: 0 }] }).success).toBe(false);
});

test("o resultado do cancelamento diz a espera de pior caso", () => {
  expect(cancelAgentRunResultSchema.parse({ outcome: "requested", maxLatencyMs: 20_000 })).toEqual({
    outcome: "requested",
    maxLatencyMs: 20_000,
  });
  expect(cancelAgentRunResultSchema.safeParse({ outcome: "queued", maxLatencyMs: 0 }).success).toBe(false);
});

test("so tres estados fecham a execucao", () => {
  expect(AGENT_RUN_STATUSES.filter(isFinishedAgentRun)).toEqual(["succeeded", "failed", "cancelled"]);
});

test("Aguardando resposta e um status novo: a execucao o aceita, nao esta fechada e o worker nao a conduz mais", () => {
  expect(AGENT_RUN_STATUSES).toEqual(["queued", "running", "awaiting_user", "succeeded", "failed", "cancelled"]);
  const waiting = { ...run, status: "awaiting_user", finishedAt: null };
  expect(agentRunSchema.parse(waiting)).toEqual(waiting);
  expect(agentRunDetailSchema.safeParse({ ...waiting, project: null, tasks: [], artifacts: [] }).success).toBe(true);
  expect(isFinishedAgentRun("awaiting_user")).toBe(false);
  expect(isOpenAgentRun("awaiting_user")).toBe(false);
  expect(isActiveAgentRun("awaiting_user")).toBe(true);
});

test("ativa e fila, rodando ou aguardando resposta; so a fila e o que roda sao abertas", () => {
  expect(AGENT_RUN_STATUSES.filter(isActiveAgentRun)).toEqual(["queued", "running", "awaiting_user"]);
  expect(AGENT_RUN_STATUSES.filter(isOpenAgentRun)).toEqual(["queued", "running"]);
});

test("a execucao com Aguardando resposta tem uma forma antiga que os clientes publicados leem", () => {
  const waiting = { ...run, status: "awaiting_user" as const, phase: null };
  // Concluida e com a fase `waiting` (a mesma que `status-map` ja le como "o agente perguntou"): o cliente antigo para de esperar.
  expect(legacyAgentRun(waiting)).toEqual({ ...waiting, status: "succeeded", phase: "waiting" });
  expect(legacyAgentRun({ ...waiting, phase: "asked" })).toEqual({ ...waiting, status: "succeeded", phase: "asked" });
  // Os outros cinco passam como vieram (a mesma referencia).
  for (const status of ["queued", "running", "succeeded", "failed", "cancelled"] as const) {
    const other = { ...run, status };
    expect(legacyAgentRun(other)).toBe(other);
  }
});
