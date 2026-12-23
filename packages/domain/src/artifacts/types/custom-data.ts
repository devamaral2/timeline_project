import type { CustomArtifactData } from "@repo/contracts";
import { ArtifactValidationError } from "../errors/artifact.errors";

/** So o envelope `{typeId, values}`. Os valores se conferem contra o tipo da pessoa, que a entidade traz (`customType`). */
export function parseCustomData(data: unknown, schemaVersion: number): CustomArtifactData {
  if (schemaVersion !== 1) throw new ArtifactValidationError("Unsupported schema version");
  const { typeId, values } = (data ?? {}) as Partial<CustomArtifactData>;
  if (typeof typeId !== "string" || typeId === "") throw new ArtifactValidationError("Custom artifact requires a typeId");
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    throw new ArtifactValidationError("Custom artifact requires values");
  }
  return { typeId, values };
}
