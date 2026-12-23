import { SCHEDULE_ORIGINS, agentOrigin } from "@repo/agents/store";
import { DATA_ORIGINS, leastTrustedOrigin } from "@repo/contracts/data-origin";
import { expect, it } from "vitest";

/** `packages/agents` nao importa `@repo/contracts` (ADR 0039), entao declara as classes de novo: aqui as duas ficam iguais. */
it("as classes de origem do agents.db sao as do contrato, na mesma ordem e com a mesma regra", () => {
  expect(SCHEDULE_ORIGINS).toEqual(DATA_ORIGINS);
  for (const stored of DATA_ORIGINS) {
    for (const author of DATA_ORIGINS) expect(agentOrigin(stored, author), `${stored} + ${author}`).toBe(leastTrustedOrigin("model", stored, author));
  }
});

it("a execucao que ninguem conhece e da classe menos confiavel", () => {
  expect(agentOrigin(undefined)).toBe("tool");
});
