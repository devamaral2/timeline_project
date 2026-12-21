import { afterEach, expect, test, vi } from "vitest";
import { modelOwnerFor } from "./model-owner";

const CLAUDE = { provider: "claude_code", model: "default", effort: "medium" } as const;

afterEach(() => vi.unstubAllEnvs());

test("o Claude Code so atende o dono desta maquina, com ou sem as ferramentas da agenda", () => {
  for (const key of ["MCP_URL", "MCP_TOKEN"]) vi.stubEnv(key, "");
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  vi.stubEnv("MCP_OWNER_USER_ID", "dono");

  expect(modelOwnerFor(CLAUDE)).toBe("dono");
  expect(modelOwnerFor({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low" })).toBeUndefined();
});

test("nos provedores do catalogo cada pessoa fala com o proprio modelo, mesmo com o MCP ligado (spec #434)", () => {
  vi.stubEnv("MCP_URL", "http://127.0.0.1:3900/mcp");
  vi.stubEnv("MCP_TOKEN", "t".repeat(40));
  vi.stubEnv("MCP_OWNER_USER_ID", "dono");

  expect(modelOwnerFor({ provider: "openai", model: "gpt-6.2-sol", effort: "low" })).toBeUndefined();
});
