import { CalendarDays, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { RequestEntityDto } from "@repo/contracts";
import { ArtifactTypeCapsule } from "@/components/notes/ArtifactTypeCapsule";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import styles from "@/components/shell/shell.module.css";

type ChangeLabels = Record<AgentChatEntityRef["change"], string>;

const CHANGE_LABELS: Record<AgentChatEntityRef["kind"], ChangeLabels> = {
  task: { created: "Tarefa criada", updated: "Tarefa alterada", deleted: "Tarefa apagada" },
  note: { created: "Nota criada", updated: "Nota alterada", deleted: "Nota apagada" },
};

const RECORD_LABELS: ChangeLabels = { created: "Registro criado", updated: "Registro alterado", deleted: "Registro apagado" };

/** O que aconteceu com o registro, por extenso. O artefato de um tipo da pessoa (`custom`) é um "Registro", não uma "Nota". */
export function entityChangeLabel({ kind, artifactType, change }: AgentChatEntityRef): string {
  return (artifactType === "custom" ? RECORD_LABELS : CHANGE_LABELS[kind])[change];
}

/**
 * A entidade que um pedido tocou, na forma da linha do chat (`Tarefa criada · Comprar faixa`). Um artefato
 * entra como `note` (a linha do chat não tem um tipo para cada artefato), com o `artifactType` preservado para a cápsula e o texto.
 */
export function requestEntityRef(entity: RequestEntityDto): AgentChatEntityRef {
  const change = entity.operation === "create" ? "created" : entity.operation === "delete" ? "deleted" : "updated";
  return {
    kind: entity.kind === "task" ? "task" : "note",
    id: entity.id,
    change,
    label: entity.name,
    ...(entity.artifactType ? { artifactType: entity.artifactType } : {}),
  };
}

interface EntityRowsProps {
  entities: readonly AgentChatEntityRef[];
  entityHref?: (entity: AgentChatEntityRef) => string | undefined;
  onOpenEntity?: () => void;
}

/**
 * A prévia de cada registro que um pedido criou, alterou ou apagou na gramática Linha Pura: cápsula OKLCH para
 * artefatos, glifo neutro para tarefas, título acima do rótulo da mudança em mono e seta quando abre a página dele.
 */
export function EntityRows({ entities, entityHref, onOpenEntity }: EntityRowsProps) {
  if (entities.length === 0) return null;
  return (
    <ul className={styles.chatEntities} aria-label="Registros desta resposta">
      {entities.map((entity) => {
        const href = entity.change === "deleted" ? undefined : entityHref?.(entity);
        const content = (
          <>
            {entity.kind === "note" ? (
              <ArtifactTypeCapsule artifact={{ type: entity.artifactType ?? "text" }} />
            ) : (
              <span className={styles.chatEntityMark} aria-hidden>
                <CalendarDays />
              </span>
            )}
            <span className={styles.chatEntityText}>
              <span className={styles.chatEntityChange}>{entityChangeLabel(entity)}</span>
              {entity.label ? <span className={styles.chatEntityName}>{entity.label}</span> : null}
            </span>
            {href && <ChevronRight aria-hidden className={styles.chatEntityGo} />}
          </>
        );
        return (
          <li key={`${entity.change}:${entity.id}`} data-change={entity.change}>
            {href ? (
              <Link href={href} className={styles.chatEntityRow} onClick={onOpenEntity}>
                {content}
              </Link>
            ) : (
              <span className={styles.chatEntityRow}>{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
