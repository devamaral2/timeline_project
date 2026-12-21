import { describe, expect, it } from "vitest";
import { ROUTER_LABEL_NAMES } from "./config";
import { routerArtifacts } from "./router-artifacts";

describe("routerArtifacts", () => {
  it("escreve o artefato unico com os rotulos, o que fazem e o texto de sistema", () => {
    const specs = routerArtifacts();
    expect(specs.map((spec) => [spec.name, spec.tags])).toEqual([["Roteador · Despacho", ["roteador", "despacho"]]]);
    const body = specs[0]?.body ?? "";
    for (const label of ROUTER_LABEL_NAMES) expect(body).toContain(`- **${label}**:`);
    expect(body).toContain("sensitive_data");
    expect(body).toContain("papel `coder`");
    expect(body).not.toMatch(/JEV|Hermes|Bonsai|DeepSeek|OpenRouter/i);
    expect(specs[0]?.previousNames).toEqual(["Bonsai · Despacho"]);
  });
});
