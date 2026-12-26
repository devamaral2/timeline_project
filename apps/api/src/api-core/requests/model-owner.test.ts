import { afterEach, expect, test, vi } from "vitest";
import { REVOKED_OWNER_KEY, stubMachineOwner } from "../../testing/machine-owner";
import { modelOwnerFor, ownerOnly } from "./model-owner";

const CLAUDE = { provider: "claude_code", model: "default", effort: "medium" } as const;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("o Claude Code so atende o dono desta maquina: o usuario que o auth devolve para a chave guardada", async () => {
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  stubMachineOwner("dono");

  expect(ownerOnly(CLAUDE)).toBe(true);
  expect(await modelOwnerFor(CLAUDE)).toBe("dono");
  expect(ownerOnly({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low" })).toBe(false);
  expect(await modelOwnerFor({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low" })).toBeUndefined();
});

test("sem chave, com a chave revogada ou com o auth fora do ar nao ha dono (falha fechada)", async () => {
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  stubMachineOwner(undefined);
  expect(await modelOwnerFor(CLAUDE)).toBeUndefined();

  stubMachineOwner("dono", REVOKED_OWNER_KEY);
  expect(await modelOwnerFor(CLAUDE)).toBeUndefined();

  stubMachineOwner("dono", "bak_auth-fora-do-ar");
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  expect(await modelOwnerFor(CLAUDE)).toBeUndefined();
});

test("nos provedores do catalogo cada pessoa fala com o proprio modelo, mesmo com a chave do dono guardada (spec #434)", async () => {
  stubMachineOwner("dono");

  expect(ownerOnly({ provider: "openai", model: "gpt-6.2-sol", effort: "low" })).toBe(false);
  expect(await modelOwnerFor({ provider: "openai", model: "gpt-6.2-sol", effort: "low" })).toBeUndefined();
});
