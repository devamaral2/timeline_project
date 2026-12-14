/**
 * Fixture das abas da lista de Tarefas (ADR 0047, spec em `.scratch/tarefas-status/README.md`): uma aba por status de
 * pessoa mais "Sem status", cada uma numa ordem própria, e o "quando" do card ("atrasada 1 dia 13/12, 18:00").
 *
 * Aqui a regra é uma implementação de referência em TS, escrita da spec e independente do Kotlin: o `TaskTabsTest`
 * confere o Kotlin contra ela, e o gerador a confere contra o web (`tabsOf`, `cardWhenParts`) e falha se divergirem.
 * As entradas passam pelo schema do contrato, então o DTO novo também é conferido.
 */
import { taskCardSchema } from "../../../packages/contracts/src/schemas";
import { dayKeyOf, formatTime, shiftDayKey, zonedDayStart } from "../../../packages/timeline/src/index";
import { nestSubtasks, oneRowPerSeries } from "../../../apps/web/src/lib/tasks/task-groups";
import { tabsOf as webTabsOf } from "../../../apps/web/src/lib/tasks/task-tabs";
import { cardWhenParts } from "../../../apps/web/src/lib/tasks/card-text";
import { NOW } from "./tasks";
import { PERSONAL_PROJECT } from "./project";

type CardInput = Record<string, unknown> & { id: string; name: string };

function card(input: CardInput) {
  return taskCardSchema.parse({
    actor: "human",
    kind: "common",
    priority: "medium",
    description: "",
    project: PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...input,
  });
}

type Card = ReturnType<typeof card>;

const TABS = ["open", "reserved", "done", "cancelled", "no-status"] as const;
type Tab = (typeof TABS)[number];

function tabOf(item: Card): Tab {
  if (item.status === undefined) return "no-status";
  if (item.status === "reserved") return "reserved";
  if (item.status === "done") return "done";
  if (item.status === "cancel") return "cancelled";
  return "open";
}

function dateOf(item: Card): number | null {
  const instant = item.longRunning ? item.estimatedFinishAt : item.startedAt;
  return instant ? Date.parse(instant) : null;
}

/** Ascendente, sem data no fim; empate fica com a ordem recebida. */
function byDateAscending(items: Card[], value: (item: Card) => number | null): Card[] {
  return items
    .map((item, index) => ({ item, index, at: value(item) }))
    .sort((left, right) => {
      if (left.at === null && right.at === null) return left.index - right.index;
      if (left.at === null) return 1;
      if (right.at === null) return -1;
      return left.at - right.at || left.index - right.index;
    })
    .map(({ item }) => item);
}

function byUpdatedDescending(items: Card[]): Card[] {
  return items
    .map((item, index) => ({ item, index, at: Date.parse(item.updatedAt) }))
    .sort((left, right) => right.at - left.at || left.index - right.index)
    .map(({ item }) => item);
}

function sorted(tab: Tab, items: Card[]): Card[] {
  if (tab === "open") return byDateAscending(items, dateOf);
  if (tab === "no-status") return byDateAscending(items, (item) => (item.startedAt ? Date.parse(item.startedAt) : null));
  return byUpdatedDescending(items);
}

function tabsOf(rows: Card[]) {
  return TABS.map((tab) => {
    const ids = sorted(tab, rows.filter((item) => tabOf(item) === tab)).map((item) => item.id);
    return { tab, ids, count: ids.length };
  });
}

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}

function daysLabel(days: number): string {
  return days === 1 ? "1 dia" : `${days} dias`;
}

/** O "quando" do card: o relativo, a data e a hora ("atrasada 1 dia", "13/12, 18:00"); nada sem data. */
function rowWhen(item: Card, now: Date): { relative: string | null; detail: string | null; overdue: boolean } | null {
  const instantText = item.longRunning ? item.estimatedFinishAt : item.startedAt;
  if (!instantText) return null;
  const instant = new Date(instantText);
  const todayKey = dayKeyOf(now);
  const dayKey = dayKeyOf(instant);
  const diff = daysBetween(todayKey, dayKey);
  const overdue = item.status === "todo" && dayKey < todayKey;
  const dayOnly = instant.getTime() === zonedDayStart(dayKey).getTime();
  const time = dayOnly ? null : formatTime(instant);
  let relative: string | null = null;
  if (diff === 0) relative = "hoje";
  else if (diff > 0) relative = `em ${daysLabel(diff)}`;
  else if (overdue) relative = `atrasada ${daysLabel(-diff)}`;
  const date = `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}`;
  const detail = diff === 0 ? time : [date, time].filter(Boolean).join(", ");
  return { relative: item.longRunning ? (relative ? `prazo ${relative}` : "prazo") : relative, detail, overdue };
}

/** Uma lista na ordem do servidor, embaralhada de propósito: cada aba tem de sair na ordem dela. */
const tracked = [
  card({ id: "done-old", name: "Feita há tempos", status: "done", startedAt: "2026-09-01T12:00:00.000Z", updatedAt: "2026-09-02T12:00:00.000Z" }),
  card({ id: "open-future", name: "Daqui a 12 dias", status: "todo", startedAt: "2026-09-26T13:00:00.000Z" }),
  card({ id: "reserved-old", name: "Reservada antiga", status: "reserved", updatedAt: "2026-09-05T12:00:00.000Z" }),
  card({ id: "open-no-date", name: "Sem data", status: "todo" }),
  card({ id: "cancel-new", name: "Cancelada ontem", status: "cancel", startedAt: "2026-09-10T12:00:00.000Z", updatedAt: "2026-09-13T12:00:00.000Z" }),
  card({ id: "open-overdue", name: "Atrasada", status: "todo", startedAt: "2026-09-13T21:00:00.000Z" }),
  card({ id: "reserved-new", name: "Reservada nova", status: "reserved", updatedAt: "2026-09-12T12:00:00.000Z" }),
  card({ id: "open-today", name: "Hoje à noite", status: "todo", startedAt: "2026-09-14T21:30:00.000Z", estimatedFinishAt: "2026-09-14T22:30:00.000Z" }),
  card({ id: "done-new", name: "Feita ontem", status: "done", startedAt: "2026-09-13T12:00:00.000Z", updatedAt: "2026-09-13T20:00:00.000Z" }),
  card({ id: "open-tomorrow", name: "Amanhã", status: "todo", startedAt: "2026-09-15T12:00:00.000Z" }),
  card({ id: "open-day-only", name: "Dia inteiro", status: "todo", startedAt: zonedDayStart("2026-09-16").toISOString() }),
  card({ id: "open-long", name: "Prazo longo", status: "todo", longRunning: true, startedAt: "2026-09-01T12:00:00.000Z", estimatedFinishAt: "2026-09-20T12:00:00.000Z" }),
  card({ id: "cancel-old", name: "Cancelada antiga", status: "cancel", updatedAt: "2026-09-04T12:00:00.000Z" }),
  card({ id: "sub-of-open", name: "Subtarefa feita", status: "done", parentTaskId: "open-tomorrow", updatedAt: "2026-09-14T09:00:00.000Z" }),
  card({
    id: "series-1",
    name: "Meditar",
    status: "todo",
    startedAt: "2026-09-14T21:00:00.000Z",
    recurrence: { id: "series-a", occurrenceOn: "2026-09-14", detached: false, rule: { frequency: "daily", interval: 1, timeOfDay: "18:00", timeZone: "America/Sao_Paulo", startsOn: "2026-09-01" } },
  }),
  card({
    id: "series-2",
    name: "Meditar",
    status: "todo",
    startedAt: "2026-09-15T21:00:00.000Z",
    recurrence: { id: "series-a", occurrenceOn: "2026-09-15", detached: false, rule: { frequency: "daily", interval: 1, timeOfDay: "18:00", timeZone: "America/Sao_Paulo", startsOn: "2026-09-01" } },
  }),
];

/** A aba Sem status vem de outra rota (`/api/tasks/reference`): por início, a partir de hoje. */
const reference = [
  card({ id: "ref-late", name: "Dormir", kind: "sleep", startedAt: "2026-09-14T22:30:00.000Z", estimatedFinishAt: "2026-09-15T06:30:00.000Z" }),
  card({ id: "ref-early", name: "Caminhada", kind: "training", startedAt: "2026-09-14T15:30:00.000Z", estimatedFinishAt: "2026-09-14T16:30:00.000Z" }),
  card({ id: "ref-tomorrow", name: "Almoço com a Ana", kind: "meal", startedAt: "2026-09-15T15:30:00.000Z" }),
];

const WEB_TAB: Record<Tab, keyof ReturnType<typeof webTabsOf>> = {
  open: "open",
  reserved: "reserved",
  done: "done",
  cancelled: "cancel",
  "no-status": "reference",
};

/** A regra daqui e a do web têm de dar as mesmas abas, na mesma ordem. */
function assertSameAsWeb(roots: Card[]): void {
  const web = webTabsOf(roots as never);
  for (const { tab, ids } of tabsOf(roots)) {
    const webIds = web[WEB_TAB[tab]].map((item) => item.id);
    if (JSON.stringify(webIds) !== JSON.stringify(ids)) {
      throw new Error(`task-tabs: a aba ${tab} diverge do web: ${JSON.stringify(ids)} contra ${JSON.stringify(webIds)}`);
    }
  }
}

/** O "quando" daqui e o do web têm de escrever o mesmo texto. */
function assertWhenSameAsWeb(items: Card[], now: Date): void {
  for (const item of items) {
    const ours = rowWhen(item, now);
    const web = cardWhenParts(item as never, now);
    const oursText = ours ? [ours.relative, ours.detail].filter(Boolean).join(" ") : "";
    const webText = web ? [web.relative, web.absolute].filter(Boolean).join(" ") : "";
    if (oursText !== webText || (ours?.overdue ?? false) !== (web?.overdue ?? false)) {
      throw new Error(`task-tabs: o quando de ${item.id} diverge do web: "${oursText}" contra "${webText}"`);
    }
  }
}

function pipelineOf(trackedCards: Card[], referenceCards: Card[]) {
  const all = [...trackedCards, ...referenceCards];
  const roots = nestSubtasks(oneRowPerSeries(all as never) as never).roots as unknown as Card[];
  assertSameAsWeb(roots);
  return {
    roots: roots.map((item) => item.id),
    tabs: tabsOf(roots),
  };
}

export function taskTabsFixtures(): Record<string, unknown> {
  const now = new Date(NOW);
  assertWhenSameAsWeb([...tracked, ...reference], now);
  return {
    "task-tabs": {
      now: NOW,
      todayKey: dayKeyOf(now),
      tomorrowKey: shiftDayKey(dayKeyOf(now), 1),
      tracked,
      reference,
      ...pipelineOf(tracked, reference),
      /** Sem nenhuma tarefa de referência (servidor sem a rota ou sem tarefa), a aba Sem status fica vazia. */
      withoutReference: pipelineOf(tracked, []),
      whens: [...tracked, ...reference].map((item) => ({ id: item.id, when: rowWhen(item, now) })),
    },
    /** A resposta de `GET /api/tasks/reference`: o mesmo cartão da lista. */
    "task-list-reference": reference,
  };
}
