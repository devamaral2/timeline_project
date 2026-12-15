import type { TaskCardDto } from "@repo/contracts";
import { formatTime, mediumDate, relativeDayLabel, shortDate } from "@repo/timeline";
import type { CSSProperties } from "react";
import type { FreeWindow } from "@/components/hub/hub-open";
import { SwipeRow } from "@/components/threads/SwipeRow";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { vtName } from "@/lib/motion/view-transition";
import { useReadOnly } from "@/lib/session/read-only-store";
import { cardDurationLabel } from "@/lib/tasks/card-text";
import { type TaskSwipeAction, taskSwipe } from "@/lib/tasks/task-swipe";
import styles from "./agenda.module.css";
import { type AgendaRowPosition, agendaCardPosition } from "./agenda-data";
import { EXAMPLE_TODAY, type ExampleTask, type ExampleTrackedTask, exampleTasksOn } from "./agenda-examples";
import { AgendaRow } from "./agenda-row";
import { spanForExample, timingForExample } from "./agenda-timing";
import { type FreeSlot, freeTimeSlots, freeWindowGrade, MIN_FREE_WINDOW_MINUTES } from "./free-time";

/** Horas e minutos em destaque na serifa, com a unidade pequena ao lado. */
function DurationFigure({ minutes }: { minutes: number }) {
  return (
    <>
      {minutes >= 60 ? <><strong>{Math.floor(minutes / 60)}</strong><small>h</small></> : null}
      {minutes % 60 > 0 ? <><strong>{minutes % 60}</strong><small>min</small></> : null}
    </>
  );
}

/** Tarefas e tempo livre na ordem do relógio; o tempo livre nunca vem da API. */
type AgendaEntry =
  | { kind: "task"; task: ExampleTask; index: number; startMs: number }
  | { kind: "free"; slot: FreeSlot };

/** O tempo livre que sobra entre as tarefas da janela; ele nunca vem da API. */
function agendaRowsOf(tasks: readonly ExampleTask[], dayKey: string, showFreeTime: boolean): AgendaEntry[] {
  const spans = tasks.map((task) => spanForExample(task, dayKey));
  const freeSlots = showFreeTime ? freeTimeSlots(spans, dayKey).filter((slot) => slot.minutes >= MIN_FREE_WINDOW_MINUTES) : [];
  const rows: AgendaEntry[] = [
    ...tasks.map((task, index): AgendaEntry => ({ kind: "task", task, index, startMs: spans[index].startMs })),
    ...freeSlots.map((slot): AgendaEntry => ({ kind: "free", slot })),
  ];
  const startOf = (row: AgendaEntry) => row.kind === "task" ? row.startMs : row.slot.startMs;
  return rows.sort((left, right) => startOf(left) - startOf(right));
}

/** Uma janela livre: uma linha tracejada que, ao toque, leva a janela ao chat do Hermes. */
function FreeTimeRow({ slot, dayKey, now, onPlan }: { slot: FreeSlot; dayKey: string; now: number; onPlan?: (window: FreeWindow) => void }) {
  const start = formatTime(new Date(slot.startMs).toISOString());
  const end = slot.endsAtMidnight ? "24:00" : formatTime(new Date(slot.endMs).toISOString());
  const position: AgendaRowPosition = now >= slot.endMs ? "past" : now >= slot.startMs ? "running" : "upcoming";
  const grade = freeWindowGrade(slot.minutes);
  return (
    <li style={{ "--vt": vtName("agenda", `${dayKey}-livre-${slot.startMs}`) } as CSSProperties}>
      <button
        type="button" className={styles.freeRow} data-free-time data-time-position={position}
        style={{ "--free-low": `${grade.low}%`, "--free-high": `${grade.high}%` } as CSSProperties}
        aria-label={`Planejar com o agente a janela livre das ${start} às ${end}`}
        onClick={() => onPlan?.({ dayKey, startMs: slot.startMs, endMs: slot.endMs, minutes: slot.minutes, endsAtMidnight: slot.endsAtMidnight })}
      >
        <span className={styles.freeTime} aria-hidden>
          <strong>{start}</strong>
          <span>{end}</span>
        </span>
        <span className={styles.freeDivider} aria-hidden />
        <span className={styles.freeText}>
          <strong>{slot.endsAtMidnight ? "Livre até o fim do dia" : "Livre"}</strong>
          <span>Janela livre · planejar com o agente</span>
        </span>
        <span className={styles.freeFigure} title={`Tempo livre: ${slot.minutes} min`}><DurationFigure minutes={slot.minutes} /></span>
      </button>
    </li>
  );
}

export function AgendaDay({ dayKey, now, trackings, missedTasks, onSelectTask, onPlanFreeWindow, onSwipe, onSwipeChange, onSwipeLeave, swipeKeyOf = (id: string) => id, tasks: suppliedTasks, userId, todayKey = EXAMPLE_TODAY, hideWhenEmpty = false, showHeading = true, showFreeTime = true, loading = false, selected = false, freshIds }: {
  dayKey: string;
  now: number;
  trackings: Record<string, ExampleTrackedTask>;
  missedTasks: Record<string, boolean>;
  onSelectTask: (selected: { task: ExampleTask; dayKey: string }) => void;
  onPlanFreeWindow?: (window: FreeWindow) => void;
  /** O gesto escolhido numa tarefa de pessoa (Feito, Reservar, Cancelar, Em aberto); a tela grava o status. */
  /** Os três momentos do gesto (`SwipeRow`): ao soltar (a tela grava), quando a linha mostra o status novo e quando ela termina. */
  /** O gesto de uma linha; `dayKey` e o dia dela (a tarefa que passa da meia-noite tem uma linha em cada dia, cada uma com o seu gesto). */
  onSwipe?: (card: TaskCardDto, action: TaskSwipeAction, dayKey: string) => void;
  onSwipeChange?: (card: TaskCardDto, action: TaskSwipeAction, dayKey: string) => void;
  onSwipeLeave?: (card: TaskCardDto, action: TaskSwipeAction, dayKey: string) => void;
  /** Sobe quando um gesto não gravou: as linhas se refazem e a que ficou fechada volta. */
  /** A chave da linha: leva quantas vezes o gesto dela falhou, para só ela voltar ao lugar. */
  swipeKeyOf?: (id: string) => string;
  tasks?: ExampleTask[];
  userId?: string;
  todayKey?: string;
  hideWhenEmpty?: boolean;
  showHeading?: boolean;
  showFreeTime?: boolean;
  /** O dia ainda não chegou da API: linhas-fantasma no lugar do "dia livre". */
  loading?: boolean;
  /** O dia em foco: só as linhas dele deslizam quando a lista muda. */
  selected?: boolean;
  /** Tarefas que acabaram de aparecer numa recarga; a linha deles chega com o banho. */
  freshIds?: ReadonlySet<string>;
}) {
  const readOnly = useReadOnly();
  const tasks = suppliedTasks ?? exampleTasksOn(dayKey);
  if (hideWhenEmpty && tasks.length === 0) return null;
  const rows = agendaRowsOf(tasks, dayKey, showFreeTime);

  return (
    <section className={styles.dayGroup} data-agenda-day={dayKey} data-selected={selected || undefined} aria-label={mediumDate(dayKey)}>
      {showHeading ? <div className={styles.dayHeading}>
        <h2>{relativeDayLabel(dayKey, todayKey)}<span>{shortDate(dayKey).toLowerCase()}</span></h2>
        <span>{tasks.length} {tasks.length === 1 ? "tarefa" : "tarefas"}</span>
      </div> : null}
      {tasks.length === 0 && loading ? <ListSkeleton /> : tasks.length === 0 ? <div className={styles.freeDay}><p>Um dia livre, do seu jeito.</p><span>Sua agenda está aberta para o que faz bem a você.</span></div> : (
        <ol className={styles.list}>
          {rows.map((row) => {
            if (row.kind === "free") return <FreeTimeRow key={`free-${row.slot.startMs}`} slot={row.slot} dayKey={dayKey} now={now} onPlan={onPlanFreeWindow} />;
            const { task, index } = row;
            const timing = timingForExample(task, dayKey, now);
            const missed = missedTasks[`${dayKey}:${task.id ?? task.name}`] ?? task.missed ?? false;
            const [start, end] = task.time.split(" — ");

            if (userId && task.card) {
              const card = task.card;
              // Os gestos são os da tarefa Em aberto; a sessão somente leitura não desliza.
              const swipe = readOnly || !onSwipe ? null : taskSwipe(card, "agenda");
              return (
                <SwipeRow
                  key={swipeKeyOf(card.id)}
                  variant="task"
                  toRight={swipe?.toRight ?? null}
                  toRightSecond={swipe?.toRightSecond ?? null}
                  toLeft={swipe?.toLeft ?? null}
                  onCommit={(action) => onSwipe?.(card, action, dayKey)}
                  onChange={(action) => onSwipeChange?.(card, action, dayKey)}
                  onLeave={(action) => onSwipeLeave?.(card, action, dayKey)}
                  data-fresh={(task.id && freshIds?.has(task.id)) || undefined}
                  style={{ "--vt": vtName("agenda", `${dayKey}-${card.id}`) } as CSSProperties}
                >
                  <AgendaRow
                    title={card.name}
                    start={start ?? formatTime(card.startedAt ?? new Date(now).toISOString())}
                    end={end ?? null}
                    duration={cardDurationLabel(card)}
                    kind={card.kind}
                    status={card.status ?? null}
                    priority={card.priority}
                    project={card.project}
                    position={agendaCardPosition(card, now)}
                    href={`/${userId}/tarefas/${card.id}`}
                    missed={missed}
                    tags={card.tags}
                  />
                </SwipeRow>
              );
            }

            const tracking = task.tracking ? trackings[task.tracking.id] ?? task.tracking : undefined;
            return (
              <li key={task.id ?? `${task.name}-${index}`} data-fresh={(task.id && freshIds?.has(task.id)) || undefined} style={{ "--vt": vtName("agenda", `${dayKey}-${task.id ?? index}`) } as CSSProperties}>
                <AgendaRow
                  title={task.name}
                  start={start ?? ""}
                  end={end ?? null}
                  duration={task.duration || null}
                  kind={task.type as TaskCardDto["kind"]}
                  status={tracking?.status ?? null}
                  priority={tracking?.priority}
                  position={timing.position as AgendaRowPosition}
                  href={task.href}
                  onOpen={task.href ? undefined : () => onSelectTask({ task, dayKey })}
                  missed={missed}
                  tags={task.tags ?? (task.tag ? [task.tag] : undefined)}
                />
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
