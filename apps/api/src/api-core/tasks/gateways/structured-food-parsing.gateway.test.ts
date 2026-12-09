import { expect, test } from "vitest";
import type { StructuredCompletionInput } from "../../agent/gateways/structured-completion.gateway";
import { StructuredFoodParsingGateway, toFoodRecipe } from "./structured-food-parsing.gateway";

/** Um modelo estruturado que responde o que o teste combinou e guarda o que recebeu. */
class StubStructured {
  readonly calls: StructuredCompletionInput[] = [];
  constructor(private readonly value: unknown, private readonly modelName = "modelo-x") {}
  async complete(input: StructuredCompletionInput) {
    this.calls.push(input);
    return { value: this.value, modelName: this.modelName };
  }
}

const banana = {
  items: [{
    food: "Banana prata", portion: "1 unidade media", approximateWeightGrams: 100, caloriesKcal: 89,
    macronutrients: { carbohydratesGrams: 22.8, proteinsGrams: 1.1, totalFatGrams: 0.3, fiberGrams: 2.6 },
  }],
  recipe: {
    source: "model", servings: null, prepTimeMinutes: 2,
    ingredients: [{ name: "Banana prata", quantity: "1 unidade" }], steps: ["Descasque e coma."],
  },
};

test("pede o schema food_items pela chamada estruturada e devolve os itens e a receita", async () => {
  const structured = new StubStructured(banana);
  const gateway = new StructuredFoodParsingGateway(structured, { build: () => "meal prompt" });

  const result = await gateway.parseFood({ text: "banana" });

  expect(result).toEqual({
    items: [expect.objectContaining({ food: "Banana prata", caloriesKcal: 89 })],
    recipe: {
      source: "model", prepTimeMinutes: 2,
      ingredients: [{ name: "Banana prata", quantity: "1 unidade" }], steps: ["Descasque e coma."],
    },
    modelProvider: "openrouter",
    modelName: "modelo-x",
  });
  expect(structured.calls).toHaveLength(1);
  expect(structured.calls[0]).toMatchObject({ user: "meal prompt", schemaName: "food_items" });
  // A escolha do usuario nao vale aqui: a estimativa do alimento roda no modelo fixo do servidor.
  expect(structured.calls[0]).not.toHaveProperty("model");
  // Sem micronutrientes no pedido ao modelo; a receita e obrigatoria no schema.
  const schema = structured.calls[0]?.schema as {
    required: string[];
    properties: { items: { items: { properties: object } } };
  };
  expect(schema.required).toEqual(["items", "recipe"]);
  expect(Object.keys(schema.properties.items.items.properties)).not.toContain("mainMicronutrients");
});

test.each([
  { items: [], recipe: undefined },
  { items: [], recipe: { source: "model", ingredients: [], steps: [] } },
  {
    items: [{ food: "Banana", portion: "1", approximateWeightGrams: 100, caloriesKcal: -1, macronutrients: {} }],
    recipe: { source: "model", ingredients: [], steps: ["Sirva."] },
  },
  { items: "nao e lista", recipe: undefined },
])("rejects invalid nutrition or absent/unusable recipe instead of persisting partial generation", async (generated) => {
  const gateway = new StructuredFoodParsingGateway(new StubStructured(generated));
  await expect(gateway.parseFood({ text: "banana" })).rejects.toThrow();
});

test("toFoodRecipe descarta receita sem passos e normaliza o que sobra", () => {
  expect(toFoodRecipe(undefined)).toBeUndefined();
  expect(toFoodRecipe({ source: "user", ingredients: [], steps: ["  ", ""] })).toBeUndefined();

  expect(
    toFoodRecipe({
      source: "user",
      servings: 0,
      prepTimeMinutes: 15,
      ingredients: [
        { name: " Ovo ", quantity: "2" },
        { name: "Sal", quantity: "  " },
        { name: "  ", quantity: "1" },
      ],
      steps: [" Bata os ovos. ", "", "Frite."],
    }),
  ).toEqual({
    source: "user",
    prepTimeMinutes: 15,
    ingredients: [
      { name: "Ovo", quantity: "2" },
      { name: "Sal", quantity: "a gosto" },
    ],
    steps: ["Bata os ovos.", "Frite."],
  });

  // Origem desconhecida nunca vira "user": so o que o modelo marcou explicitamente.
  expect(toFoodRecipe({ source: "alguma", ingredients: [], steps: ["Sirva."] })?.source).toBe("model");
});
