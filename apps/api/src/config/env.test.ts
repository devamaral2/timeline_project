import { resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { getDatabaseEnv, getServerEnv } from "./env";

test("reads server env from process env by key", () => {
  vi.stubEnv("API_PORT", "3456");

  expect(getServerEnv()).toMatchObject({ API_PORT: 3456 });
});

test("nenhuma chave de provedor do ambiente entra na configuracao da API (#487)", () => {
  const providerKeys = { OPENROUTER_API_KEY: "or-no-ambiente", ANTHROPIC_API_KEY: "an-no-ambiente", OPENAI_API_KEY: "oa-no-ambiente" };
  for (const [key, value] of Object.entries(providerKeys)) vi.stubEnv(key, value);

  const env = getServerEnv(providerKeys);

  expect(Object.keys(env).filter((key) => /API_KEY$/.test(key))).toEqual([]);
  expect(JSON.stringify(env)).not.toContain("no-ambiente");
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

test("puts the SQLite file of the API under the monorepo root unless told otherwise", () => {
  const root = resolve(__dirname, "../../../..");
  expect(getDatabaseEnv({}).API_DATABASE_PATH).toBe(resolve(root, ".data/api.sqlite"));
  expect(getDatabaseEnv({ API_DATABASE_PATH: "" }).API_DATABASE_PATH).toBe(resolve(root, ".data/api.sqlite"));
  expect(getDatabaseEnv({ API_DATABASE_PATH: "/data/api.sqlite" }).API_DATABASE_PATH).toBe("/data/api.sqlite");
  expect(getDatabaseEnv({ API_DATABASE_PATH: "tmp/x.sqlite" }).API_DATABASE_PATH).toBe(resolve(root, "tmp/x.sqlite"));
});

test("a API nao le mais endereco nem token do MCP: o MCP fica atras do auth", () => {
  expect(getServerEnv({ MCP_PORT: "3912", MCP_URL: "http://mcp", MCP_TOKEN: "t".repeat(40) })).not.toHaveProperty("MCP_URL");
  expect(getServerEnv({})).not.toHaveProperty("MCP_URL");
});
