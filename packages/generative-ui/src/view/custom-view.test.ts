import type { CustomArtifactDefinition, CustomValues, ViewBlock } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { BRAND_HUE, customArtifactView, partColorsOf } from "./custom-view";

const definition: CustomArtifactDefinition = {
  name: "Escalada",
  icon: "mountain",
  hue: 28,
  fields: [
    { key: "data", label: "Data", type: "date", required: true },
    { key: "duracao", label: "Duração", type: "duration" },
    { key: "local", label: "Local", type: "text" },
    { key: "esforco", label: "Esforço", type: "number" },
    {
      key: "vias", label: "Vias", type: "list",
      fields: [
        { key: "nome", label: "Via", type: "text", required: true },
        { key: "tentativas", label: "Tentativas", type: "number" },
        { key: "altura", label: "Altura", type: "number", unit: "m" },
      ],
    },
  ],
  layout: [
    { type: "figures", main: { list: "vias", op: "sum", of: "altura", label: "Altura escalada" }, side: "duracao" },
    { type: "stats", items: [{ list: "vias", op: "count", label: "Vias" }, { list: "vias", op: "avg", of: "altura", label: "Média" }] },
    { type: "scale", title: "Como foi", max: 10, items: ["esforco"] },
    { type: "rows", title: "Vias", list: "vias", name: "nome", notes: ["tentativas"], value: "altura" },
    { type: "table", title: "Tabela", list: "vias", columns: ["nome", "altura"], bar: "altura" },
    { type: "facts", items: ["local"] },
  ],
};
const values: CustomValues = {
  data: "2026-12-20", duracao: 150, esforco: 7, local: "Cipó",
  vias: [{ nome: "Heróis", tentativas: 3, altura: 25 }, { nome: "Sinos", altura: 20.5 }],
};
const all = (blocks: readonly ViewBlock[]): ViewBlock[] => blocks.flatMap((block) => ("children" in block ? [block, ...all(block.children)] : [block]));
const find = <T extends ViewBlock["type"]>(source: CustomValues, type: T, layout = definition.layout) =>
  all(customArtifactView({ ...definition, layout }, source).blocks).find((block): block is Extract<ViewBlock, { type: T }> => block.type === type);

describe("a tela de um tipo da pessoa", () => {
  test("abre com a data e o número principal, já formatados, no matiz do tipo", () => {
    const view = customArtifactView(definition, values);
    expect(view).toMatchObject({ version: 1, hue: 28, spacing: "loose" });
    expect(find(values, "title")?.text).toBe("Domingo, 20 de dezembro");
    expect(find(values, "figures")).toMatchObject({
      main: { label: "Altura escalada", amount: [{ value: "45,5", unit: "m" }] },
      side: { label: "Duração", amount: [{ value: "2", unit: "h" }, { value: "30", unit: "min" }] },
    });
    expect(find(values, "stats")?.items).toEqual([{ label: "Vias", value: "2" }, { label: "Média", value: "22,75 m" }]);
  });

  test("um número sem unidade leva o nome do campo na nota da linha, e o que falta fica de fora", () => {
    expect(find(values, "rows")?.items).toMatchObject([
      { title: "Heróis", note: "Tentativas: 3", amount: [{ value: "25", unit: "m" }] },
      { title: "Sinos", amount: [{ value: "20,5", unit: "m" }] },
    ]);
    expect(find(values, "rows")?.items[1]).not.toHaveProperty("note");
  });

  test("a tabela põe a unidade no cabeçalho e a barra na proporção da maior linha", () => {
    expect(find(values, "table")).toMatchObject({
      roomy: true,
      columns: [{ label: "Via" }, { label: "Altura (m)" }],
      rows: [{ cells: ["Heróis", "25"], bar: 100 }, { cells: ["Sinos", "20,5"], bar: 82 }],
    });
  });

  test("dinheiro sai como preço, com os centavos, e a data que não é a do registro diz o que é", () => {
    const bill = {
      hue: 55,
      fields: [
        { key: "vencimento", label: "Vencimento", type: "date" },
        { key: "valor", label: "Valor", type: "number", unit: "R$" },
        { key: "itens", label: "Itens", type: "list", fields: [{ key: "nome", label: "Item", type: "text" }, { key: "preco", label: "Preço", type: "number", unit: "R$" }] },
      ],
      layout: [
        { type: "figures", main: "valor" },
        { type: "bars", title: "Itens", list: "itens", label: "nome", value: "preco" },
        { type: "table", title: "Tabela", list: "itens", columns: ["nome", "preco"] },
      ],
    } satisfies Pick<CustomArtifactDefinition, "hue" | "fields" | "layout">;
    const blocks = all(customArtifactView(bill, { vencimento: "2026-12-10", valor: 1287.4, itens: [{ nome: "Energia", preco: 250 }, { nome: "Desconto", preco: -3.5 }] }).blocks);

    expect(blocks).toContainEqual({ type: "title", size: "md", text: "Vencimento: quinta, 10 de dezembro" });
    expect(blocks).toContainEqual({ type: "figures", size: "md", main: { label: "Valor", amount: [{ value: "R$ 1.287,40" }] } });
    expect(blocks.find((block) => block.type === "bars")).toMatchObject({ items: [{ text: "R$ 250,00" }, { text: "-R$ 3,50" }] });
    expect(blocks.find((block) => block.type === "table")).toMatchObject({ columns: [{ label: "Item" }, { label: "Preço (R$)" }], rows: [{ cells: ["Energia", "250,00"] }, { cells: ["Desconto", "-3,50"] }] });
  });

  test("as partes nunca repetem a cor: a fixa parecida com a do tipo sai da lista", () => {
    expect(partColorsOf(55)).toEqual(["type", "routine", "brand", "sleep", "macro-fat"]);
    expect(partColorsOf(BRAND_HUE)).toEqual(["type", "routine", "warning", "sleep", "macro-fat"]);
    expect(partColorsOf(350)).not.toContain("macro-fat");
    for (let hue = 0; hue < 360; hue += 1) expect(new Set(partColorsOf(hue)).size).toBe(5);
  });

  test("um número das partes sem unidade diz o que mede; com unidade, ela basta", () => {
    const layout: CustomArtifactDefinition["layout"] = [{ type: "parts", list: "vias", label: "nome", value: "tentativas" }, { type: "parts", list: "vias", label: "nome", value: "altura" }];
    const many = Array.from({ length: 7 }, (_, index) => ({ nome: `Via ${index}`, tentativas: 7 - index, altura: 10 }));
    const [unitless, measured] = all(customArtifactView({ ...definition, layout }, { vias: many }).blocks).filter((block) => block.type === "parts");

    expect(unitless?.items[0]?.amount).toEqual([{ value: "Tentativas: 7" }]);
    expect(unitless?.items.at(-1)).toMatchObject({ label: "Outros", amount: [{ value: "Tentativas: 3" }] });
    expect(measured?.items[0]?.amount).toEqual([{ value: "10 m" }]);
  });

  test("um bloco sem valor some com o título dele", () => {
    const blocks = all(customArtifactView(definition, { data: "2026-12-20", local: "Cipó" }).blocks);
    expect(blocks.map((block) => block.type)).toEqual(["group", "title", "facts"]);
  });

  test("partes demais viram Outros, sem perder o total", () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ nome: `Via ${index}`, altura: 10 }));
    const parts = find({ data: "2026-12-20", vias: many }, "parts", [{ type: "parts", list: "vias", label: "nome", value: "altura" }]);
    expect(parts?.items.reduce((sum, item) => sum + item.weight, 0)).toBe(90);
    expect(parts?.items.length).toBeLessThan(9);
  });
});
