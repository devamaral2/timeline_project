import { afterEach, expect, test, vi } from "vitest";
import { configModelFor, modelOwnerFor } from "./model-config";

// O `claude` desta maquina nunca roda no teste: o Claude Code da assinatura responde como se tivesse login.
vi.mock("../../infrastructure/claude-code/claude-code-probe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../infrastructure/claude-code/claude-code-probe")>()),
  claudeCodeProbe: {
    status: async () => ({ available: true, subscription: "max", models: [{ id: "default", name: "Padrão do Claude Code" }], commands: [] }),
  },
}));

const CLAUDE = { provider: "claude_code", model: "default", effort: "medium" } as const;

function only(keys: Record<string, string>) {
  for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "OPENCODE_GO_API_KEY", "MCP_URL", "MCP_TOKEN"]) vi.stubEnv(key, "");
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  vi.stubEnv("MCP_OWNER_USER_ID", "dono");
  for (const [key, value] of Object.entries(keys)) vi.stubEnv(key, value);
}

afterEach(() => vi.unstubAllEnvs());

test("o pedido de configuracao nunca vai ao Claude Code da assinatura, nem quando ele e o unico provedor", async () => {
  only({});
  expect(await configModelFor("dono")).toBeUndefined();
});

test("com outro provedor, o pedido de configuracao usa o padrao dele", async () => {
  only({ ANTHROPIC_API_KEY: "sk" });
  expect((await configModelFor("dono"))?.provider).toBe("anthropic");
});

test("o Claude Code so atende o dono desta maquina, com ou sem as ferramentas da agenda", () => {
  only({});
  expect(modelOwnerFor(CLAUDE)).toBe("dono");
  expect(modelOwnerFor({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low" })).toBeUndefined();
});
