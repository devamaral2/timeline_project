import { describe, expect, it } from "vitest";
import { ROUTER_LABELS } from "./config";
import { routerArtifacts } from "./router-artifacts";

describe("routerArtifacts", () => {
  it("escreve o artefato unico com os rotulos, o que fazem e o texto de sistema", () => {
    const specs = routerArtifacts();
    expect(specs.map((spec) => [spec.name, spec.tags])).toEqual([["Roteador · Despacho", ["roteador", "despacho"]]]);
    const body = specs[0]?.body ?? "";
    for (const label of Object.keys(ROUTER_LABELS)) expect(body).toContain(`- **${label}**:`);
    expect(body).toContain("- **agente_1**, **agente_2**");
    expect(body).toContain("- **perguntar**:");
    expect(body).toContain("sensitive_data");
    expect(body).not.toMatch(/JEV|Hermes|Bonsai|DeepSeek|OpenRouter/i);
    expect(specs[0]?.previousNames).toEqual(["Bonsai · Despacho"]);
  });
});
