import type { SavedContentData } from "@repo/contracts";
import { savedContentMetadataSchema } from "@repo/contracts/schemas";
import { ArtifactValidationError } from "../errors/artifact.errors";
import { parseTextData } from "./text-data";

/** Os tipos que guardam metadados junto do texto: a pagina e a transcricao. */
const SAVED_CONTENT_TYPES: readonly string[] = ["youtube_transcript", "web_page"];

export function isSavedContentType(type: string): boolean {
  return SAVED_CONTENT_TYPES.includes(type);
}

/** O texto e os metadados; um objeto sem nenhum campo nao e guardado. */
export function parseSavedContentData(data: unknown, schemaVersion: number): SavedContentData {
  const text = parseTextData(data, schemaVersion);
  const { metadata } = data as { metadata?: unknown };
  if (metadata === undefined) return text;
  const parsed = savedContentMetadataSchema.safeParse(metadata);
  if (!parsed.success) throw new ArtifactValidationError("Invalid saved content metadata");
  return Object.keys(parsed.data).length > 0 ? { ...text, metadata: parsed.data } : text;
}
