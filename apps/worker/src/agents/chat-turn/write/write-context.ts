import { FREE_TEXT_ARTIFACT_TYPES } from "@repo/contracts/artifact-types";
import { WEEKDAYS } from "@repo/domain";
import type { CustomField } from "@repo/contracts";
import { artifacts, recurrences, SqliteCustomTypeRepository, SqliteProjectQuery, tasks } from "@repo/domain/persistence";
import { c, type Db, rowDecoder, sql } from "@repo/sqlite";
import { dayKeyOf } from "@repo/timeline";
import { isoNow } from "../time";

/**
 * O que o agente de escrita ve do que ja existe: a lista curta que o pipeline antigo montava (`SqliteCandidateQuery`) e
 * que agora entra no prompt do turno. So o que o agente precisa para reconhecer "a reuniao de hoje" ou "o aluguel": nunca
 * o conteudo inteiro. O que ficar de fora ele ainda acha por `list_tasks` e `list_artifacts`.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** America/Sao_Paulo, UTC-03:00 sem horario de verao desde 2019 (o mesmo fuso do resto do produto). */
const LOCAL_OFFSET = "-03:00";
const TEXT_PREVIEW_CHARS = 120;

export const WRITE_CONTEXT_LIMITS = { scheduled: 20, tracked: 20, artifacts: 15, series: 15 } as const;

export interface TaskCandidate {
  id: string;
  name: string;
  kind: string;
  /** Presente na tarefa acompanhada; ausente na que so marca um horario. */
  status?: string;
  startedAt?: string;
  estimatedFinishAt?: string;
}

export interface ArtifactCandidate {
  id: string;
  name: string;
  artifactType: string;
  /** Inicio do texto do artefato. */
  text?: string;
}

/** Uma serie, no vocabulario da ferramenta (`frequency`, `weekdays` `sun`..`sat`...): o modelo a edita com os mesmos nomes. */
export interface SeriesCandidate {
  id: string;
  name: string;
  frequency: string;
  interval: number;
  weekdays?: string[];
  monthDay?: number;
  month?: number;
  timeOfDay: string;
  durationMinutes?: number;
  startsOn: string;
  endsOn?: string;
}

/** Um tipo de artefato da pessoa: o que `save_custom_record` precisa para gravar um registro nele. */
export interface CustomTypeCandidate {
  id: string;
  name: string;
  fields: CustomField[];
}

export interface WriteContext {
  types: CustomTypeCandidate[];
  projects: string[];
  tasks: TaskCandidate[];
  artifacts: ArtifactCandidate[];
  series: SeriesCandidate[];
  /** Algum dos registros listados e `tool`: quem puser a lista no prompt marca a execucao (ADR 0082). */
  fromOutside: boolean;
}

const taskRow = rowDecoder({
  id: tasks.columns.id,
  name: tasks.columns.name,
  kind: tasks.columns.kind,
  status: tasks.columns.status,
  startedAt: tasks.columns.startedAt,
  estimatedFinishAt: tasks.columns.estimatedFinishAt,
  origin: tasks.columns.origin,
});
const seriesRow = rowDecoder({
  id: recurrences.columns.id,
  freq: recurrences.columns.freq,
  intervalCount: recurrences.columns.intervalCount,
  byWeekday: recurrences.columns.byWeekday,
  byMonthDay: recurrences.columns.byMonthDay,
  byMonth: recurrences.columns.byMonth,
  timeOfDay: recurrences.columns.timeOfDay,
  durationMinutes: recurrences.columns.durationMinutes,
  startsOn: recurrences.columns.startsOn,
  endsOn: recurrences.columns.endsOn,
  origin: recurrences.columns.origin,
  name: c.text.nullable(),
});
const artifactRow = rowDecoder({
  id: artifacts.columns.id,
  name: artifacts.columns.name,
  type: artifacts.columns.type,
  origin: artifacts.columns.origin,
  preview: c.text,
});

/** Uma lista de candidatos e se algum dos registros dela e `tool`. */
interface Candidates<T> {
  items: T[];
  fromOutside: boolean;
}

/** Na hora local do produto, como o agente devolve (em UTC ele erra a conta de "as 21h"). */
const local = (instant: Date | null): string | undefined => (instant === null ? undefined : isoNow(instant));

async function taskCandidates(database: Db, userId: string, now: Date): Promise<Candidates<TaskCandidate>> {
  const today = dayKeyOf(now);
  const dayStart = (offsetDays: number) =>
    new Date(`${dayKeyOf(new Date(new Date(`${today}T00:00:00${LOCAL_OFFSET}`).getTime() + offsetDays * DAY_MS))}T00:00:00${LOCAL_OFFSET}`);
  const columns = sql.raw('id, name, kind, status, started_at AS "startedAt", estimated_finish_at AS "estimatedFinishAt", origin');
  // `tasks_user_live_idx`: as tarefas vivas de pessoa do usuario.
  const live = sql`user_id = ${userId} AND deleted_at IS NULL`;
  const [scheduled, tracked] = await Promise.all([
    database.all(
      sql`
        SELECT ${columns} FROM tasks
        WHERE ${live} AND NOT long_running AND started_at < ${dayStart(2)}
          AND COALESCE(estimated_finish_at, started_at) >= ${dayStart(-1)}
        ORDER BY started_at LIMIT ${WRITE_CONTEXT_LIMITS.scheduled}`,
      taskRow,
    ),
    database.all(
      sql`
        SELECT ${columns} FROM tasks
        WHERE ${live} AND status IN ('todo', 'reserved')
        ORDER BY updated_at DESC LIMIT ${WRITE_CONTEXT_LIMITS.tracked}`,
      taskRow,
    ),
  ]);
  const byId = new Map<string, TaskCandidate>();
  for (const row of [...scheduled, ...tracked]) {
    const id = row.id.trim();
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      name: row.name,
      kind: row.kind,
      ...(row.status ? { status: row.status } : {}),
      ...(row.startedAt ? { startedAt: local(row.startedAt) } : {}),
      ...(row.estimatedFinishAt ? { estimatedFinishAt: local(row.estimatedFinishAt) } : {}),
    });
  }
  return { items: [...byId.values()], fromOutside: [...scheduled, ...tracked].some((row) => row.origin === "tool") };
}

/** Os dias da semana de uma mascara (bit 0 = domingo), com os nomes que a ferramenta `apply_changes` aceita. */
export function weekdaysOfMask(mask: number): string[] {
  return WEEKDAYS.filter((_, index) => (mask & (1 << index)) !== 0);
}

async function seriesCandidates(database: Db, userId: string): Promise<Candidates<SeriesCandidate>> {
  const rows = await database.all(
    sql`
      SELECT id, freq, interval_count AS "intervalCount", byweekday AS "byWeekday", bymonthday AS "byMonthDay",
        bymonth AS "byMonth", time_of_day AS "timeOfDay", duration_minutes AS "durationMinutes",
        starts_on AS "startsOn", ends_on AS "endsOn", origin, template->>'name' AS name
      FROM recurrences WHERE user_id = ${userId} ORDER BY updated_at DESC LIMIT ${WRITE_CONTEXT_LIMITS.series}`,
    seriesRow,
  );
  const items = rows.map((row) => ({
    id: row.id.trim(),
    name: row.name ?? "",
    frequency: row.freq,
    interval: row.intervalCount,
    ...(row.byWeekday ? { weekdays: weekdaysOfMask(row.byWeekday) } : {}),
    ...(row.byMonthDay ? { monthDay: row.byMonthDay } : {}),
    ...(row.byMonth ? { month: row.byMonth } : {}),
    timeOfDay: row.timeOfDay.slice(0, 5),
    ...(row.durationMinutes ? { durationMinutes: row.durationMinutes } : {}),
    startsOn: row.startsOn,
    ...(row.endsOn ? { endsOn: row.endsOn } : {}),
  }));
  return { items, fromOutside: rows.some((row) => row.origin === "tool") };
}

/** So o conteudo do usuario: os arquivos do agente, os exercicios globais e as copias feitas para uma tarefa ficam de fora. */
async function artifactCandidates(database: Db, userId: string): Promise<Candidates<ArtifactCandidate>> {
  const rows = await database.all(
    sql`
      SELECT id, name, type, origin, substr(COALESCE(data->>'body', data->>'description', ''), 1, ${TEXT_PREVIEW_CHARS}) AS preview
      FROM artifacts
      WHERE user_id = ${userId} AND deleted_at IS NULL AND NOT derived AND type IN (${sql.list([...FREE_TEXT_ARTIFACT_TYPES, "food", "sleep", "training"])})
      ORDER BY updated_at DESC, id DESC LIMIT ${WRITE_CONTEXT_LIMITS.artifacts}`,
    artifactRow,
  );
  const items = rows.map((row) => ({ id: row.id.trim(), name: row.name, artifactType: row.type, ...(row.preview ? { text: row.preview } : {}) }));
  return { items, fromOutside: rows.some((row) => row.origin === "tool") };
}

/** O contexto do pedido de escrita: os projetos da pessoa e o que ja existe (tarefas de ontem a amanha, acompanhadas, artefatos, series). */
export async function loadWriteContext(input: { database: Db; userId: string; now: Date }): Promise<WriteContext> {
  const { database, userId, now } = input;
  const [projects, taskList, artifactList, seriesList, types] = await Promise.all([
    new SqliteProjectQuery(database).list(userId),
    taskCandidates(database, userId, now),
    artifactCandidates(database, userId),
    seriesCandidates(database, userId),
    new SqliteCustomTypeRepository(database).listByUserId(userId),
  ]);
  return {
    types: types.map(({ id, name, fields }) => ({ id, name, fields })),
    projects: projects.map((project) => project.name),
    tasks: taskList.items,
    artifacts: artifactList.items,
    series: seriesList.items,
    fromOutside: taskList.fromOutside || artifactList.fromOutside || seriesList.fromOutside,
  };
}
