import type { FoodData } from "@repo/contracts";
import { FAILED_MEAL, PENDING_MEAL } from "@repo/generative-ui/view";

export function MealGenerationStatus({ data }: { data: Pick<FoodData, "generation" | "nutritionSource"> }) {
  if (data.generation?.status === "pending") {
    return <p role="status" className="text-sm text-muted-foreground">{PENDING_MEAL}</p>;
  }
  if (data.generation?.status === "failed") {
    return <p role="alert" className="text-sm text-destructive">{FAILED_MEAL}</p>;
  }
  return data.nutritionSource === "model-estimate"
    ? <p className="text-sm text-muted-foreground">Estimativa nutricional gerada por IA.</p>
    : null;
}
