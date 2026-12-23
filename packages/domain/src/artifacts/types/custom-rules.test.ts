import type { CustomArtifactDefinition } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { customDefinitionErrors, customValuesErrors } from "./custom-rules";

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

  test("os espaços em volta não escondem a unidade, e um nome cheio deles não trava a conferência", () => {
    expect(customDefinitionErrors(definition("Consumo  (kWh)  ", "Maior"))).toEqual([expect.stringContaining('tire "(kWh)" do nome')]);
    const startedAt = performance.now();
    expect(customDefinitionErrors(definition(`a${" ".repeat(60_000)}b`, "Maior"))).not.toEqual([]);
    // Com a busca que recomeçava em cada espaço eram uns 6 s; agora é menos de 1 ms.
    expect(performance.now() - startedAt).toBeLessThan(2_000);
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

describe("os valores de uma tabela colada", () => {
  const { fields } = definition("Consumo", "Maior");
  const rows = (count: number, kwh: unknown = 1.5) => Array.from({ length: count }, (_, index) => ({ nome: `linha ${index + 1}`, kwh: kwh as number }));

  test("até 200 linhas cabem numa lista", () => {
    expect(customValuesErrors(fields, { aparelhos: rows(200) })).toEqual([]);
  });

  test("acima disso a recusa diz o limite, quantas vieram e o que fazer com o resto", () => {
    expect(customValuesErrors(fields, { aparelhos: rows(230) })).toEqual([
      "aparelhos: no máximo 200 linhas e vieram 230: grave as primeiras 200 e diga à pessoa quantas ficaram de fora (30)",
    ]);
  });

  test("um número escrito em texto, com vírgula, volta com o número a mandar", () => {
    for (const [written, number] of [["1.287,40", 1287.4], ["R$ 1.287,40", 1287.4], ["-92,10", -92.1], ["14,5", 14.5]] as const) {
      expect(customValuesErrors(fields, { consumo: written })).toEqual([`consumo: precisa ser um número, sem aspas: "${written}" vai como ${number}`]);
    }
    // Sem a virgula, o ponto pode ser milhar ou decimal: a frase nao adivinha.
    for (const written of ["1.287", "doze", "12 kWh"]) expect(customValuesErrors(fields, { consumo: written })).toEqual(["consumo: precisa ser um número"]);
  });

  test("uma tabela inteira errada volta numa recusa curta, que diz quantos erros ficaram de fora", () => {
    const errors = customValuesErrors(fields, { aparelhos: rows(200, "1,5") });
    expect(errors).toHaveLength(21);
    expect(errors[0]).toBe('aparelhos[0].kwh: precisa ser um número, sem aspas: "1,5" vai como 1.5');
    expect(errors.at(-1)).toBe("há mais erros como estes (180): corrija todos");
  });
});
