import type { AgentTaskStatus, HumanTaskStatus, TaskCardDto } from "@repo/contracts";
import { scheduleLabel } from "@repo/timeline";
import Link from "next/link";
import type { ReactNode } from "react";
import { ProjectMark } from "@/components/projects/project-line";
import { agentLabel } from "@/lib/agent-chat/agent-label";
import { useReadOnly } from "@/lib/session/read-only-store";
import { cardDurationLabel, cardIsOverdue, cardWhenLabel, visibleRowTags } from "@/lib/tasks/card-text";
import { LOCAL_ROUTE_NAME } from "@/lib/tasks/local-chat";
import { isScheduledTask, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { AgentStatusIcon } from "./agent-status-icon";
import { TaskKindMark } from "./task-kind-mark";
import styles from "./task-row.module.css";
import { situationNames, TaskSituationGlyph } from "./task-situation";
import { TaskStatusGlyph, taskStatusName } from "./task-status-glyph";

export interface TaskRowProps {
  /** O cartao de tarefa do contrato: a linha nao le nenhum campo fora dele. */
  card: TaskCardDto;
  /** Dono da timeline: o toque no resto da linha leva a `/{userId}/tarefas/{id}`. */
  userId: string;
  /** O instante atual: os textos calculados (quando, atrasado, "há 12 min") saem dele. */
  now: Date;
  /** A lista pede a regra da serie no lugar do horario, quando a ocorrencia tem uma. */
  ruleInPlaceOfTime?: boolean;
  /** Toque no glifo de uma tarefa de pessoa (a tela abre a escolha de status). */
  onStatusClick?: (card: TaskCardDto, anchor: HTMLElement) => void;
  /**
   * A lista trata a situação do pedido de agente: o glifo da esquerda mostra a situação e o toque nele avisa a tela,
   * que abre a escolha das três. Sem isto (a agenda), o lugar fica com o ponto inerte.
   */
  onSituationClick?: (card: TaskCardDto, anchor: HTMLElement) => void;
  /** O que vem embaixo da linha, na largura dela (a gaveta das subtarefas na lista). */
  children?: ReactNode;
}

/**
 * A Linha Pura das listas: à esquerda o glifo de status (ou de situação, no
 * pedido de agente terminado); no resto, o ícone do tipo colado no título e, na
 * ponta direita, o quando com a duração, o ícone do status de agente e a marca
 * do projeto. Tags descem para uma segunda linha neutra, com `+N` para o
 * excedente. O código do tipo não aparece na linha — fica no detalhe.
 */
export function TaskRow({ card, userId, now, ruleInPlaceOfTime, onStatusClick, onSituationClick, children }: TaskRowProps) {
  const isAgent = card.actor === "agent";
  const readOnly = useReadOnly();
  const overdue = !isAgent && cardIsOverdue(card, now);
  // A tarefa agendada não tem horário próprio: a segunda linha diz o status por extenso e a regra.
  const scheduled = isScheduledTask(card);
  const schedule = scheduled ? card.schedule : undefined;
  const scheduledStatus = scheduled ? scheduledTaskStatusName(card.status as AgentTaskStatus) : undefined;
  const when = scheduled ? null : cardWhenLabel(card, now, { ruleInPlaceOfTime });
  const duration = cardDurationLabel(card);
  // O contrato garante que o status e de agente quando o ator e agente, e de pessoa (ou ausente) no outro caso.
  const agentStatus = card.status as AgentTaskStatus;
  const humanStatus = (card.status ?? null) as HumanTaskStatus | null;
  // O contrato só traz a situação quando a tarefa a aceita (pedido de agente que terminou).
  const situation = isAgent && onSituationClick ? card.situation : undefined;
  const { visible: visibleTags, hidden: hiddenTags } = visibleRowTags(card.tags, 3);
  // Quem atende a conversa: o perfil do pi, ou o Hermes antigo, que ainda nao tem perfil.
  const agent = isAgent ? agentLabel(card.agent, card.hermes ? "hermes" : undefined) : undefined;

  return (
    <li className={styles.row} data-actor={card.actor} data-status={card.status ?? "reference"}>
      {situation ? (
        <button
          type="button"
          className={styles.glyphButton}
          aria-label={`${situationNames[situation]}. Mudar situação de “${card.name}”`}
          aria-haspopup="dialog"
          onClick={(event) => onSituationClick?.(card, event.currentTarget)}
        >
          <TaskSituationGlyph situation={situation} />
        </button>
      ) : isAgent ? (
        <AgentLead />
      ) : readOnly ? (
        <span className={styles.glyphButton} data-inert role="img" aria-label={taskStatusName("human", humanStatus)}>
          <TaskStatusGlyph actor="human" status={humanStatus} />
        </span>
      ) : (
        <button
          type="button"
          className={styles.glyphButton}
          aria-label={`${taskStatusName("human", humanStatus)}. Mudar status de “${card.name}”`}
          onClick={(event) => onStatusClick?.(card, event.currentTarget)}
        >
          <TaskStatusGlyph actor="human" status={humanStatus} />
        </button>
      )}
      <Link href={`/${userId}/tarefas/${card.id}`} className={styles.body}>
        <span className={styles.head} data-row-head>
          <TaskKindMark kind={card.kind} showCode={false} />
          <span className={styles.title}>{card.name}</span>
          <span className={styles.aside} data-row-aside>
            {when === null ? null : (
              <span className={styles.time}>
                <span className={styles.when} data-overdue={overdue ? "true" : "false"}>{when}</span>
                {duration ? <span className={styles.duration}>· {duration}</span> : null}
              </span>
            )}
            {isAgent ? <AgentStatusIcon status={agentStatus} size={16} label={scheduledStatus} /> : null}
            <ProjectMark project={card.project} labelled />
          </span>
        </span>
        {card.local || agent || scheduledStatus || visibleTags.length > 0 ? (
          <span className={styles.tags} data-row-tags>
            {scheduledStatus ? <span className={styles.route}>{scheduledStatus}</span> : null}
            {schedule ? <span>{scheduleLabel(schedule)}</span> : null}
            {card.local ? <span className={styles.route}>{LOCAL_ROUTE_NAME}</span> : null}
            {agent ? <span className={styles.route}>{agent}</span> : null}
            {visibleTags.map((tag) => (
              <span key={tag} className={styles.tag}>
                #{tag}
              </span>
            ))}
            {hiddenTags > 0 ? <span className={styles.tagMore}>+{hiddenTags}</span> : null}
          </span>
        ) : null}
      </Link>
      {children}
    </li>
  );
}

/**
 * O que ocupa a esquerda da tarefa de agente: um ponto inerte, na caixa de 24px do glifo de pessoa. O
 * controle de situação entra neste lugar.
 */
function AgentLead() {
  return (
    <span className={styles.glyphSlot} data-row-lead>
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className={styles.idleDot}>
        <path d="M12 10a2 2 0 1 0 0 4a2 2 0 0 0 0-4Z" fill="currentColor" />
      </svg>
    </span>
  );
}
