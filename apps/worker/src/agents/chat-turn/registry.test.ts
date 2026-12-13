import { RunFailedError } from "@repo/agents";
import { expect, test } from "vitest";
import type { Destination, ProviderTurn } from "./destination";
import { createDestinationRegistry, createProviderRegistry } from "./registry";

const destination = (name: string): Destination => ({ name, run: async () => ({ text: name }) });
const provider = (...providers: ProviderTurn["providers"][number][]): ProviderTurn => ({
  providers,
  run: async () => ({ text: providers.join("+") }),
});

test("o registro devolve o destino pelo nome e lista os nomes na ordem em que entraram", () => {
  const registry = createDestinationRegistry([destination("query"), destination("agent")]);
  expect(registry.names()).toEqual(["query", "agent"]);
  expect(registry.get("agent")?.name).toBe("agent");
  expect(registry.get("write")).toBeUndefined();
});

test("um nome de destino repetido e erro de montagem, nao uma escolha silenciosa", () => {
  expect(() => createDestinationRegistry([destination("query"), destination("query")])).toThrow(/query/);
});

test("pedir um destino que nao existe falha sem nova tentativa e diz quais existem", () => {
  const registry = createDestinationRegistry([destination("query")]);
  const failure = (() => {
    try {
      registry.require("write");
    } catch (error) {
      return error;
    }
  })();
  expect(failure).toBeInstanceOf(RunFailedError);
  expect((failure as RunFailedError).retryable).toBe(false);
  expect((failure as RunFailedError).message).toMatch(/"write".*query/);
});

test("o registro de provedores acha o turno pelo provedor, e um turno pode servir varios", () => {
  const registry = createProviderRegistry([provider("anthropic", "openai", "openrouter"), provider("claude_code")]);
  expect(registry.get("openai")?.providers).toContain("anthropic");
  expect(registry.get("claude_code")?.providers).toEqual(["claude_code"]);
  expect(registry.providers()).toEqual(["anthropic", "openai", "openrouter", "claude_code"]);
});

test("dois turnos para o mesmo provedor sao erro de montagem", () => {
  expect(() => createProviderRegistry([provider("anthropic"), provider("anthropic", "openai")])).toThrow(/anthropic/);
});

test("pedir um provedor sem turno falha sem nova tentativa", () => {
  const registry = createProviderRegistry([provider("anthropic")]);
  expect(() => registry.require("claude_code")).toThrow(RunFailedError);
  try {
    registry.require("claude_code");
  } catch (error) {
    expect((error as RunFailedError).retryable).toBe(false);
    expect((error as RunFailedError).message).toMatch(/claude_code/);
  }
});
