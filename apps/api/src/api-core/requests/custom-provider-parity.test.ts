import { CUSTOM_PROVIDER_PREFIX as AGENTS_PREFIX } from "@repo/agents/catalog";
import { CUSTOM_PROVIDER_PREFIX } from "@repo/contracts";
import { expect, test } from "vitest";

/** `@repo/agents` nao importa os contratos: o comeco do id existe nos dois lados, e e o mesmo. */
test("o id dos provedores que a pessoa acrescenta comeca igual nos agentes e nos contratos", () => {
  expect(AGENTS_PREFIX).toBe(CUSTOM_PROVIDER_PREFIX);
});
