import type { ArtifactDto } from "@repo/contracts";
import { formatDecimal, formatMinutes } from "@/lib/tasks/task-detail-format";
import { MISSING_AGENT_FILE_LINE } from "./artifact-drawers";

/**
 * O que a gaveta de leitura rápida mostra de um artefato, a partir do que o
 * contrato já traz: macros da refeição, sono, exercícios do treino, as primeiras
 * linhas dos tipos de texto e a descrição do arquivo do Hermes. Puro, para o
 * Android copiar a regra.
 */
export interface ArtifactMacro {
  label: string;
  value: string;
  tone: "protein" | "carbs" | "fat";
}

export interface ArtifactPreview {
  /** As primeiras linhas do corpo ou a descrição do arquivo. */
  excerpt?: string;
  macros?: ArtifactMacro[];
  /** A linha de aviso em vermelho (arquivo ausente). */
  alert?: string;
  /** Fatos que só aquele tipo tem, em pares rótulo/valor. */
  facts: Array<{ label: string; value: string }>;
}

const EXCERPT_CHARS = 240;

function excerptOf(body: string): string | undefined {
  const text = body
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_>`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  return text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS).trimEnd()}…` : text;
}

export function artifactPreviewOf(artifact: ArtifactDto): ArtifactPreview {
  switch (artifact.type) {
    case "food": {
      const { totals, description } = artifact.data;
      return {
        excerpt: description,
        facts: [],
        macros: [
          { label: "Prot", value: `${formatDecimal(totals.totalProteinGrams)} g`, tone: "protein" },
          { label: "Carb", value: `${formatDecimal(totals.totalCarbohydrateGrams)} g`, tone: "carbs" },
          { label: "Gord", value: `${formatDecimal(totals.totalFatGrams)} g`, tone: "fat" },
        ],
      };
    }
    case "sleep":
      return {
        facts: [
          ...(artifact.data.trackedSleepTime > 0 ? [{ label: "Duração", value: formatMinutes(artifact.data.trackedSleepTime) }] : []),
          { label: "Pontuação", value: formatDecimal(artifact.data.score) },
        ],
      };
    case "training":
      return {
        facts: artifact.data.workouts.map((workout) => ({ label: workout.workoutName, value: formatMinutes(workout.duration) })),
      };
    case "workout":
      return { facts: [{ label: "Categoria", value: artifact.data.category }] };
    case "skill":
    case "agent": {
      if (artifact.data.missing) return { alert: MISSING_AGENT_FILE_LINE, facts: [] };
      return {
        excerpt: artifact.data.description?.trim() || undefined,
        facts: [{ label: "Arquivo", value: artifact.data.path }],
      };
    }
    default:
      return { excerpt: excerptOf(artifact.data.body), facts: [] };
  }
}
