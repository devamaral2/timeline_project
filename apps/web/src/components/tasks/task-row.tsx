import Link from "next/link";
import type { ReactNode } from "react";
import type { AgentTaskStatus, TaskCardDto, HumanTaskStatus } from "@repo/contracts";
import { cardDurationLabel, cardIsOverdue, cardRunDurationLabel, cardWhenCompactLabel, cardWhenLabel, visibleRowTags } from "@/lib/tasks/card-text";
import { ProjectMark } from "@/components/projects/project-line";
import { TaskKindMark } from "./task-kind-mark";
import { TaskSituationGlyph, situationNames } from "./task-situation";
import { AgentStatusIcon } from "./agent-status-icon";
import { TaskStatusGlyph, taskStatusName } from "./task-status-glyph";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./task-row.module.css";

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
  /** O controle compacto das subtarefas (`[pizza] N/M ▾`), que abre a Linha 2. */
  subtaskControl?: ReactNode;
  /** A árvore das subtarefas está aberta: o fio contínuo liga o glifo aos cotovelos. */
  treeOpen?: boolean;
  /** O que vem embaixo da linha, na largura dela (a árvore aberta das subtarefas). */
  children?: ReactNode;
}

/**
 * A Linha Pura das listas (Tarefas e Agenda). Uma linha principal de 44px com o glifo de status
 * à esquerda, o símbolo do tipo na frente do título (sem o código técnico) e, na ponta direita em
 * mono, o quando com a duração, o ícone do status de agente e a marca do projeto — os dois últimos
 * em 16×16. A segunda linha só existe quando há subtarefas e/ou tags: o controle `N/M subtarefas`
 * e as tags neutras com `+N`, alinhados ao título.
 *
 * A cor é privilégio do símbolo do tipo de agente (dentro da cápsula suave); tarefa de pessoa e
 * tags ficam neutras. O círculo da esquerda é o mesmo para os dois: o de status na tarefa de
 * pessoa, o de situação (ou o ponto inerte) na de agente.
 */
export function TaskRow({
  card,
  userId,
  now,
  ruleInPlaceOfTime,
  onStatusClick,
  onSituationClick,
  subtaskControl,
  treeOpen,
  children,
}: TaskRowProps) {
  const isAgent = card.actor === "agent";
  const readOnly = useReadOnly();
  const overdue = !isAgent && cardIsOverdue(card, now);
  const when = cardWhenLabel(card, now, { ruleInPlaceOfTime });
  const compactWhen = cardWhenCompactLabel(card, now, { ruleInPlaceOfTime });
  // O contrato garante que o status e de agente quando o ator e agente, e de pessoa (ou ausente) no outro caso.
  const agentStatus = card.status as AgentTaskStatus;
  const humanStatus = (card.status ?? null) as HumanTaskStatus | null;
  // O contrato só traz a situação quando a tarefa a aceita (pedido de agente que terminou).
  const situation = isAgent && onSituationClick ? card.situation : undefined;
  // Na tarefa de pessoa, a duração planejada; na de agente, a de execução. Enquanto o agente corre, o
  // "quando" já é o tempo decorrido — repetir a duração ao lado dele seria dizer a mesma coisa duas vezes.
  const duration = isAgent ? cardRunDurationLabel(card, now) : cardDurationLabel(card);
  const showDuration = duration !== null && !(isAgent && (card.status === "starting" || card.status === "running"));
  const tags = visibleRowTags(card.tags);
  const hasSecondLine = subtaskControl != null || card.tags.length > 0;

  return (
    <li className={styles.row} data-actor={card.actor} data-status={card.status ?? "reference"} data-tree-open={treeOpen ? "true" : undefined}>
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
      <div className={styles.body}>
        <Link href={`/${userId}/tarefas/${card.id}`} className={styles.head} data-row-head>
          <TaskKindMark kind={card.kind} size={14} variant="icon" className={styles.kind} />
          <span className={styles.title}>{card.name}</span>
          <span className={styles.aside} data-row-aside>
            <span className={styles.when} data-overdue={overdue ? "true" : "false"}>
              <span className={styles.whenFull}>{when}</span>
              <span className={styles.whenCompact}>{compactWhen}</span>
            </span>
            {showDuration && duration ? (
              <>
                <span className={styles.separator} aria-hidden="true">·</span>
                <span className={styles.duration}>{duration}</span>
              </>
            ) : null}
            {isAgent ? <AgentStatusIcon status={agentStatus} size={16} className={styles.agentStatus} /> : null}
            <ProjectMark project={card.project} labelled />
          </span>
        </Link>
        {hasSecondLine ? (
          <div className={styles.secondLine} data-row-second-line>
            {subtaskControl}
            {subtaskControl != null && card.tags.length > 0 ? (
              <span className={styles.separator} aria-hidden="true">·</span>
            ) : null}
            {tags.visible.length > 0 ? (
              <span className={styles.tags} data-row-tags>
                {tags.visible.map((tag) => (
                  <span key={tag} className={styles.tag}>
                    #{tag}
                  </span>
                ))}
                {tags.hidden > 0 ? (
                  <span
                    className={styles.tagMore}
                    role="img"
                    aria-label={`Mais ${tags.hidden} ${tags.hidden === 1 ? "tag" : "tags"}: ${card.tags.slice(tags.visible.length).join(", ")}`}
                  >
                    +{tags.hidden}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        ) : null}
        {children}
      </div>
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
        <path d="M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" fill="currentColor" />
      </svg>
    </span>
  );
}
