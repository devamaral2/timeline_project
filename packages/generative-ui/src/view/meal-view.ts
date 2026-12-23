import type { FoodData, FoodRecipe, ViewBlock } from "@repo/contracts";
import { formatDecimal, formatMinutes, pluralize } from "./format";

export const PENDING_MEAL = "Preparando informações nutricionais e receita…";
export const FAILED_MEAL = "Não foi possível gerar as informações da refeição. Seu registro foi preservado.";
export const ESTIMATED_MEAL = "Estimativa nutricional gerada por IA.";

/** O quanto cada macro pesa nas calorias (proteína e carboidrato 4 kcal/g, gordura 9), para a barra e o rótulo dela. */
export function macroShares(totals: FoodData["totals"]): [number, number, number] {
  const kcal = [totals.totalProteinGrams * 4, totals.totalCarbohydrateGrams * 4, totals.totalFatGrams * 9] as const;
  const sum = kcal[0] + kcal[1] + kcal[2];
  if (sum <= 0) return [0, 0, 0];
  return [Math.round((kcal[0] / sum) * 100), Math.round((kcal[1] / sum) * 100), Math.round((kcal[2] / sum) * 100)];
}

function macrosBlock(totals: FoodData["totals"]): ViewBlock {
  const [protein, carbs, fat] = macroShares(totals);
  const some = protein + carbs + fat > 0;
  const items = [
    { label: "Proteínas", grams: totals.totalProteinGrams, weight: protein, color: "macro-protein" },
    { label: "Carboidratos", grams: totals.totalCarbohydrateGrams, weight: carbs, color: "macro-carbs" },
    { label: "Gorduras", grams: totals.totalFatGrams, weight: fat, color: "macro-fat" },
  ] as const;
  return {
    type: "parts",
    layout: "columns",
    bar: some ? "thin" : "none",
    say: `De onde vêm as calorias: ${items.map((item) => `${item.label.toLowerCase()} ${item.weight}%`).join(", ")}`,
    items: items.map(({ label, grams, weight, color }) => ({
      label,
      weight,
      color,
      amount: [{ value: formatDecimal(grams), unit: "g" }],
      say: `${label}: ${formatDecimal(grams)} gramas`,
      ...(some ? { share: `${weight}%` } : {}),
    })),
  };
}

/**
 * A receita: os ingredientes e o modo de preparo. Quando foi o modelo que a propôs ("Sugerida"), a tela diz isso: quem
 * leu "o que eu fiz" e quem leu "o que o app sugere" não devem confundir as duas.
 */
export function recipeBlocks(recipe: FoodRecipe): ViewBlock[] {
  const meta = [
    ...(recipe.servings ? [pluralize(recipe.servings, "porção", "porções")] : []),
    ...(recipe.prepTimeMinutes ? [`Preparo em ${formatMinutes(recipe.prepTimeMinutes)}`] : []),
  ];
  const children: ViewBlock[] = [];
  if (meta.length > 0) children.push({ type: "text", style: "meta", text: meta.join(" · ") });
  if (recipe.ingredients.length > 0) {
    children.push({
      type: "section",
      style: "sub",
      title: "Ingredientes",
      children: [{ type: "pairs", items: recipe.ingredients.map(({ name, quantity }) => ({ label: name, value: quantity })) }],
    });
  }
  children.push({ type: "section", style: "sub", title: "Modo de preparo", children: [{ type: "steps", items: [...recipe.steps] }] });
  return [{ type: "section", style: "head", title: "Receita", ...(recipe.source === "model" ? { badge: "Sugerida" } : {}), children }];
}

export function mealBlocks(data: FoodData): ViewBlock[] {
  const description: ViewBlock[] = data.description ? [{ type: "text", style: "body", text: data.description }] : [];
  if (data.generation?.status === "pending") return [...description, { type: "status", tone: "pending", text: PENDING_MEAL }];
  if (data.generation?.status === "failed") return [...description, { type: "status", tone: "error", text: FAILED_MEAL }];
  return [
    // O texto digitado so aparece enquanto nao ha a lista de alimentos: com ela, repeti-lo seria redundante.
    ...(data.items.length === 0 ? description : []),
    {
      type: "group",
      label: "Informações nutricionais",
      children: [
        { type: "figures", size: "lg", main: { label: "Calorias consumidas", amount: [{ value: formatDecimal(data.totals.totalCaloriesKcal), unit: "kcal" }] } },
        macrosBlock(data.totals),
        ...(data.nutritionSource === "model-estimate" ? [{ type: "status", tone: "info", text: ESTIMATED_MEAL } as const] : []),
      ],
    },
    ...(data.items.length > 0
      ? [
          {
            type: "section",
            style: "list",
            title: "Alimentos",
            count: data.items.length,
            children: [
              {
                type: "rows",
                size: "md",
                items: data.items.map((food) => ({
                  title: food.name,
                  note: food.portion || `${formatDecimal(food.approximateWeightGrams)} g`,
                  amount: [{ value: formatDecimal(food.caloriesKcal), unit: "kcal" }],
                  amountSay: `${formatDecimal(food.caloriesKcal)} quilocalorias consumidas`,
                })),
              },
            ],
          } satisfies ViewBlock,
        ]
      : []),
    ...(data.recipe ? recipeBlocks(data.recipe) : []),
  ];
}
