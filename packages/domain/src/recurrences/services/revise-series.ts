import { shiftDayKey } from "@repo/timeline";
import type { Recurrence } from "../entities/recurrence.entity";
import type { RecurrenceRevision } from "./series-rules";
import { resolveTemplate, storedTemplateOf, todayOf } from "./recurrence-templates";

export interface RevisedSeries {
  recurrence: Recurrence;
  /** A serie vale de hoje em diante: as ocorrencias deste dia para frente sao regeradas. */
  fromDay: string;
}

/**
 * Monta a serie revisada, sem gravar. Editar vale de hoje em diante: as ocorrencias de hoje para frente que ninguem mexeu
 * a mao saem e a primeira da regra nova entra no mesmo lote; o passado fica como aconteceu. O agente nao cria nem troca os
 * artefatos da serie: os que ela tinha ficam.
 */
export function reviseSeries(existing: Recurrence, revision: RecurrenceRevision, now: Date): RevisedSeries {
  // A regra revisada vem primeiro: o template novo e resolvido com a janela dela.
  const withRule = existing.revise({ rule: revision.rule });
  const template = revision.template
    ? { ...resolveTemplate(existing.userId, revision.template, withRule.rule), artifactIds: storedTemplateOf(existing).artifactIds }
    : undefined;

  let revised: Recurrence = existing.revise({ rule: revision.rule, template: template ? { ...template } : undefined });

  const fromDay = todayOf(revised.rule, now);
  const yesterday = shiftDayKey(fromDay, -1);
  // A regeracao recomeca em hoje; ontem para tras ja esta gerado e fica.
  if (existing.materializedThrough && yesterday >= revised.rule.startsOn) {
    revised = revised.materializedUntil(yesterday);
  }
  return { recurrence: revised, fromDay };
}
