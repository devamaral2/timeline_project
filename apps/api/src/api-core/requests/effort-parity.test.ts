import { effectiveEffort as agentsEffective, MODEL_EFFORTS as AGENTS_EFFORTS } from "@repo/agents/catalog";
import { effectiveEffort, MODEL_EFFORTS } from "@repo/contracts";
import { expect, test } from "vitest";

/** `@repo/agents` nao importa os contratos: os niveis e a regra do nivel efetivo existem nos dois lados, e sao os mesmos. */
test("os niveis e o nivel efetivo do worker sao os dos contratos, para todo pedido e todo conjunto aceito", () => {
  expect([...AGENTS_EFFORTS]).toEqual([...MODEL_EFFORTS]);
  for (let mask = 0; mask < 1 << MODEL_EFFORTS.length; mask += 1) {
    const accepted = MODEL_EFFORTS.filter((_, index) => mask & (1 << index));
    for (const requested of MODEL_EFFORTS) {
      expect(agentsEffective(requested, accepted), `${requested} em [${accepted.join(",")}]`).toBe(effectiveEffort(requested, accepted));
    }
  }
});
