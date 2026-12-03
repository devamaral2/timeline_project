"use client";

import { CalendarDays } from "lucide-react";
import type { RequestEntityDto } from "@repo/contracts";
import { DetailSection, LinkList, LinkRow, detailIcon } from "@/components/detail/detail-parts";
import { ArtifactTypeCapsule } from "@/components/notes/ArtifactTypeCapsule";
import { entityHref, entityKindLabel, entityOperationLabel } from "@/lib/tasks/agent-request-model";

interface AgentProducedSectionProps {
  userId: string;
  entities: RequestEntityDto[];
}

/**
 * A seção "Produziu" do pedido: as tarefas e os artefatos que ele criou, alterou ou apagou. Tocar num que
 * ainda existe abre o detalhe dele; o apagado aparece só como leitura. Sem entidades, a seção não aparece.
 */
export function AgentProducedSection({ userId, entities }: AgentProducedSectionProps) {
  if (entities.length === 0) return null;

  return (
    <DetailSection title="Produziu" count={entities.length} labelId="agent-produced">
      <LinkList>
        {entities.map((entity) => (
          <LinkRow
            key={`${entity.kind}-${entity.id}`}
            kind={entity.kind === "task" ? "task" : "artifact"}
            icon={entity.kind === "task" ? <CalendarDays {...detailIcon} /> : <ArtifactIcon entity={entity} />}
            title={entity.name}
            sub={`${entityOperationLabel(entity.operation)} · ${entityKindLabel(entity)}`}
            href={entity.operation === "delete" ? undefined : entityHref(userId, entity)}
          />
        ))}
      </LinkList>
    </DetailSection>
  );
}

/** O ícone do artefato produzido: a cápsula do tipo, a mesma da lista; sem tipo no contrato, a cápsula neutra. */
function ArtifactIcon({ entity }: { entity: RequestEntityDto }) {
  return <ArtifactTypeCapsule type={entity.artifactType ?? "unknown"} />;
}
