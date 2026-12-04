"use client";

import type { HumanTaskStatus, TaskKind, TaskPriority } from "@repo/contracts";
import { longDate, relativeDayLabel, shortDate } from "@repo/timeline";
import { Plus } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { AgendaDay } from "@/components/agenda/agenda-day";
import { EXAMPLE_NOW, EXAMPLE_TODAY, type ExampleTask, exampleTasksOn } from "@/components/agenda/agenda-examples";
import { humanStatusNames } from "@/components/tasks/human-status-names";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskPriorityMark, taskPriorityLabels } from "@/components/tasks/task-priority-mark";
import { TaskStatusGlyph } from "@/components/tasks/task-status-glyph";
import { ICON_STROKE_WIDTH, visualForItemType } from "@/components/tasks/task-visuals";
import page from "@/components/ui/page.module.css";
import { tagAccentStyle, tagColorStyle } from "@/lib/tags/tag-color";
import styles from "./prototype.module.css";

// Protótipo descartável: opções de desenho para o card da agenda. Dados de
// exemplo de agenda-examples.ts; nada aqui busca ou grava.

const TASKS = exampleTasksOn(EXAMPLE_TODAY);
const NOW_MIN = 9 * 60 + 35; // 09:35, o relógio ilustrativo da prévia

interface Span {
  startMin: number;
  endMin: number;
}

interface FreeSlot extends Span {
  minutes: number;
}

// Janelas livres plausíveis entre as tarefas do dia de exemplo.
const FREE_SLOTS: FreeSlot[] = [
  { startMin: 10 * 60 + 30, endMin: 12 * 60 + 30, minutes: 120 },
  { startMin: 14 * 60 + 20, endMin: 18 * 60, minutes: 220 },
];

function spanOf(task: ExampleTask): Span | null {
  const match = task.time.match(/(\d{1,2}):(\d{2})\s*—\s*(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return {
    startMin: Number(match[1]) * 60 + Number(match[2]),
    endMin: Number(match[3]) * 60 + Number(match[4]),
  };
}

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function statusOf(task: ExampleTask): HumanTaskStatus | null {
  if (task.missed) return "missed";
  return (task.tracking?.status ?? null) as HumanTaskStatus | null;
}

function positionOf(span: Span): "past" | "running" | "upcoming" {
  if (span.endMin <= NOW_MIN) return "past";
  if (span.startMin <= NOW_MIN) return "running";
  return "upcoming";
}

type Item =
  | { kind: "task"; task: ExampleTask; span: Span }
  | { kind: "free"; slot: FreeSlot; span: Span };

function items(): Item[] {
  const rows: Item[] = [
    ...TASKS.flatMap((task) => {
      const span = spanOf(task);
      return span ? [{ kind: "task" as const, task, span }] : [];
    }),
    ...FREE_SLOTS.map((slot) => ({ kind: "free" as const, slot, span: slot })),
  ];
  return rows.sort((a, b) => a.span.startMin - b.span.startMin);
}

const ALL_ITEMS = items();
const TASK_COUNT = TASKS.length;

function DayHeading() {
  return (
    <div className={styles.dayHeading}>
      <h2>
        {relativeDayLabel(EXAMPLE_TODAY, EXAMPLE_TODAY)}
        <span>{shortDate(EXAMPLE_TODAY).toLowerCase()}</span>
      </h2>
      <span>
        {TASK_COUNT} {TASK_COUNT === 1 ? "tarefa" : "tarefas"}
      </span>
    </div>
  );
}

function tagsOf(task: ExampleTask): string[] {
  return [...(task.tag ? [task.tag] : []), ...(task.tags ?? [])];
}

function TaskName({ task }: { task: ExampleTask }) {
  return task.href ? <Link href={task.href}>{task.name}</Link> : <span>{task.name}</span>;
}

/* ------------------------------------------------------------------ */
/* Variante atual: o livro-razão de verdade (AgendaDay sem usuário).     */
/* ------------------------------------------------------------------ */

function VariantAtual() {
  return (
    <AgendaDay
      dayKey={EXAMPLE_TODAY}
      now={EXAMPLE_NOW}
      trackings={{}}
      missedTasks={{}}
      onSelectTask={() => {}}
      todayKey={EXAMPLE_TODAY}
      showFreeTime={false}
    />
  );
}

/* ------------------------------------------------------------------ */
/* A — Espinha: coluna de horas, trilho com o status e texto à direita. */
/* ------------------------------------------------------------------ */

function VariantEspinha() {
  return (
    <>
      <DayHeading />
      <ol className={styles.spine}>
        {ALL_ITEMS.map((item) => {
          const position = positionOf(item.span);
          if (item.kind === "free") {
            return (
              <li key={`free-${item.slot.startMin}`} className={styles.spineItem} data-kind="free">
                <span className={styles.spineTime}>
                  <strong>{hhmm(item.slot.startMin)}</strong>
                  <small>{hhmm(item.slot.endMin)}</small>
                </span>
                <span className={styles.spineRail} aria-hidden>
                  <i className={styles.spineNode} data-free />
                </span>
                <div className={styles.spineBody}>
                  <strong className={styles.spineTitle}>Tempo livre</strong>
                  <span className={styles.spineMeta}>
                    {item.slot.minutes} min sem tarefa marcada
                  </span>
                </div>
                <span className={styles.spineDuration}>{item.slot.minutes} min</span>
              </li>
            );
          }
          const { task, span } = item;
          const { Icon, label } = visualForItemType(task.type);
          const status = statusOf(task);
          return (
            <li key={task.name} className={styles.spineItem} data-position={position} data-missed={task.missed || undefined}>
              <span className={styles.spineTime}>
                <strong>{hhmm(span.startMin)}</strong>
                <small>{hhmm(span.endMin)}</small>
              </span>
              <span className={styles.spineRail} aria-hidden>
                <i className={styles.spineNode} data-status={status ?? "reference"} />
              </span>
              <div className={styles.spineBody}>
                <strong className={styles.spineTitle}>
                  <Icon strokeWidth={ICON_STROKE_WIDTH} aria-label={label} />
                  <TaskName task={task} />
                </strong>
                <span className={styles.spineMeta}>
                  <TaskKindMark kind={task.type as TaskKind} size={12} />
                  <span>{label}</span>
                  {status ? <span>{humanStatusNames[status]}</span> : <span>Só agenda</span>}
                  {tagsOf(task).map((tag) => (
                    <span key={tag} className={styles.tag} style={tagAccentStyle(tag)}>
                      #{tag}
                    </span>
                  ))}
                </span>
              </div>
              <span className={styles.spineDuration}>
                {position === "running" ? <em>agora</em> : null}
                {task.duration}
              </span>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* B — Blocos: coluna do dia proporcional à duração, com linha do agora. */
/* ------------------------------------------------------------------ */

const PX_PER_HOUR = 52;
const DAY_START_MIN = 6 * 60;
const DAY_END_MIN = 18 * 60;
const TRACK_HEIGHT = ((DAY_END_MIN - DAY_START_MIN) / 60) * PX_PER_HOUR;
const NOW_TOP = ((NOW_MIN - DAY_START_MIN) / 60) * PX_PER_HOUR;
const HOURS = Array.from({ length: (DAY_END_MIN - DAY_START_MIN) / 60 + 1 }, (_, i) => DAY_START_MIN + i * 60);

function VariantBlocos() {
  return (
    <>
      <DayHeading />
      <div className={styles.daycol}>
        <div className={styles.hourRail} aria-hidden>
          {HOURS.map((min) => (
            <span key={min} style={{ top: ((min - DAY_START_MIN) / 60) * PX_PER_HOUR }}>
              {hhmm(min)}
            </span>
          ))}
        </div>
        <div className={styles.track} style={{ height: TRACK_HEIGHT }}>
          {HOURS.map((min) => (
            <i key={min} className={styles.hourLine} style={{ top: ((min - DAY_START_MIN) / 60) * PX_PER_HOUR }} />
          ))}
          {ALL_ITEMS.map((item) => {
            const top = ((item.span.startMin - DAY_START_MIN) / 60) * PX_PER_HOUR;
            const height = ((item.span.endMin - item.span.startMin) / 60) * PX_PER_HOUR;
            if (item.kind === "free") {
              return (
                <div key={`free-${item.slot.startMin}`} className={styles.block} data-kind="free" style={{ top, height }}>
                  <span className={styles.blockTitle}>Livre</span>
                  <span className={styles.blockMeta}>
                    {hhmm(item.slot.startMin)} — {hhmm(item.slot.endMin)} · {item.slot.minutes} min
                  </span>
                </div>
              );
            }
            const { task, span } = item;
            const { Icon, label } = visualForItemType(task.type);
            const status = statusOf(task);
            const position = positionOf(span);
            const rich = height >= 64;
            return (
              <Link
                key={task.name}
                href={task.href ?? "#"}
                className={styles.block}
                data-position={position}
                data-missed={task.missed || undefined}
                data-status={status ?? "reference"}
                style={{ top, height } as CSSProperties}
                aria-label={`${task.name}, ${task.time}`}
              >
                <span className={styles.blockHead}>
                  <Icon strokeWidth={ICON_STROKE_WIDTH} aria-label={label} />
                  <span className={styles.blockTitle}>{task.name}</span>
                  {position === "running" ? <em className={styles.nowBadge}>agora</em> : null}
                </span>
                {rich ? (
                  <span className={styles.blockMeta}>
                    {hhmm(span.startMin)} — {hhmm(span.endMin)} · {task.duration}
                    {status ? ` · ${humanStatusNames[status]}` : ""}
                  </span>
                ) : null}
              </Link>
            );
          })}
          <div className={styles.nowLine} style={{ top: NOW_TOP }}>
            <span>09:35</span>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* C — Cartões: cada tarefa num cartão com glifo de status e meta.       */
/* ------------------------------------------------------------------ */

function VariantCartoes() {
  return (
    <>
      <DayHeading />
      <ul className={styles.cards}>
        {ALL_ITEMS.map((item) => {
          if (item.kind === "free") {
            return (
              <li key={`free-${item.slot.startMin}`} className={styles.card} data-kind="free">
                <span className={styles.cardGlyph} data-free aria-hidden>
                  <Plus />
                </span>
                <div className={styles.cardBody}>
                  <strong className={styles.cardTitle}>Tempo livre</strong>
                  <span className={styles.cardMeta}>
                    {hhmm(item.slot.startMin)} — {hhmm(item.slot.endMin)}
                  </span>
                </div>
                <span className={styles.cardAside}>
                  <strong className={styles.cardDuration}>{item.slot.minutes} min</strong>
                </span>
              </li>
            );
          }
          const { task, span } = item;
          const status = statusOf(task);
          const position = positionOf(span);
          const priority = task.tracking?.priority as TaskPriority | undefined;
          return (
            <li
              key={task.name}
              className={styles.card}
              data-position={position}
              data-missed={task.missed || undefined}
            >
              <span className={styles.cardGlyph} data-status={status ?? "reference"}>
                <TaskStatusGlyph actor="human" status={status} size={22} />
              </span>
              <div className={styles.cardBody}>
                <div className={styles.cardHead}>
                  <strong className={styles.cardTitle}>
                    <TaskName task={task} />
                  </strong>
                  <span className={styles.cardWhen}>
                    {hhmm(span.startMin)} — {hhmm(span.endMin)}
                  </span>
                </div>
                <span className={styles.cardMeta}>
                  <TaskKindMark kind={task.type as TaskKind} size={13} />
                  <span>{visualForItemType(task.type).label}</span>
                  {status && task.tracking ? <span>{humanStatusNames[status]}</span> : null}
                  {tagsOf(task).map((tag) => (
                    <span key={tag} className={styles.tagChip} style={tagColorStyle(tag)}>
                      #{tag}
                    </span>
                  ))}
                  {priority ? (
                    <span title={taskPriorityLabels[priority]}>
                      <TaskPriorityMark priority={priority} />
                    </span>
                  ) : null}
                </span>
              </div>
              <span className={styles.cardAside}>
                <strong className={styles.cardDuration}>{task.duration}</strong>
                {task.missed ? <small className={styles.cardFlag}>Não realizado</small> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* D — Densa: uma linha por tarefa, tudo inline, sem cromo de cartão.    */
/* ------------------------------------------------------------------ */

function VariantDensa() {
  return (
    <>
      <DayHeading />
      <ol className={styles.dense}>
        {ALL_ITEMS.map((item) => {
          if (item.kind === "free") {
            return (
              <li key={`free-${item.slot.startMin}`} className={styles.denseRow} data-kind="free">
                <span className={styles.denseTime}>{hhmm(item.slot.startMin)}</span>
                <Plus className={styles.denseIcon} strokeWidth={ICON_STROKE_WIDTH} aria-hidden />
                <span className={styles.denseTitle}>Tempo livre</span>
                <span className={styles.denseMeta}>
                  {hhmm(item.slot.startMin)} — {hhmm(item.slot.endMin)}
                </span>
                <span className={styles.denseDuration}>{item.slot.minutes} min</span>
              </li>
            );
          }
          const { task, span } = item;
          const { Icon, label } = visualForItemType(task.type);
          const status = statusOf(task);
          const position = positionOf(span);
          return (
            <li
              key={task.name}
              className={styles.denseRow}
              data-position={position}
              data-missed={task.missed || undefined}
            >
              <span className={styles.denseTime}>{hhmm(span.startMin)}</span>
              <Icon className={styles.denseIcon} strokeWidth={ICON_STROKE_WIDTH} aria-label={label} />
              <span className={styles.denseTitle}>
                <TaskName task={task} />
              </span>
              <span className={styles.denseMeta}>
                {status ? humanStatusNames[status] : "Só agenda"}
                {tagsOf(task).map((tag) => (
                  <span key={tag} style={tagAccentStyle(tag)}>
                    #{tag}
                  </span>
                ))}
              </span>
              <span className={styles.denseDuration}>{task.duration}</span>
            </li>
          );
        })}
      </ol>
    </>
  );
}

export type AgendaCardVariant = "atual" | "espinha" | "blocos" | "cartoes" | "densa";

export function AgendaCardPrototype({ variant }: { variant: AgendaCardVariant }) {
  return (
    <main id="conteudo" className={page.frame}>
      <section className={`${page.lead} ${styles.lead}`} aria-label="O dia em foco">
        <div className={styles.dateRow}>
          <h1 className={page.eyebrow}>{longDate(EXAMPLE_TODAY)}</h1>
        </div>
      </section>
      <section className={page.body} aria-label="Opções de card da agenda">
        {variant === "atual" ? <VariantAtual /> : null}
        {variant === "espinha" ? <VariantEspinha /> : null}
        {variant === "blocos" ? <VariantBlocos /> : null}
        {variant === "cartoes" ? <VariantCartoes /> : null}
        {variant === "densa" ? <VariantDensa /> : null}
        <p className={styles.note}>Protótipo · dados de exemplo · relógio ilustrativo às 09:35</p>
      </section>
    </main>
  );
}
