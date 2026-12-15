import type { TaskCardDto } from "@repo/contracts";
import { scheduleLabel } from "@repo/timeline";
import Link from "next/link";
import type { ReactNode } from "react";
import { ProjectMark } from "@/components/projects/project-line";
import { SwipeRow } from "@/components/threads/SwipeRow";
import { type AgentCard, isAgentCard, type ListCard } from "@/lib/tasks/agent-card";
import { type CardWhen, cardWhenLabel, cardWhenParts } from "@/lib/tasks/card-text";
import { LOCAL_ROUTE_NAME } from "@/lib/tasks/local-chat";
import { isScheduledTask, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { taskKindName } from "@/lib/tasks/task-facets";
import type { TaskSwipe, TaskSwipeAction } from "@/lib/tasks/task-swipe";
import { AgentStatusIcon } from "./agent-status-icon";
import { TaskKindMark } from "./task-kind-mark";
import { TaskPriorityMark } from "./task-priority-mark";
import styles from "./task-row.module.css";
import { situationNames, TaskSituationGlyph } from "./task-situation";
import { TaskStatusGlyph } from "./task-status-glyph";

export interface TaskRowProps {
  /** O cartao de tarefa do contrato: a linha nao le nenhum campo fora dele. */
  card: ListCard;
  /** Dono da timeline: o toque no resto da linha leva a `/{userId}/tarefas/{id}`. */
  userId: string;
  /** O instante atual: os textos calculados (quando, atrasado, "há 12 min") saem dele. */
  now: Date;
  /** A lista pede a regra da serie no lugar do horario, quando a ocorrencia tem uma. */
  ruleInPlaceOfTime?: boolean;
  /**
   * Os gestos da linha (`taskSwipe`): sem eles (a sessão somente leitura, o cartão de agente) a linha não desliza. Quem muda
   * o status e relê a lista é a tela, que recebe a ação escolhida em `onSwipe`, ao soltar.
   */
  swipe?: TaskSwipe;
  onSwipe?: (card: ListCard, action: TaskSwipeAction) => void;
  /** A linha passou a mostrar o estado novo (a tela antecipa o status) e, depois, terminou de sair. */
  onSwipeChange?: (card: ListCard, action: TaskSwipeAction) => void;
  onSwipeLeave?: (card: ListCard, action: TaskSwipeAction) => void;
  /**
   * A lista trata a situação do pedido de agente: o glifo da esquerda mostra a situação e o toque nele avisa a tela,
   * que abre a escolha das três. Sem isto, não há nada à esquerda da linha.
   */
  onSituationClick?: (card: ListCard, anchor: HTMLElement) => void;
  /** O que vem embaixo da linha, na largura dela (a gaveta das subtarefas na lista); fica fora do gesto: arrastar aqui não muda o status desta tarefa. */
  children?: ReactNode;
}

/** O quando de uma tarefa de pessoa: o relativo (vermelho se atrasada) e a data com hora, juntos, em mono. */
function When({ when }: { when: CardWhen }) {
  return (
    <span className={styles.when}>
      {when.relative ? <span className={when.overdue ? styles.late : undefined} data-overdue={when.overdue ? "true" : "false"}>{when.relative}</span> : null}
      {when.relative && when.absolute ? " " : null}
      {when.absolute}
    </span>
  );
}

/**
 * O cartão das listas (ADR 0047, prancha Cards), em duas linhas. A primeira leva o título (uma linha, com reticências) e, na
 * ponta direita, o nome do tipo e o ícone dele. A segunda, o glifo e o nome do projeto, o quando (relativo e data) e as tags,
 * que quebram a linha quando não cabem; na ponta direita, o glifo do status e a prioridade. Sem botão de status à esquerda:
 * o status muda pelos gestos (`SwipeRow`) e pelo detalhe. A situação do pedido de agente terminado ainda é um botão à
 * esquerda, quando a tela o trata. O código do tipo não aparece na linha: fica no detalhe.
 */
export function TaskRow({ card, userId, now, ruleInPlaceOfTime, swipe, onSwipe, onSwipeChange, onSwipeLeave, onSituationClick, children }: TaskRowProps) {
  const agent: AgentCard | null = isAgentCard(card) ? card : null;
  const human: TaskCardDto | null = isAgentCard(card) ? null : card;
  // A tarefa agendada não tem horário próprio: a segunda linha diz o status por extenso e a regra.
  const scheduled = isScheduledTask(card);
  const schedule = agent && scheduled ? agent.schedule : undefined;
  const scheduledStatus = agent && scheduled ? scheduledTaskStatusName(agent.status) : undefined;
  const when = human ? cardWhenParts(human, now, { ruleInPlaceOfTime }) : scheduled ? null : cardWhenLabel(card, now, { ruleInPlaceOfTime });
  // Só a conversa que terminou traz a situação.
  const situation = agent && onSituationClick ? agent.situation : undefined;
  const humanStatus = human?.status ?? null;

  return (
    <SwipeRow
      variant="task"
      toRight={swipe?.toRight ?? null}
      toRightSecond={swipe?.toRightSecond ?? null}
      toLeft={swipe?.toLeft ?? null}
      onCommit={(action) => onSwipe?.(card, action)}
      onChange={(action) => onSwipeChange?.(card, action)}
      onLeave={(action) => onSwipeLeave?.(card, action)}
      after={children}
    >
      <div className={styles.row} data-actor={card.actor} data-status={card.status ?? "reference"}>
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
        ) : null}
        <Link href={`/${userId}/tarefas/${card.id}`} className={styles.body} draggable={false}>
          <span className={styles.head} data-row-head>
            <span className={styles.title} data-swipe-title>{card.name}</span>
            <span className={styles.aside} data-row-aside>
              {taskKindName(card.kind)}
              <TaskKindMark kind={card.kind} showCode={false} />
            </span>
          </span>
          <span className={styles.meta} data-row-meta>
            <span className={styles.facts}>
              <span className={styles.project}>
                <ProjectMark project={card.project} size={14} />
                {card.project.name}
              </span>
              {when === null ? null : (
                <>
                  <span className={styles.dot} aria-hidden>·</span>
                  {typeof when === "string" ? <span className={styles.when}>{when}</span> : <When when={when} />}
                </>
              )}
              {scheduledStatus ? <span className={styles.route}>{scheduledStatus}</span> : null}
              {schedule ? <span>{scheduleLabel(schedule)}</span> : null}
              {agent?.local ? <span className={styles.route}>{LOCAL_ROUTE_NAME}</span> : null}
              {card.tags.map((tag) => (
                <span key={tag} className={styles.tag}>
                  #{tag}
                </span>
              ))}
            </span>
            <span className={styles.marks}>
              {agent ? <AgentStatusIcon status={agent.status} size={18} label={scheduledStatus} /> : <TaskStatusGlyph actor="human" status={humanStatus} size={18} />}
              {agent ? null : <TaskPriorityMark priority={card.priority} />}
            </span>
          </span>
        </Link>
      </div>
    </SwipeRow>
  );
}
