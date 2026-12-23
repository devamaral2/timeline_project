import type { CustomArtifactDefinition } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { customDefinitionErrors } from "./custom-rules";

const definition = (label: string, account: string): CustomArtifactDefinition => ({
  name: "Conta de luz",
  icon: "home",
  hue: 55,
  fields: [
    { key: "consumo", label, type: "number", unit: "kWh" },
    { key: "aparelhos", label: "Aparelhos", type: "list", fields: [{ key: "nome", label: "Aparelho (sala)", type: "text" }, { key: "kwh", label: "Gasto", type: "number", unit: "kWh" }] },
  ],
  layout: [{ type: "figures", main: "consumo", side: { list: "aparelhos", op: "max", of: "kwh", label: account } }],
});

describe("o nome de um número num tipo da pessoa", () => {
  test("não leva a unidade nem a escala entre parênteses, e o erro diz o que tirar", () => {
    expect(customDefinitionErrors(definition("Consumo (kWh)", "Maior"))).toEqual(['fields.consumo: tire "(kWh)" do nome: a unidade vai em unit e a escala em max']);
    expect(customDefinitionErrors(definition("Consumo", "Maior (kWh)"))).toEqual([expect.stringContaining('tire "(kWh)" do nome')]);
  });

  test("não é só uma unidade, e o erro diz para dar um nome e pôr a unidade em unit", () => {
    for (const unit of ["kWh", "kg", "R$", "KG", " % ", "°C", "km/h", "R$/kWh"]) {
      expect(customDefinitionErrors(definition(unit, "Maior"))).toEqual([`fields.consumo: "${unit.trim()}" é só uma unidade: dê um nome ao número, como "Consumo" ou "Peso", e ponha a unidade em unit`]);
    }
    expect(customDefinitionErrors(definition("Consumo", "kWh"))).toEqual([expect.stringContaining('a conta sobre "aparelhos": "kWh" é só uma unidade')]);
  });

  test("numa duração a recusa não fala em unit, que ela não tem", () => {
    const sleep: CustomArtifactDefinition = { ...definition("Consumo", "Maior"), fields: [{ key: "tempo", label: "min", type: "duration" }], layout: [{ type: "figures", main: "tempo" }] };
    expect(customDefinitionErrors(sleep)).toEqual(['fields.tempo: "min" é só uma unidade: dê um nome ao número, como "Duração"; a duração já sai em horas e minutos']);
  });

  test("um nome curto que diz o que se mede passa", () => {
    for (const label of ["Peso", "Série A", "Bar", "PA", "Dias", "Horas por dia", "Preço/kg"]) expect(customDefinitionErrors(definition(label, "Maior"))).toEqual([]);
  });

  test("um texto pode ter parênteses no nome", () => {
    expect(customDefinitionErrors(definition("Consumo", "Maior"))).toEqual([]);
  });
});
