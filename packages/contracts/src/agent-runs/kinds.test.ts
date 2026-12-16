import { expect, test } from "vitest";
import { DEFAULT_AGENT_RUN_KIND } from "./agent-run-status";
import {
  AGENT_RUN_KINDS,
  agentRunPayloadSchemas,
  isAgentRunKind,
  parseAgentRunPayload,
  type AgentRunKind,
  type AgentRunPayload,
} from "./kinds";

/** Um payload por tipo, na forma que o API grava ao criar a execucao (ou o fluxo relata). */
const examples: { [K in AgentRunKind]: AgentRunPayload<K> } = {
  // agents-store.runtime-client.ts `createRun`
  "general-agent": { prompt: "organize a semana" },
  "chat-turn": {
    text: "o que tenho amanha?",
    route: "steps",
    context: { screen: "task", entityId: "t1" },
    model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" },
  },
  "entity-edit": { text: "troque para 30 min", entityType: "food_artifact", entityId: "a1" },
  voice: { transcript: "cria uma tarefa pagar a luz amanha" },
  // packages/domain `FoodGenerationPayload`, sem o usuario (ele e o da execucao)
  "food-generation": { artifactId: "a1", expectedRevision: 3, name: "Arroz", description: "100 g de arroz cozido" },
  "agent-file-edit": { path: "skills/agenda.md", request: "Explique melhor a regra de datas" },
  "scheduled-run": { scheduledFor: "2026-12-13T09:00:00.000Z", trigger: "schedule", attempt: 1 },
  "transcription-format": { transcriptionRunId: "run-9", artifactId: "a7" },
  deploy: {
    commit: "2dc75d935",
    message: "docs(e2e): 76 cenarios",
    trigger: "timer",
    startedAt: "2026-12-12T10:00:00.000Z",
    finishedAt: null,
    status: "running",
    conclusion: null,
    sessions: [
      {
        id: "web",
        title: "Web",
        steps: [{ id: "build", name: "Build", state: "running", light: false, startedAt: "2026-12-12T10:00:01.000Z", finishedAt: null, note: null, logBytes: 0 }],
      },
    ],
  },
  "save-content": { source: "daily-reading", title: "Uma pagina", url: "https://example.com/a" },
  transcription: { url: "https://www.youtube.com/watch?v=abc" },
  // `localChatTurnReportSchema`, sem o id e o status (a identidade e a fase da execucao)
  "local-chat-turn": {
    message: "rode os testes",
    answer: "Passaram.",
    trace: [{ tool: "Bash", summary: "pnpm test" }],
    model: "claude-opus-5-5",
    effort: "high",
    usage: { inputTokens: 10, outputTokens: 2, costUsd: 0.01 },
  },
  "toolkit-guide": { toolkitSlug: "gmail" },
};

test("every run kind round-trips its payload, and the list covers them all", () => {
  expect(Object.keys(examples).sort()).toEqual([...AGENT_RUN_KINDS].sort());
  for (const kind of AGENT_RUN_KINDS) {
    const payload = JSON.parse(JSON.stringify(examples[kind]));
    expect(parseAgentRunPayload(kind, payload), kind).toEqual({ success: true, data: payload });
  }
});

test("the kind is the discriminator: the same payload is right for one kind and wrong for another", () => {
  expect(parseAgentRunPayload("general-agent", { prompt: "oi" })?.success).toBe(true);
  expect(parseAgentRunPayload("voice", { prompt: "oi" })?.success).toBe(false);
  expect(parseAgentRunPayload("voice", { transcript: "oi" })?.success).toBe(true);
  expect(parseAgentRunPayload("not-a-kind", {})).toBeUndefined();
  expect(isAgentRunKind("chat-turn")).toBe(true);
  expect(isAgentRunKind("not-a-kind")).toBe(false);
});

test("the agent the API creates by default is one of the kinds", () => {
  expect(isAgentRunKind(DEFAULT_AGENT_RUN_KIND)).toBe(true);
});

test("payloads refuse what they do not name, and the empty ones", () => {
  expect(parseAgentRunPayload("general-agent", { prompt: "   " })?.success).toBe(false);
  expect(parseAgentRunPayload("general-agent", { prompt: "oi", userId: "u2" })?.success).toBe(false);
  expect(parseAgentRunPayload("chat-turn", { text: "oi", route: "hermes" })?.success).toBe(false);
  expect(parseAgentRunPayload("chat-turn", { text: "oi", route: "model" })?.success).toBe(true);
  expect(parseAgentRunPayload("entity-edit", { text: "x", entityType: "project", entityId: "p" })?.success).toBe(false);
  expect(parseAgentRunPayload("scheduled-run", { scheduledFor: "amanha", trigger: "manual", attempt: 1 })?.success).toBe(false);
  expect(parseAgentRunPayload("scheduled-run", { scheduledFor: null, trigger: "schedule", attempt: 0 })?.success).toBe(false);
  expect(parseAgentRunPayload("save-content", { source: "email", title: "x" })?.success).toBe(false);
  expect(parseAgentRunPayload("transcription", { url: "ftp://x" })?.success).toBe(false);
});

test("the scheduled-run payload is what the schedule claim writes: a retry, and a manual run with no instant", () => {
  expect(parseAgentRunPayload("scheduled-run", { scheduledFor: "2026-12-13T09:00:00.000Z", trigger: "retry", attempt: 2 })?.success).toBe(true);
  expect(parseAgentRunPayload("scheduled-run", { scheduledFor: null, trigger: "manual", attempt: 1 })?.success).toBe(true);
});
