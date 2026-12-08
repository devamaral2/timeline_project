"use client";

import type { Schedule } from "@repo/contracts";
import { nextRuns, scheduleError, scheduleLabel } from "@repo/timeline";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { momentLabel } from "@/lib/tasks/task-read-model";
import detail from "./task-detail.module.css";

/** A seção "Agendamento" do detalhe, só para leitura. */
export function ScheduleSection({ schedule, now }: { schedule: Schedule; now: Date }) {
  return (
    <DetailSection title="Agendamento" labelId="scheduled-rule">
      <ScheduleFacts schedule={schedule} now={now} />
    </DetailSection>
  );
}

/**
 * A regra em uma linha e as próximas três execuções. `blocked` é o agendamento que não dá para salvar: a frase da regra
 * continua (quando ele está completo), mas não há execução a prometer.
 */
export function ScheduleFacts({ schedule, now, blocked = false }: { schedule: Schedule; now: Date; blocked?: boolean }) {
  const [next, ...later] = blocked ? [] : nextRuns(schedule, now, 3);

  return (
    <DetailFacts label="Agendamento">
      <DetailFact label="Quando">{scheduleError(schedule) ? "Agendamento incompleto" : scheduleLabel(schedule)}</DetailFact>
      <DetailFact label="Próxima execução">{next ? momentLabel(next.toISOString()) : "nenhuma"}</DetailFact>
      {later.length > 0 ? (
        <DetailFact label="Depois">
          <span className={detail.stack}>
            {later.map((run) => (
              <span key={run.toISOString()} className={detail.sub}>{momentLabel(run.toISOString())}</span>
            ))}
          </span>
        </DetailFact>
      ) : null}
    </DetailFacts>
  );
}
