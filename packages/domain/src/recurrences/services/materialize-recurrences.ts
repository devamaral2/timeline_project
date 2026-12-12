import { dayKeyOf, expandOccurrences, shiftDayKey } from "@repo/timeline";
import type { ArtifactRepository } from "../../artifacts/ports/artifact-repository";
import { RecurrenceRevisionConflictError } from "../errors/recurrence.errors";
import type { Recurrence } from "../entities/recurrence.entity";
import type { RecurrenceRepository } from "../ports/recurrence-repository";
import { buildOccurrence, storedTemplateOf, todayOf } from "./recurrence-templates";

/** Quantos dias a frente uma leitura comum garante gerados. */
export const DEFAULT_HORIZON_DAYS = 60;
/** Teto do horizonte: navegar para 2050 nao pode materializar nove mil linhas numa leitura. */
export const MAX_HORIZON_DAYS = 365;
/** Teto de ocorrencias por serie numa passada; o resto fica para a proxima leitura. */
export const MAX_OCCURRENCES_PER_PASS = 400;

/**
 * Gera as ocorrencias das series do usuario ate o horizonte, preguicosamente: o caso comum (tudo ja gerado) e uma consulta e
 * nenhuma escrita. Quem precisa achar a ocorrencia de um dia (a Leitura diaria que uma serie gera) chama antes de olhar.
 */
export async function materializeRecurrences(
  deps: {
    recurrences: Pick<RecurrenceRepository, "listPendingMaterialization" | "listExceptions" | "materialize">;
    artifacts: Pick<ArtifactRepository, "findByIds">;
    clock?: () => Date;
    /** Uma serie quebrada nao derruba a leitura: o erro vai para quem quiser registrar. */
    onError?: (error: unknown, recurrence: Recurrence) => void;
  },
  userId: string,
  until?: Date,
): Promise<void> {
  const now = deps.clock?.() ?? new Date();
  // Uma folga de um dia na busca cobre as regras em fusos a leste; o horizonte exato e recalculado por regra, no fuso dela.
  const pending = await deps.recurrences.listPendingMaterialization(userId, horizonOf("UTC", now, until, 1));
  for (const recurrence of pending) {
    try {
      await materializeOne(deps, recurrence, now, until);
    } catch (error) {
      // A regra mudou no meio: a proxima leitura gera com a regra nova.
      if (error instanceof RecurrenceRevisionConflictError) continue;
      deps.onError?.(error, recurrence);
    }
  }
}

async function materializeOne(
  deps: Parameters<typeof materializeRecurrences>[0],
  recurrence: Recurrence,
  now: Date,
  until: Date | undefined,
): Promise<void> {
  const { rule } = recurrence;
  const horizon = horizonOf(rule.timeZone, now, until);
  // Serie nova nao inventa passado: comeca hoje, ou no primeiro dia dela.
  const from = recurrence.materializedThrough ? shiftDayKey(recurrence.materializedThrough, 1) : todayOf(rule, now);
  if (from > horizon) return;

  const exceptions = new Set(await deps.recurrences.listExceptions(recurrence.id));
  const days = expandOccurrences(rule, from, horizon, exceptions);
  const batch = days.slice(0, MAX_OCCURRENCES_PER_PASS);
  const watermark = batch.length < days.length ? (batch[batch.length - 1] as string) : horizon;

  // Um artefato do template que foi apagado some das ocorrencias novas, em vez de quebrar a serie.
  const template = storedTemplateOf(recurrence);
  const live = new Set((await deps.artifacts.findByIds(template.artifactIds)).map((artifact) => artifact.id));
  const occurrences = batch.map((day) => buildOccurrence(recurrence, day, live));
  await deps.recurrences.materialize(recurrence.materializedUntil(watermark), occurrences, template.parentTaskId);
}

function horizonOf(timeZone: string, now: Date, until: Date | undefined, slackDays = 0): string {
  const today = dayKeyOf(now, timeZone);
  const wanted = until ? dayKeyOf(until, timeZone) : today;
  const byDefault = shiftDayKey(today, DEFAULT_HORIZON_DAYS);
  const ceiling = shiftDayKey(today, MAX_HORIZON_DAYS);
  const horizon = wanted > byDefault ? wanted : byDefault;
  return shiftDayKey(horizon < ceiling ? horizon : ceiling, slackDays);
}
