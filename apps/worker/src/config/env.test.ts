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

  test("o agente geral no worker nao le endereco do MCP nem segredo de token: tudo vem do emissor do auth", () => {
    expect(getWorkerEnv({}).agentRun).toEqual({});
    expect(
      getWorkerEnv({ BRAID_MCP_URL: "http://127.0.0.1:3003/mcp", AGENT_RUN_TOKEN_SECRET: "r".repeat(32), AGENT_RUN_TOKEN_TTL_MS: "7200000" }).agentRun,
    ).toEqual({});
  });

  test("FREE_MODEL_API_KEY e FREE_MODEL sao opcionais e chegam como estao a porta do modelo barato", () => {
    expect(getWorkerEnv({}).freeModel).toEqual({});
    expect(getWorkerEnv({ FREE_MODEL_API_KEY: " ", FREE_MODEL: "" }).freeModel).toEqual({});
    expect(getWorkerEnv({ FREE_MODEL_API_KEY: "chave", FREE_MODEL: "um/modelo" }).freeModel).toEqual({ apiKey: "chave", model: "um/modelo" });
  });

  test("FREE_VISION_MODEL e opcional: e o modelo das imagens da conferencia, e vazio vale como ausente", () => {
    expect(getWorkerEnv({ FREE_VISION_MODEL: " " }).freeModel).toEqual({});
    expect(getWorkerEnv({ FREE_MODEL: "so/texto", FREE_VISION_MODEL: "com/visao" }).freeModel).toEqual({ model: "so/texto", visionModel: "com/visao" });
  });

  test("AGENT_LOCAL_BOX_URL e o box local do coder: lido como esta, recusado se nao for http(s)", () => {
    expect(getWorkerEnv({ AGENT_LOCAL_BOX_URL: "http://127.0.0.1:3800" }).agentRun).toEqual({ localBoxUrl: "http://127.0.0.1:3800" });
    expect(getWorkerEnv({ AGENT_LOCAL_BOX_URL: " " }).agentRun).toEqual({});
    expect(() => getWorkerEnv({ AGENT_LOCAL_BOX_URL: "ws://box" })).toThrow("AGENT_LOCAL_BOX_URL");
    expect(() => getWorkerEnv({ AGENT_LOCAL_BOX_URL: "nao-e-url" })).toThrow("AGENT_LOCAL_BOX_URL");
  });

  test("os boxes por usuario nao dependem de segredo mestre no worker: o namespace dos boxes nao e lido ali", () => {
    expect(getWorkerEnv({ AGENT_BOX_MASTER_SECRET: "m".repeat(40), AGENT_BOX_NAMESPACE: "braid-boxes" }).agentRun).toEqual({});
  });

  test("recusa o AGENT_LOCAL_BOX_URL que nao e http(s)", () => {
    expect(() => getWorkerEnv({ AGENT_LOCAL_BOX_URL: "ftp://x" })).toThrow("AGENT_LOCAL_BOX_URL");
    expect(() => getWorkerEnv({ AGENT_LOCAL_BOX_URL: "nao-e-url" })).toThrow("AGENT_LOCAL_BOX_URL");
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
