import type { StructuredCompletionGateway } from "../../agent/gateways/structured-completion.gateway";
import { parseFoodItem, type FoodRecipe } from "../../../domain/index";
import type { FoodParsingGateway, ParsedFoodItem } from "./food-parsing.gateway";
import { FoodPromptBuilderService } from "../services/food-prompt-builder.service";

/** O orcamento da chamada: uma estimativa de alimento leva alguns segundos; mais que isto e o provedor travado. */
const REQUEST_TIMEOUT_MS = 60_000;

const foodItemsSchema = {
  name: "food_items",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["items", "recipe"],
    properties: {
      recipe: {
        type: "object",
        additionalProperties: false,
        required: ["source", "servings", "prepTimeMinutes", "ingredients", "steps"],
        properties: {
          source: { type: "string", enum: ["user", "model"] },
          servings: { type: ["number", "null"] },
          prepTimeMinutes: { type: ["number", "null"] },
          ingredients: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "quantity"],
              properties: {
                name: { type: "string" },
                quantity: { type: "string" },
              },
            },
          },
          steps: { type: "array", items: { type: "string" } },
        },
      },
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "food",
            "portion",
            "approximateWeightGrams",
            "caloriesKcal",
            "macronutrients",
          ],
          properties: {
            food: { type: "string" },
            portion: { type: "string" },
            approximateWeightGrams: { type: "number" },
            caloriesKcal: { type: "number" },
            macronutrients: {
              type: "object",
              additionalProperties: false,
              required: [
                "carbohydratesGrams",
                "proteinsGrams",
                "totalFatGrams",
                "fiberGrams",
              ],
              properties: {
                carbohydratesGrams: { type: "number" },
                proteinsGrams: { type: "number" },
                totalFatGrams: { type: "number" },
                fiberGrams: { type: "number" },
              },
            },
          },
        },
      },
    },
  },
} as const;

/**
 * A estimativa de um alimento (geracao da refeicao e `food-edit`) por uma chamada estruturada (spec #321, ticket #327):
 * o modelo fixo do servidor, pela camada de provedores do pi, e as mesmas regras de validacao de sempre. Serve o runtime
 * `hermes`; no `pi` a estimativa e do perfil `refeicoes`.
 */
export class StructuredFoodParsingGateway implements FoodParsingGateway {
  constructor(
    private readonly structured: StructuredCompletionGateway,
    private readonly promptBuilder: Pick<FoodPromptBuilderService, "build"> = new FoodPromptBuilderService(),
  ) {}

  async parseFood(input: { text: string }): Promise<{
    items: ParsedFoodItem[];
    recipe?: FoodRecipe;
    modelProvider: string;
    modelName: string;
  }> {
    const { value, modelName } = await this.structured.complete({
      system: "",
      user: this.promptBuilder.build(input.text),
      schemaName: foodItemsSchema.name,
      schema: foodItemsSchema.schema,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    const parsed = (value ?? {}) as { items?: ParsedFoodItem[]; recipe?: unknown };
    const items = parsed.items;
    if (!Array.isArray(items)) throw new Error(`A estimativa do alimento veio fora do formato: ${JSON.stringify(value)}`);

    for (const item of items) {
      parseFoodItem({ ...item, name: item.food });
    }
    const recipe = toFoodRecipe(parsed.recipe);
    if (!recipe) throw new Error("Food generation requires a valid recipe");

    return { items, recipe, modelProvider: "openrouter", modelName };
  }
}

const MAX_RECIPE_STEPS = 30;
const MAX_RECIPE_INGREDIENTS = 40;

/**
 * Traduz a receita do modelo para o dominio. Nunca lanca: uma receita sem
 * passos ou mal formada some, e o alimento (que e o que o usuario pediu) segue
 * sem ela. Texto vazio e itens duplicados saem aqui, nao no parser do dominio.
 */
export function toFoodRecipe(raw: unknown): FoodRecipe | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const source = raw as Record<string, unknown>;

  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const steps = (Array.isArray(source.steps) ? source.steps : [])
    .map(text)
    .filter(Boolean)
    .slice(0, MAX_RECIPE_STEPS);
  if (steps.length === 0) return undefined;

  const ingredients = (Array.isArray(source.ingredients) ? source.ingredients : [])
    .flatMap((entry) => {
      const ingredient = (entry ?? {}) as Record<string, unknown>;
      const name = text(ingredient.name);
      return name ? [{ name, quantity: text(ingredient.quantity) || "a gosto" }] : [];
    })
    .slice(0, MAX_RECIPE_INGREDIENTS);

  const positive = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

  const recipe: FoodRecipe = {
    source: source.source === "user" ? "user" : "model",
    ingredients,
    steps,
  };
  const servings = positive(source.servings);
  if (servings !== undefined) recipe.servings = servings;
  const prepTimeMinutes = positive(source.prepTimeMinutes);
  if (prepTimeMinutes !== undefined) recipe.prepTimeMinutes = prepTimeMinutes;
  return recipe;
}
