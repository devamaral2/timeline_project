import { describe, expect, it } from "vitest";
import { agentLabel, agentLabelsOf } from "./agent-label";

describe("agentLabel", () => {
  it("escreve o rotulo de cada perfil", () => {
    expect(agentLabel("entidades")).toBe("Entidades");
    expect(agentLabel("refeicoes")).toBe("Refeições");
    expect(agentLabel("email")).toBe("E-mail e treinos");
    expect(agentLabel("whatsapp")).toBe("WhatsApp");
    expect(agentLabel("geral")).toBe("Geral");
  });

  it("le o turno antigo da rota hermes, sem perfil, como Hermes", () => {
    expect(agentLabel(undefined, "hermes")).toBe("Hermes");
  });

  it("deixa o perfil mandar quando o turno da rota hermes ja o traz", () => {
    expect(agentLabel("geral", "hermes")).toBe("Geral");
  });

  it("nao inventa rotulo para o turno que nenhum perfil atendeu", () => {
    expect(agentLabel(undefined)).toBeUndefined();
    expect(agentLabel(undefined, "steps")).toBeUndefined();
    expect(agentLabel("")).toBeUndefined();
  });

  it("segue com o valor como veio quando o perfil e desconhecido, sem quebrar", () => {
    expect(agentLabel("agente-novo")).toBe("agente-novo");
  });
});

describe("agentLabelsOf", () => {
  it("lista cada rotulo uma vez, na ordem em que apareceu nos turnos", () => {
    expect(agentLabelsOf([
      { agent: "refeicoes", route: "steps" },
      { route: "hermes" },
      { agent: "refeicoes", route: "steps" },
      { route: "model" },
      { agent: "geral", route: "steps" },
    ])).toEqual(["Refeições", "Hermes", "Geral"]);
  });

  it("e vazia quando nenhum turno teve agente", () => {
    expect(agentLabelsOf([{ route: "steps" }, { route: "model" }])).toEqual([]);
  });
});
