"use client";

import { whenLabel } from "@/lib/notes/notes-model";
import { momentLabel } from "@/lib/tasks/task-read-model";
import { useNow } from "@/lib/tasks/use-now";
import { DetailFact, DetailFacts, DetailSection } from "./detail-parts";

interface RecordSectionProps {
  createdAt: string;
  updatedAt: string;
  /** Há trabalho em curso mexendo na entidade (o turno de uma conversa): a última alteração é "agora". */
  changing?: boolean;
}

/** A seção "Registro", a última do detalhe de uma tarefa ou de um artefato: quando nasceu e quando mudou por último. */
export function RecordSection({ createdAt, updatedAt, changing = false }: RecordSectionProps) {
  const now = useNow();
  const moment = (instant: string) => (now ? whenLabel(instant, now) : momentLabel(instant));

  return (
    <DetailSection title="Registro" labelId="detail-record">
      <DetailFacts label="Registro">
        <DetailFact label="Criado">{moment(createdAt)}</DetailFact>
        <DetailFact label="Última alteração">{changing ? "agora" : moment(updatedAt)}</DetailFact>
      </DetailFacts>
    </DetailSection>
  );
}
