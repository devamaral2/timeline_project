import { expect, test } from "vitest";
import { agentRunUpdateSchema } from "../schemas";
import {
  AGENT_RUN_UPDATE_TYPES,
  agentRunUpdateDataSchemas,
  parseAgentRunUpdateData,
  typedAgentRunUpdateSchema,
  type AgentRunUpdateData,
  type AgentRunUpdateType,
} from "./updates";

/** Cada exemplo e o dado como o runtime o grava (ou o cliente o recebe): copiado de onde a atualizacao nasce. */
const examples: { [T in AgentRunUpdateType]: AgentRunUpdateData<T> } = {
  // agents-store.ts `enqueueRun`
  "run.queued": { kind: "chat-turn" },
  // run-agent.ts `replayUnanswered`
  "run.resumed": { unansweredToolCalls: ["call-1", "call-2"] },
  // jobs-repository.ts `settleRun`
  "run.retry": { attempt: 1, error: "model overloaded" },
  "run.finished": { status: "failed", error: "The run reached the limit of 25 turns" },
  // jobs-repository.ts `recover`
  "job.lease_expired": { attempt: 2 },
  // apps/worker `general-agent/mcp/capability.ts`: uma capability que o papel pediu e o worker nao montou (servidor MCP sem a chave da pessoa ou fora do ar)
  "capability.unavailable": { name: "mcp:exa", reason: "not_connected" },
  // apps/worker `general-agent/mcp/capability.ts`: um servidor MCP conectou, com quantas tools
  "mcp.connected": { server: "exa", tools: 2 },
  // apps/worker `general-agent/roles/catalog.ts`: o papel pedido nao pode rodar aqui, e a execucao segue com outro
  "role.applied": { requested: "coder", applied: "researcher", reason: "no_workspace" },
  "computer.state": { state: "waiting", awake: 3, max: 3 },
  // agents-store.runtime-client.ts `toUpdate`
  message: {
    role: "assistant",
    text: "Criei a tarefa.",
    thinking: "Respondo em portugues e crio a tarefa sem data.",
    toolCalls: [{ id: "call-1", name: "create_task" }],
  },
  // apps/worker `injection-guard/guard.ts`: o que a conferencia de conteudo barrou ou reteve, sem o conteudo
  "content.blocked": { source: "web", tool: "web_read", address: "http://exemplo.com/a" },
  "content.withheld": { source: "terminal", tool: "bash", reason: "no_key" },
  // run-agent.ts `sync`
  "screen.wait": { state: "waiting" },
  // apps/worker `external-writes/gate.ts`: uma escrita num servico externo, liberada ou retida pela regra
  "external.write": {
    toolCallId: "call-1",
    service: "github",
    tool: "create_or_update_file",
    operation: "commit.agent_branch",
    destination: { target: "ana/app", branch: "agente/x" },
    outcome: "done",
    authorizedBy: "rule",
  },
  "message.discarded": { stopReason: "error", error: "rate limited" },
  // run-agent.ts `emit`
  text: { delta: "Cri" },
  "tool.started": { toolCallId: "call-1", name: "create_task", args: { name: "Pagar luz" } },
  "tool.finished": { toolCallId: "call-1", name: "create_task", isError: false, replayed: true },
  // D5: o que a roteadora, os passos, as entidades e o modelo registram
  "routing.decision": {
    destination: "write",
    confidence: 0.93,
    answers: { query: { choice: "no", confidence: 0.9, probability: 0.04 }, write: { choice: "yes", confidence: 0.93, probability: 0.97 } },
    latencyMs: 412,
    model: "jev-1",
    source: "jev",
  },
  "step.started": { id: "s1", agent: "query", label: "Consultando a agenda", status: "running" },
  "step.finished": {
    id: "s1",
    agent: "query",
    label: "Consultando a agenda",
    status: "completed",
    result: { columns: ["name"], rows: [["Pagar luz"]], truncated: false },
  },
  "entity.touched": {
    kind: "artifact",
    id: "a1",
    artifactType: "food",
    operation: "create",
    linkedTo: [{ kind: "task", id: "t1" }],
  },
  usage: { provider: "openrouter", model: "google/gemini-4-neon", inputTokens: 1200, outputTokens: 80, costUsd: 0.0021 },
  // context-compactor.ts, gravado por run-log-writer.ts `compaction` e reduzido por `toUpdate` da API
  compaction: { tokensBefore: 120_000, tokensAfter: 24_000, trigger: "auto" },
  progress: { text: "Lendo as notas" },
  title: { text: "Plano da semana" },
  "answered.by": { provider: "anthropic", model: "claude-opus-5-5", effort: "high" },
  "voice.parsed": { command: { action: "create_task", name: "Pagar luz" }, latencyMs: 380, model: "voice-1" },
};

test("every update of the vocabulary round-trips through its schema, and the list covers them all", () => {
  expect(Object.keys(examples).sort()).toEqual([...AGENT_RUN_UPDATE_TYPES].sort());
  for (const type of AGENT_RUN_UPDATE_TYPES) {
    const data = examples[type];
    expect(parseAgentRunUpdateData(type, data), type).toEqual({ success: true, data });
    // O mesmo caminho do fio: o JSON que o cliente recebe.
    const wire = JSON.parse(JSON.stringify({ seq: 7, type, at: "2026-12-12T12:00:00.000Z", data }));
    expect(agentRunUpdateSchema.parse(wire)).toEqual(wire);
    expect(typedAgentRunUpdateSchema.parse(wire)).toEqual(wire);
  }
});

test("a known type with a wrong shape is refused, and an unknown type is not this vocabulary's business", () => {
  expect(parseAgentRunUpdateData("routing.decision", { destination: "hermes", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "jev" })?.success).toBe(false);
  expect(parseAgentRunUpdateData("usage", { provider: "openrouter", model: "m", inputTokens: -1, outputTokens: 0, costUsd: 0 })?.success).toBe(false);
  expect(parseAgentRunUpdateData("title", { text: "" })?.success).toBe(false);
  expect(parseAgentRunUpdateData("text", { delta: "x", extra: 1 })?.success).toBe(false);
  expect(parseAgentRunUpdateData("run.finished", { status: "queued" })?.success).toBe(false);
  expect(parseAgentRunUpdateData("not.a.type", {})).toBeUndefined();
  expect(typedAgentRunUpdateSchema.safeParse({ seq: 1, type: "not.a.type", at: "x", data: {} }).success).toBe(false);
});

test("the routing decision keeps the answers of the three destinations and the forced path has no model", () => {
  const forced = { destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" };
  expect(parseAgentRunUpdateData("routing.decision", forced)).toEqual({ success: true, data: forced });
  const down = { destination: "agent", confidence: 0, answers: {}, latencyMs: 30000, model: null, source: "fallback", reason: "jev unavailable" };
  expect(parseAgentRunUpdateData("routing.decision", down)).toEqual({ success: true, data: down });
});

test("the routing decision names the role only for the agent destination, and says who chose it", () => {
  const base = { destination: "agent", confidence: 0.9, answers: { web: { choice: "yes", confidence: 0.95, probability: 0.97 }, code: { choice: "no", confidence: 0.9, probability: 0.95 } }, latencyMs: 400, model: "jev-1", source: "jev" };
  const withRole = { ...base, role: "researcher", roleSource: "jev" };
  expect(parseAgentRunUpdateData("routing.decision", withRole)).toEqual({ success: true, data: withRole });
  // O log gravado antes dos papeis nao tem os dois campos e continua valendo.
  expect(parseAgentRunUpdateData("routing.decision", base)).toEqual({ success: true, data: base });
  expect(parseAgentRunUpdateData("routing.decision", { ...base, role: "assistente" })?.success).toBe(false);
  expect(parseAgentRunUpdateData("routing.decision", { ...base, role: "coder", roleSource: "sorteio" })?.success).toBe(false);
});

test("the routing decision takes the router of today and keeps opening the logs of the earlier ones", () => {
  const base = { destination: "agent", confidence: 1, answers: {}, latencyMs: 600, model: "modelo", role: "organizador" };
  for (const source of ["router", "bonsai", "jev"]) {
    const data = { ...base, source, roleSource: source };
    expect(parseAgentRunUpdateData("routing.decision", data), source).toEqual({ success: true, data });
  }
});

test("the routing decision carries the portrait of the person's agent that answers, and nothing beyond it", () => {
  const agent = { id: "a1", name: "Nutrição", icon: "apple", role: "organizador", how: "Use o que já tenho em casa.", model: null };
  const data = { destination: "agent", confidence: 1, answers: {}, latencyMs: 600, model: "modelo", source: "router", role: "organizador", roleSource: "router", label: "agente_1", agent };
  expect(parseAgentRunUpdateData("routing.decision", data)).toEqual({ success: true, data });
  const withModel = { ...data, agent: { ...agent, model: { provider: "openrouter", model: "x/y", effort: "high" } } };
  expect(parseAgentRunUpdateData("routing.decision", withModel)).toEqual({ success: true, data: withModel });
  expect(parseAgentRunUpdateData("routing.decision", { ...data, agent: { ...agent, icon: "foguete" } })?.success).toBe(false);
  expect(parseAgentRunUpdateData("routing.decision", { ...data, agent: { ...agent, role: "root" } })?.success).toBe(false);
  expect(parseAgentRunUpdateData("routing.decision", { ...data, agent: { ...agent, when: "x" } })?.success).toBe(false);
});

test("a step takes the request statuses only, and an entity may come without its name", () => {
  expect(parseAgentRunUpdateData("step.finished", { id: "s", agent: "entity", label: "x", status: "preparing" })?.success).toBe(false);
  expect(parseAgentRunUpdateData("step.finished", { id: "s", agent: "entity", label: "x", status: "failed", errorCode: "invalid_input" })?.success).toBe(true);
  expect(parseAgentRunUpdateData("entity.touched", { kind: "task", id: "t1", name: "Pagar luz", operation: "update", linkedTo: [] })?.success).toBe(true);
  expect(parseAgentRunUpdateData("entity.touched", { kind: "task", id: "t1", operation: "purge", linkedTo: [] })?.success).toBe(false);
});

test("the registry has one schema per type of the list", () => {
  expect(Object.keys(agentRunUpdateDataSchemas).sort()).toEqual([...AGENT_RUN_UPDATE_TYPES].sort());
});

test("usage accepts legacy payloads and per-round cache metrics including negative net warming savings", () => {
  const enriched = {
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    inputTokens: 15000,
    outputTokens: 250,
    costUsd: 0.032,
    round: 1,
    cacheReadTokens: 10000,
    cacheWriteTokens: 4000,
    cacheWrite1hTokens: 4000,
    cacheSavingsUsd: -0.004,
    cacheReadSavingsUsd: 0.019,
    cacheWritePremiumUsd: 0.023,
    cacheTtlSeconds: 3600,
    cacheExpiresAt: "2026-12-16T15:00:00.000Z",
    cacheTtlKind: "guaranteed",
  };
  expect(parseAgentRunUpdateData("usage", enriched)).toEqual({ success: true, data: enriched });
  expect(parseAgentRunUpdateData("usage", { ...enriched, round: 0 })?.success).toBe(false);
  expect(parseAgentRunUpdateData("usage", { ...enriched, cacheReadSavingsUsd: -0.1 })?.success).toBe(false);
  expect(parseAgentRunUpdateData("usage", { ...enriched, cacheTtlKind: "unknown" })?.success).toBe(false);
});
