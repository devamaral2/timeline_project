import { ChevronDown } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { countsAsDone, isClosedStatus } from "@repo/contracts";
import type { AgentTaskStatus, HumanTaskStatus, TaskCardDto } from "@repo/contracts";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskStatusGlyph, taskStatusName } from "@/components/tasks/task-status-glyph";
import { cardDurationLabel, cardIsOverdue, cardRunDurationLabel, cardWhenLabel } from "@/lib/tasks/card-text";
import type { SubtaskTree } from "@/lib/tasks/task-groups";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./subtasks.module.css";

/** A volta do círculo da pizza (raio 5), para o traço das feitas. */
const PIE_LENGTH = 2 * Math.PI * 5;
/** O rótulo de `cardWhenLabel` para quem não tem dia. */
const NO_DATE = "Sem data";

/** "1 de 4 feitas"; com uma subtarefa só, "0 de 1 feita". */
function progressText(done: number, total: number): string {
  return `${done} de ${total} ${total === 1 ? "feita" : "feitas"}`;
}

/** Quantas das subtarefas diretas estão feitas, cada uma pelo seu executor. */
function doneCount(subtasks: readonly TaskCardDto[]): number {
  return subtasks.filter((subtask) => countsAsDone(subtask.actor, subtask.status)).length;
}

interface ToggleProps {
  parent: TaskCardDto;
  subtasks: readonly TaskCardDto[];
  open: boolean;
  onToggle: (taskId: string) => void;
}

/**
 * O controle compacto da Linha 2 da tarefa-pai: a mini-pizza, `N/M subtarefas`
 * (só `N/M` em telas estreitas) e a seta. Tocar nele abre e fecha a árvore sem
 * navegar para o detalhe.
 */
export function SubtaskToggle({ parent, subtasks, open, onToggle }: ToggleProps) {
  const done = doneCount(subtasks);
  const filled = (done / subtasks.length) * PIE_LENGTH;
  return (
    <button
      type="button"
      className={styles.toggle}
      aria-expanded={open}
      aria-label={`Subtarefas de “${parent.name}”: ${progressText(done, subtasks.length)}`}
      onClick={() => onToggle(parent.id)}
    >
      <svg className={styles.pie} viewBox="0 0 14 14" aria-hidden="true">
        <circle className={styles.pieTrack} cx="7" cy="7" r="5" />
        <circle className={styles.pieFill} cx="7" cy="7" r="5" strokeDasharray={`${filled} ${PIE_LENGTH}`} transform="rotate(-90 7 7)" />
      </svg>
      <span className={styles.progress}>
        {done}/{subtasks.length}
        <span className={styles.progressWord}> subtarefas</span>
      </span>
      <ChevronDown className={styles.chevron} aria-hidden="true" />
    </button>
  );
}

interface DrawerProps {
  parent: TaskCardDto;
  tree: SubtaskTree;
  userId: string;
  now: Date;
  /** As tarefas com a gaveta fechada (a principal e, dentro dela, as subtarefas que têm as suas). Sem estar aqui, a gaveta vem aberta. */
  closedIds: readonly string[];
  onToggle: (taskId: string) => void;
  onStatusClick: (card: TaskCardDto, anchor: HTMLElement) => void;
}

/**
 * A árvore de subtarefas da Linha Pura. O fio de 1px desce contínuo do centro do
 * botão de status da principal (atravessando a Linha 2) até o cotovelo de cada
 * subtarefa. Cada linha é compacta (`36px`): o glifo de pessoa (ou o ponto
 * inerte do agente), o símbolo do tipo na frente do título, o quando e a
 * duração à direita e, na de agente, o ícone quadrado do status. As aninhadas
 * seguem a mesma anatomia, com o próprio fio.
 */
export function SubtaskDrawer({ parent, tree, userId, now, closedIds, onToggle, onStatusClick }: DrawerProps) {
  const readOnly = useReadOnly();
  const subtasks = tree.subtasksOf(parent.id);
  return (
    <ul className={styles.items} aria-label={`Subtarefas de “${parent.name}”`} data-row-tree>
      {subtasks.map((card, index) => {
        const isAgent = card.actor === "agent";
        const humanStatus = (card.status ?? null) as HumanTaskStatus | null;
        // Na gaveta o quando só aparece quando diz alguma coisa: "Sem data" repetido vira ruído.
        const when = cardWhenLabel(card, now);
        const duration = isAgent ? cardRunDurationLabel(card, now) : cardDurationLabel(card);
        return (
          <li key={card.id} className={styles.item} style={{ "--i": index } as CSSProperties}>
            <div className={styles.line}>
              <span className={styles.elbow} aria-hidden="true" />
              {isAgent ? (
                <span className={styles.glyphSlot} data-row-lead aria-hidden="true">
                  <span className={styles.idleDot} />
                </span>
              ) : readOnly ? (
                <span className={styles.glyphButton} data-inert role="img" aria-label={taskStatusName("human", humanStatus)}>
                  <TaskStatusGlyph actor="human" status={humanStatus} size={18} />
                </span>
              ) : (
                <button
                  type="button"
                  className={styles.glyphButton}
                  aria-label={`${taskStatusName("human", humanStatus)}. Mudar status de “${card.name}”`}
                  onClick={(event) => onStatusClick(card, event.currentTarget)}
                >
                  <TaskStatusGlyph actor="human" status={humanStatus} size={18} />
                </button>
              )}
              <TaskKindMark kind={card.kind} size={12} variant="icon" className={styles.kind} />
              <Link
                href={`/${userId}/tarefas/${card.id}`}
                className={styles.name}
                data-closed={isClosedStatus(card.actor, card.status) ? "true" : "false"}
              >
                {card.name}
              </Link>
              <span className={styles.when} data-overdue={cardIsOverdue(card, now) ? "true" : "false"}>
                {when === NO_DATE ? null : when}
              </span>
              {duration ? <span className={styles.duration}>{duration}</span> : null}
              {isAgent ? <AgentStatusIcon status={card.status as AgentTaskStatus} size={16} className={styles.agentStatus} /> : null}
            </div>
            {tree.subtasksOf(card.id).length > 0 ? (
              <SubtaskDrawer
                parent={card}
                tree={tree}
                userId={userId}
                now={now}
                closedIds={closedIds}
                onToggle={onToggle}
                onStatusClick={onStatusClick}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
