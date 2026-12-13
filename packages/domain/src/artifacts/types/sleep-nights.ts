import type { Artifact } from "../entities/artifact.entity";
import type { SleepData } from "./sleep-data";

/** Uma noite de sono do dono: o artefato e o dia em que a pessoa acordou (`date`). */
export interface SleepNight {
  artifact: Artifact;
  date: string;
}

/**
 * As noites de sono do dono que tem `date`, da mais antiga para a mais recente. Duas noites com a mesma data ficam
 * na ordem em que foram criadas (empate final pelo id), de modo que a primeira de cada data e sempre a mais antiga.
 * Noite de outro dono ou sem `date` nao entra: nao ha como compara-la.
 */
export function sleepNightsOf(artifacts: readonly Artifact[], userId: string): SleepNight[] {
  return artifacts
    .flatMap((artifact) => {
      const date = (artifact.data as SleepData).date;
      return artifact.type === "sleep" && artifact.userId === userId && date !== undefined ? [{ artifact, date }] : [];
    })
    .sort((left, right) => left.date.localeCompare(right.date)
      || left.artifact.createdAt.getTime() - right.artifact.createdAt.getTime()
      || left.artifact.id.localeCompare(right.artifact.id));
}
