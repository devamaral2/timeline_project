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

  test("um texto pode ter parênteses no nome", () => {
    expect(customDefinitionErrors(definition("Consumo", "Maior"))).toEqual([]);
  });
});
