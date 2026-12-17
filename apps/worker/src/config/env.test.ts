import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { getWorkerEnv } from "./env";

const root = resolve(__dirname, "../../../..");

describe("o ambiente do worker", () => {
  test("sem nada, usa os bancos da worktree e os intervalos de sempre", () => {
    expect(getWorkerEnv({})).toEqual({
      appDatabasePath: resolve(root, ".data/api.sqlite"),
      agentsDatabasePath: resolve(root, ".data/agents.sqlite"),
      agentsPollMs: 500,
      agentsConcurrency: 4,
      agentsLeaseMs: 60_000,
      agentsCancelPollMs: 2000,
      deploySweepMs: 60_000,
      scheduledSweepMs: 30_000,
      agentRun: {},
    });
  });

  test("le os caminhos dos dois bancos e os numeros do ambiente", () => {
    expect(
      getWorkerEnv({
        API_DATABASE_PATH: "/data/api.sqlite",
        AGENTS_DATABASE_PATH: "/data/agents.sqlite",
        WORKER_AGENTS_POLL_MS: "50",
        WORKER_AGENTS_CONCURRENCY: "2",
        WORKER_AGENTS_LEASE_MS: "9000",
        WORKER_AGENTS_CANCEL_POLL_MS: "300",
        WORKER_DEPLOY_SWEEP_MS: "250",
        WORKER_SCHEDULED_SWEEP_MS: "5000",
      }),
    ).toEqual({
      appDatabasePath: "/data/api.sqlite",
      agentsDatabasePath: "/data/agents.sqlite",
      agentsPollMs: 50,
      agentsConcurrency: 2,
      agentsLeaseMs: 9000,
      agentsCancelPollMs: 300,
      deploySweepMs: 250,
      scheduledSweepMs: 5000,
      agentRun: {},
    });
  });

  test("o agente geral no worker le o MCP do app e o segredo dos tokens por execucao, com ou sem o servico do agente (ADR 0050)", () => {
    expect(getWorkerEnv({}).agentRun).toEqual({});
    expect(
      getWorkerEnv({ BRAID_MCP_URL: "http://127.0.0.1:3003/mcp", AGENT_RUN_TOKEN_SECRET: "r".repeat(32), AGENT_RUN_TOKEN_TTL_MS: "7200000" }).agentRun,
    ).toEqual({ appMcpUrl: "http://127.0.0.1:3003/mcp", runTokenSecret: "r".repeat(32), runTokenTtlMs: 7_200_000 });
    expect(getWorkerEnv({ BRAID_MCP_URL: " " }).agentRun).toEqual({});
  });

  test("AGENT_BOX_URL e o box do coder: lido como esta, recusado se nao for http(s)", () => {
    expect(getWorkerEnv({ AGENT_BOX_URL: "http://127.0.0.1:3800" }).agentRun).toEqual({ boxUrl: "http://127.0.0.1:3800" });
    expect(getWorkerEnv({ AGENT_BOX_URL: " " }).agentRun).toEqual({});
    expect(() => getWorkerEnv({ AGENT_BOX_URL: "ws://box" })).toThrow("AGENT_BOX_URL");
    expect(() => getWorkerEnv({ AGENT_BOX_URL: "nao-e-url" })).toThrow("AGENT_BOX_URL");
  });

  test("recusa o segredo curto, a validade que nao e inteiro positivo e o BRAID_MCP_URL que nao e http(s), mesmo sem o servico do agente", () => {
    expect(() => getWorkerEnv({ AGENT_RUN_TOKEN_SECRET: "curto" })).toThrow("AGENT_RUN_TOKEN_SECRET");
    expect(() => getWorkerEnv({ AGENT_RUN_TOKEN_TTL_MS: "6h" })).toThrow("AGENT_RUN_TOKEN_TTL_MS");
    expect(() => getWorkerEnv({ BRAID_MCP_URL: "ftp://x" })).toThrow("BRAID_MCP_URL");
    expect(() => getWorkerEnv({ BRAID_MCP_URL: "nao-e-url" })).toThrow("BRAID_MCP_URL");
  });

  test("valor vazio vale como ausente", () => {
    expect(getWorkerEnv({ WORKER_AGENTS_POLL_MS: "" }).agentsPollMs).toBe(500);
  });

  test.each([["WORKER_AGENTS_POLL_MS", "0"], ["WORKER_AGENTS_CONCURRENCY", "abc"], ["WORKER_AGENTS_LEASE_MS", "-5"], ["WORKER_AGENTS_CANCEL_POLL_MS", "0"], ["WORKER_DEPLOY_SWEEP_MS", "1.5"], ["WORKER_SCHEDULED_SWEEP_MS", "0"]])(
    "recusa %s=%s em vez de seguir com um intervalo que nao vale",
    (key, value) => {
      expect(() => getWorkerEnv({ [key]: value })).toThrow(key);
    },
  );

  test("o provedor e o modelo do agente vem do ambiente, e sem eles ficam ausentes", () => {
    expect(getWorkerEnv({}).agentLlmProvider).toBeUndefined();
    expect(getWorkerEnv({ AGENT_LLM_PROVIDER: " ", AGENT_LLM_MODEL: "" }).agentLlmModel).toBeUndefined();
    expect(getWorkerEnv({ AGENT_LLM_PROVIDER: "openrouter", AGENT_LLM_MODEL: "anthropic/claude" })).toMatchObject({
      agentLlmProvider: "openrouter",
      agentLlmModel: "anthropic/claude",
    });
  });
  test("sem AGENT_SERVICE_URL o servico do agente fica ausente", () => {
    expect(getWorkerEnv({}).agentService).toBeUndefined();
    expect(getWorkerEnv({ AGENT_SERVICE_URL: " ", AGENT_SERVICE_TOKEN: "x" }).agentService).toBeUndefined();
  });

  test("com AGENT_SERVICE_URL e o token, le o servico do agente", () => {
    expect(getWorkerEnv({ AGENT_SERVICE_URL: "http://127.0.0.1:3800", AGENT_SERVICE_TOKEN: "t".repeat(32) }).agentService).toEqual({
      url: "http://127.0.0.1:3800",
      token: "t".repeat(32),
    });
    expect(getWorkerEnv({ AGENT_SERVICE_URL: "wss://agente.exemplo", AGENT_SERVICE_TOKEN: "t".repeat(32) }).agentService?.url).toBe("wss://agente.exemplo");
  });

  test("o segredo dos tokens das execucoes (AGENT_RUN_TOKEN_SECRET) e opcional e, quando vem, precisa ter 32 caracteres", () => {
    const base = { AGENT_SERVICE_URL: "http://127.0.0.1:3800", AGENT_SERVICE_TOKEN: "t".repeat(32) };
    expect(getWorkerEnv(base).agentService?.runTokenSecret).toBeUndefined();
    expect(getWorkerEnv({ ...base, AGENT_RUN_TOKEN_SECRET: "r".repeat(32) }).agentService?.runTokenSecret).toBe("r".repeat(32));
    expect(() => getWorkerEnv({ ...base, AGENT_RUN_TOKEN_SECRET: "curto" })).toThrow("AGENT_RUN_TOKEN_SECRET");
  });

  test("a validade dos tokens das execucoes (AGENT_RUN_TOKEN_TTL_MS) e opcional e precisa ser um inteiro positivo (P5)", () => {
    const base = { AGENT_SERVICE_URL: "http://127.0.0.1:3800", AGENT_SERVICE_TOKEN: "t".repeat(32), AGENT_RUN_TOKEN_SECRET: "r".repeat(32) };
    expect(getWorkerEnv(base).agentService?.runTokenTtlMs).toBeUndefined();
    expect(getWorkerEnv({ ...base, AGENT_RUN_TOKEN_TTL_MS: "7200000" }).agentService?.runTokenTtlMs).toBe(7_200_000);
    expect(() => getWorkerEnv({ ...base, AGENT_RUN_TOKEN_TTL_MS: "0" })).toThrow("AGENT_RUN_TOKEN_TTL_MS");
    expect(() => getWorkerEnv({ ...base, AGENT_RUN_TOKEN_TTL_MS: "6h" })).toThrow("AGENT_RUN_TOKEN_TTL_MS");
  });

  test("recusa AGENT_SERVICE_URL com protocolo estranho ou sem o token", () => {
    expect(() => getWorkerEnv({ AGENT_SERVICE_URL: "ftp://x", AGENT_SERVICE_TOKEN: "t".repeat(32) })).toThrow("AGENT_SERVICE_URL");
    expect(() => getWorkerEnv({ AGENT_SERVICE_URL: "http://127.0.0.1:3800" })).toThrow("AGENT_SERVICE_TOKEN");
  });
});
