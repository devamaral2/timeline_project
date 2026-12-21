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
      freeModel: {},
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
      freeModel: {},
      agentRun: {},
    });
  });

  test("o agente geral no worker le o MCP do app e o segredo dos tokens por execucao (ADR 0050)", () => {
    expect(getWorkerEnv({}).agentRun).toEqual({});
    expect(
      getWorkerEnv({ BRAID_MCP_URL: "http://127.0.0.1:3003/mcp", AGENT_RUN_TOKEN_SECRET: "r".repeat(32), AGENT_RUN_TOKEN_TTL_MS: "7200000" }).agentRun,
    ).toEqual({ appMcpUrl: "http://127.0.0.1:3003/mcp", runTokenSecret: "r".repeat(32), runTokenTtlMs: 7_200_000 });
    expect(getWorkerEnv({ BRAID_MCP_URL: " " }).agentRun).toEqual({});
  });

  test("FREE_MODEL_API_KEY e FREE_MODEL sao opcionais e chegam como estao a porta do modelo barato", () => {
    expect(getWorkerEnv({}).freeModel).toEqual({});
    expect(getWorkerEnv({ FREE_MODEL_API_KEY: " ", FREE_MODEL: "" }).freeModel).toEqual({});
    expect(getWorkerEnv({ FREE_MODEL_API_KEY: "chave", FREE_MODEL: "um/modelo" }).freeModel).toEqual({ apiKey: "chave", model: "um/modelo" });
  });

  test("nada desliga a conferencia de conteudo: AGENT_INJECTION_GUARD nao e mais lida", () => {
    expect(getWorkerEnv({ AGENT_INJECTION_GUARD: "off" })).toEqual(getWorkerEnv({}));
  });

  test("AGENT_LOCAL_BOX_URL e o box local do coder: lido como esta, recusado se nao for http(s)", () => {
    expect(getWorkerEnv({ AGENT_LOCAL_BOX_URL: "http://127.0.0.1:3800" }).agentRun).toEqual({ localBoxUrl: "http://127.0.0.1:3800" });
    expect(getWorkerEnv({ AGENT_LOCAL_BOX_URL: " " }).agentRun).toEqual({});
    expect(() => getWorkerEnv({ AGENT_LOCAL_BOX_URL: "ws://box" })).toThrow("AGENT_LOCAL_BOX_URL");
    expect(() => getWorkerEnv({ AGENT_LOCAL_BOX_URL: "nao-e-url" })).toThrow("AGENT_LOCAL_BOX_URL");
  });

  test("os boxes por usuario: segredo mestre de 32+ caracteres, diferente do segredo do MCP, e namespace que e rotulo DNS", () => {
    const master = "m".repeat(40);
    expect(getWorkerEnv({ AGENT_BOX_MASTER_SECRET: master, AGENT_BOX_NAMESPACE: "braid-boxes" }).agentRun).toEqual({ boxMasterSecret: master, boxNamespace: "braid-boxes" });
    expect(() => getWorkerEnv({ AGENT_BOX_MASTER_SECRET: "curto" })).toThrow("AGENT_BOX_MASTER_SECRET");
    expect(() => getWorkerEnv({ AGENT_BOX_MASTER_SECRET: master, AGENT_RUN_TOKEN_SECRET: master })).toThrow("diferente");
    expect(() => getWorkerEnv({ AGENT_BOX_NAMESPACE: "Braid_Boxes" })).toThrow("AGENT_BOX_NAMESPACE");
  });

  test("recusa o segredo curto, a validade que nao e inteiro positivo e o BRAID_MCP_URL que nao e http(s)", () => {
    expect(() => getWorkerEnv({ AGENT_RUN_TOKEN_SECRET: "curto" })).toThrow("AGENT_RUN_TOKEN_SECRET");
    expect(() => getWorkerEnv({ AGENT_RUN_TOKEN_TTL_MS: "6h" })).toThrow("AGENT_RUN_TOKEN_TTL_MS");
    expect(() => getWorkerEnv({ BRAID_MCP_URL: "ftp://x" })).toThrow("BRAID_MCP_URL");
    expect(() => getWorkerEnv({ BRAID_MCP_URL: "nao-e-url" })).toThrow("BRAID_MCP_URL");
  });

  test("o sinal de vida do laco (WORKER_ALIVE_FILE) so existe quando o ambiente o diz (#453)", () => {
    expect(getWorkerEnv({}).aliveFile).toBeUndefined();
    expect(getWorkerEnv({ WORKER_ALIVE_FILE: "/tmp/worker-alive" }).aliveFile).toBe("/tmp/worker-alive");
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
  test("a validade dos tokens das execucoes (AGENT_RUN_TOKEN_TTL_MS) precisa ser um inteiro positivo (P5)", () => {
    const base = { AGENT_RUN_TOKEN_SECRET: "r".repeat(32) };
    expect(getWorkerEnv(base).agentRun.runTokenTtlMs).toBeUndefined();
    expect(getWorkerEnv({ ...base, AGENT_RUN_TOKEN_TTL_MS: "7200000" }).agentRun.runTokenTtlMs).toBe(7_200_000);
    expect(() => getWorkerEnv({ ...base, AGENT_RUN_TOKEN_TTL_MS: "0" })).toThrow("AGENT_RUN_TOKEN_TTL_MS");
    expect(() => getWorkerEnv({ ...base, AGENT_RUN_TOKEN_TTL_MS: "6h" })).toThrow("AGENT_RUN_TOKEN_TTL_MS");
  });

  test("a porta interna do auth (AUTH_INTERNAL_URL, ADR 0061) e opcional e precisa ser http", () => {
    expect(getWorkerEnv({}).authInternalUrl).toBeUndefined();
    expect(getWorkerEnv({ AUTH_INTERNAL_URL: " " }).authInternalUrl).toBeUndefined();
    expect(getWorkerEnv({ AUTH_INTERNAL_URL: "http://127.0.0.1:3700" }).authInternalUrl).toBe("http://127.0.0.1:3700");
    expect(() => getWorkerEnv({ AUTH_INTERNAL_URL: "auth:3700" })).toThrow("AUTH_INTERNAL_URL");
  });

  test("com o emissor, o worker fala com o MCP pelo auth: AUTH_SERVICE_URL, por padrao o auth local", () => {
    expect(getWorkerEnv({ AUTH_SERVICE_URL: "http://auth:3002" }).authServiceUrl).toBeUndefined();
    expect(getWorkerEnv({ AUTH_INTERNAL_URL: "http://127.0.0.1:3700" }).authServiceUrl).toBe("http://127.0.0.1:3002");
    expect(getWorkerEnv({ AUTH_INTERNAL_URL: "http://127.0.0.1:3700", AUTH_SERVICE_URL: "http://127.0.0.1:3029" }).authServiceUrl).toBe("http://127.0.0.1:3029");
    expect(() => getWorkerEnv({ AUTH_INTERNAL_URL: "http://127.0.0.1:3700", AUTH_SERVICE_URL: "auth:3002" })).toThrow("AUTH_SERVICE_URL");
  });

  test("a credencial de conta de servico do worker (AUTH_CREDENTIAL_FILE, ADR 0069) e opcional e so anda com a porta interna", () => {
    expect(getWorkerEnv({}).authCredentialFile).toBeUndefined();
    expect(getWorkerEnv({ AUTH_CREDENTIAL_FILE: "/var/run/braid/auth/token" }).authCredentialFile).toBeUndefined();
    expect(
      getWorkerEnv({ AUTH_INTERNAL_URL: "http://auth-internal:3700", AUTH_CREDENTIAL_FILE: "/var/run/braid/auth/token" }).authCredentialFile,
    ).toBe("/var/run/braid/auth/token");
  });
});
