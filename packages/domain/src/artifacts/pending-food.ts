import type { Artifact } from "./entities/artifact.entity";
import type { FoodData } from "./types/food-data";

/** O alimento de um usuario que acabou de nascer a espera dos nutrientes; qualquer outro artefato nao e. */
export function isPendingFood(artifact: Pick<Artifact, "type" | "userId" | "data">): boolean {
  return artifact.type === "food" && (artifact.data as FoodData).generation?.status === "pending" && Boolean(artifact.userId);
}
