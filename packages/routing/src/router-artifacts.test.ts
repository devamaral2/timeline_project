import { describe, expect, it } from "vitest";
import { routerArtifacts } from "./router-artifacts";

describe("routerArtifacts", () => {
  it("escreve o artefato unico com os parametros e as tres perguntas", () => {
    const specs = routerArtifacts();
    expect(specs.map((spec) => [spec.name, spec.tags])).toEqual([["JEV · Despacho", ["jev", "despacho"]]]);
    const body = specs[0]?.body ?? "";
    expect(body).toContain("Certeza mínima: 0.7");
    for (const question of ["query", "write", "config"]) expect(body).toContain(`### \`${question}\``);
    expect(body).toContain("- **yes**:");
    expect(body).toContain("agente geral");
    expect(body).not.toMatch(/Hermes|schedule|conversation_/);
  });
});
