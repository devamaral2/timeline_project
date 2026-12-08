import { resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { agentRuntimeOf, getDatabaseEnv, getJobsEnv, getServerEnv, isLoopbackHost } from "./env";

test("reads server env from process env by key", () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
  vi.stubEnv("OPENROUTER_MODEL", "openai/gpt-4o-mini");

  expect(getServerEnv()).toMatchObject({
    OPENROUTER_API_KEY: "test-openrouter-key",
    OPENROUTER_MODEL: "openai/gpt-4o-mini",
  });
});

test("falls back to port 3001 when API_PORT is unset", () => {
  vi.stubEnv("API_PORT", "");

  expect(getServerEnv({ API_PORT: undefined }).API_PORT).toBe(3001);
});

test("binds to loopback unless API_HOST says otherwise", () => {
  vi.stubEnv("API_HOST", "");

  expect(getServerEnv({ API_HOST: undefined }).API_HOST).toBe("127.0.0.1");
  expect(getServerEnv({ API_HOST: "0.0.0.0" }).API_HOST).toBe("0.0.0.0");
});

test("recognizes the hosts that keep the API off the network", () => {
  expect(isLoopbackHost("127.0.0.1")).toBe(true);
  expect(isLoopbackHost("localhost")).toBe(true);
  expect(isLoopbackHost("::1")).toBe(true);
  expect(isLoopbackHost("0.0.0.0")).toBe(false);
  expect(isLoopbackHost("192.168.0.10")).toBe(false);
});

test("puts the SQLite file of the API under the monorepo root unless told otherwise", () => {
  const root = resolve(__dirname, "../../../..");
  expect(getDatabaseEnv({}).API_DATABASE_PATH).toBe(resolve(root, ".data/api.sqlite"));
  expect(getDatabaseEnv({ API_DATABASE_PATH: "" }).API_DATABASE_PATH).toBe(resolve(root, ".data/api.sqlite"));
  expect(getDatabaseEnv({ API_DATABASE_PATH: "/data/api.sqlite" }).API_DATABASE_PATH).toBe("/data/api.sqlite");
  expect(getDatabaseEnv({ API_DATABASE_PATH: "tmp/x.sqlite" }).API_DATABASE_PATH).toBe(resolve(root, "tmp/x.sqlite"));
});

test("queue config has defaults and bounds concurrency", () => {
  expect(getJobsEnv({}).AI_JOBS_CONCURRENCY).toBe(8);
  expect(getJobsEnv({}).AI_JOBS_POLL_MS).toBe(500);
  expect(() => getJobsEnv({ AI_JOBS_CONCURRENCY: "0" })).toThrow();
});

test("com o Hermes local, cada pedido leva o MCP da worktree, pelo nome que o container usa", () => {
  vi.stubEnv("HERMES_MCP_URL", "");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("MCP_URL", "");

  expect(getServerEnv({ MCP_PORT: "3912", HERMES_URL: "http://127.0.0.1:8642" })).toMatchObject({
    HERMES_MCP_URL: "http://host.docker.internal:3912/mcp",
    MCP_URL: "http://127.0.0.1:3912/mcp",
  });
  vi.stubEnv("MCP_PORT", "");
  vi.stubEnv("HERMES_URL", "");
  expect(getServerEnv({}).HERMES_MCP_URL).toBe("http://host.docker.internal:3900/mcp");
});

test("em produção, ou com um Hermes em outro endereço, o pedido não leva MCP", () => {
  vi.stubEnv("HERMES_MCP_URL", "");

  expect(getServerEnv({ NODE_ENV: "production", HERMES_URL: "http://127.0.0.1:8642" }).HERMES_MCP_URL).toBeUndefined();
  expect(getServerEnv({ NODE_ENV: "test", HERMES_URL: "http://hermes.braid.svc.cluster.local:8642" }).HERMES_MCP_URL).toBeUndefined();
});

test("AGENT_RUNTIME: o escolhido vale; sem ele, pi so no desenvolvimento e hermes no resto", () => {
  expect(agentRuntimeOf(getServerEnv({ AGENT_RUNTIME: "pi", NODE_ENV: "production" }))).toBe("pi");
  expect(agentRuntimeOf(getServerEnv({ AGENT_RUNTIME: "hermes", NODE_ENV: "development" }))).toBe("hermes");
  expect(agentRuntimeOf(getServerEnv({ NODE_ENV: "development" }))).toBe("pi");
  expect(agentRuntimeOf(getServerEnv({ NODE_ENV: "production" }))).toBe("hermes");
  expect(agentRuntimeOf(getServerEnv({ NODE_ENV: "test" }))).toBe("hermes");
  expect(() => getServerEnv({ AGENT_RUNTIME: "outro" })).toThrow();
});
