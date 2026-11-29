/**
 * O `css-stub` vem primeiro: `task-facets` importa `task-priority-mark`, que importa um módulo CSS que o Node não lê.
 */
import "../css-stub";
/**
 * Fixtures da gaveta de filtros (as facetas): as saídas das funções puras do web que a lista de Tarefas, a Agenda e a
 * lista de Artefatos usam (`toggleFacet`, `facetSelectionCount`, `filterByFacets`, `facetViews`, `taskFacetDefs`,
 * `taskStatusFacetValue`, `artifactFacetDefs`). O Kotlin lê os mesmos itens e confere cada ficha, cada vazio e cada
 * lista que passa. Os casos cobrem a ordem das fichas (fixa, por uso, no empate pelo nome), a ficha vazia, a escolha que
 * já não aparece na lista, "uma ou outra" dentro da faceta e "uma e outra" entre facetas, o status que pessoa e agente
 * dividem ("Cancelado"), os valores de "Quando" em volta da meia-noite e do domingo no fuso da timeline, e os de
 * "Atualizado" em volta do mês.
 */
import { artifactSchema, taskCardSchema } from "../../../packages/contracts/src/schemas";
import { artifactFacetDefs } from "../../../apps/web/src/lib/artifacts/artifact-facets";
import { type FacetDef, type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "../../../apps/web/src/lib/filters/facets";
import { AGENDA_HIDDEN_KINDS, taskFacetDefs, taskStatusFacetValue } from "../../../apps/web/src/lib/tasks/task-facets";
import { agentStatusNames } from "../../../apps/web/src/components/tasks/agent-status-names";
import { humanStatusNames, REFERENCE_STATUS_NAME } from "../../../apps/web/src/components/tasks/human-status-names";
import { ACAI_PROJECT, AGENT_SKILLS_PROJECT, PERSONAL_PROJECT, TIMELINE_PROJECT } from "./project";

// --- O motor, sobre itens genéricos --------------------------------------------------------------------------------

interface EngineItem {
  id: string;
  values: Record<string, string[]>;
}

/** As definições do motor: o valor e o nome da ficha vêm dos próprios itens, para o Kotlin montá-las do JSON. */
const engineDefinitions = [
  { id: "color", label: "Cor", labels: { r: "Vermelho", g: "Verde", b: "Azul" }, order: ["g", "r"] },
  { id: "tag", label: "Tag", labels: {} as Record<string, string>, prefix: "#" },
  { id: "size", label: "Tamanho", labels: { s: "Pequeno", m: "Médio", l: "Grande" }, order: ["s", "m", "l"] },
  { id: "free", label: "Livre", labels: {} as Record<string, string> },
];

const engineItems: EngineItem[] = [
  { id: "i1", values: { color: ["r"], tag: ["casa", "áurea"], size: ["s"], free: ["x"] } },
  { id: "i2", values: { color: ["g"], tag: ["casa"], size: ["m"], free: ["x", "y"] } },
  { id: "i3", values: { color: ["g", "b"], tag: ["Casa", "zeta"], size: ["l"], free: [] } },
  { id: "i4", values: { color: ["b"], tag: ["abc"], size: ["s"], free: ["y"] } },
  { id: "i5", values: { color: ["r"], tag: ["ágata", "casa"], size: ["s"], free: ["z"] } },
  { id: "i6", values: { color: ["u"], tag: [], size: ["xl"], free: ["z"] } },
];

function engineDefs(): FacetDef<EngineItem>[] {
  return engineDefinitions.map((definition) => ({
    id: definition.id,
    label: definition.label,
    valuesOf: (item) => item.values[definition.id] ?? [],
    labelOf: (value) => ("prefix" in definition ? `${definition.prefix}${value}` : (definition.labels[value] ?? value)),
    order: "order" in definition ? definition.order : undefined,
  }));
}

const engineSelections: FacetSelection[] = [
  {},
  { color: ["r"] },
  { color: ["r", "g"] },
  { color: ["r"], size: ["s"] },
  { color: ["b"], tag: ["casa"] },
  { tag: ["inexistente"] },
  { tag: ["casa", "zeta"], size: ["m", "l"] },
  { free: ["x"], color: ["g"], size: ["m"] },
  { color: ["u"], size: ["xl"] },
];

/** Marca e desmarca em sequência: a faceta que fica sem escolha sai do objeto. */
const toggleSteps: Array<[string, string]> = [
  ["color", "r"],
  ["color", "g"],
  ["tag", "casa"],
  ["color", "r"],
  ["color", "g"],
  ["tag", "casa"],
  ["size", "s"],
];

function engineFixture() {
  const defs = engineDefs();
  let selection: FacetSelection = {};
  const toggles = toggleSteps.map(([facet, value]) => {
    selection = toggleFacet(selection, facet, value);
    return { facet, value, selection, count: facetSelectionCount(selection) };
  });
  return {
    definitions: engineDefinitions,
    items: engineItems,
    cases: engineSelections.map((chosen) => ({
      selection: chosen,
      count: facetSelectionCount(chosen),
      ids: filterByFacets(engineItems, defs, chosen).map((item) => item.id),
      views: facetViews(engineItems, defs, chosen),
    })),
    toggles,
    /** O mesmo motor com um valor escondido por padrão numa faceta. */
    hidden: {
      facet: "color",
      values: ["g"],
      cases: engineSelections.map((chosen) => {
        const hiding = defs.map((def) => (def.id === "color" ? { ...def, hiddenByDefault: ["g"] } : def));
        return {
          selection: chosen,
          ids: filterByFacets(engineItems, hiding, chosen).map((item) => item.id),
          views: facetViews(engineItems, hiding, chosen),
        };
      }),
    },
  };
}

// --- Tarefas -------------------------------------------------------------------------------------------------------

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

const occurrence = (id: string, occurrenceOn: string) => ({
  id,
  occurrenceOn,
  detached: false,
  rule: { frequency: "daily", interval: 1, timeOfDay: "18:00", timeZone: "America/Sao_Paulo", startsOn: "2026-09-01" },
});

/**
 * Sábado 12 e domingo 13 de setembro de 2026 em São Paulo (UTC-3). As bordas ficam um milissegundo de cada lado da
 * meia-noite local: 02:59:59.999Z é 23:59:59.999 do dia anterior; 03:00:00.000Z é meia-noite.
 */
const taskCards = [
  card({ id: "t-todo-high", name: "Reunião", status: "todo", priority: "high", project: TIMELINE_PROJECT, tags: ["trabalho", "casa"], startedAt: "2026-09-14T15:00:00.000Z" }),
  card({ id: "t-doing", name: "Revisar", status: "doing", priority: "urgent", project: TIMELINE_PROJECT, tags: ["trabalho"], startedAt: "2026-09-12T15:00:00.000Z" }),
  card({ id: "t-cancel", name: "Cancelada por mim", status: "cancel", priority: "low", tags: ["Casa"], startedAt: "2026-09-10T15:00:00.000Z" }),
  card({ id: "t-missed", name: "Perdida", status: "missed", tags: ["áurea"], startedAt: "2026-09-08T15:00:00.000Z" }),
  card({ id: "t-reference", name: "Só um horário", startedAt: "2026-09-12T20:00:00.000Z", kind: "meal", tags: ["zeta"] }),
  card({ id: "t-agent-cancelled", name: "Pedido cancelado", actor: "agent", kind: "request", status: "cancelled", project: AGENT_SKILLS_PROJECT, tags: ["ágata"], startedAt: "2026-09-12T10:00:00.000Z" }),
  card({ id: "t-agent-running", name: "Buscar", actor: "agent", kind: "search_request", status: "running", project: AGENT_SKILLS_PROJECT, startedAt: "2026-09-13T14:00:00.000Z", tags: ["abc"] }),
  card({ id: "t-agent-done", name: "Resumo", actor: "agent", kind: "review_request", status: "completed", project: ACAI_PROJECT, startedAt: "2026-09-11T10:00:00.000Z", artifactTypes: ["email_summary"] }),
  card({ id: "t-agent-cron", name: "Rotina", actor: "agent", kind: "cron", status: "failed", project: ACAI_PROJECT, startedAt: "2026-09-01T10:00:00.000Z" }),
  card({ id: "t-sleep", name: "Dormir", kind: "sleep", status: "done", startedAt: "2026-09-13T01:00:00.000Z", estimatedFinishAt: "2026-09-13T09:00:00.000Z", artifactTypes: ["sleep"], tags: ["saúde"] }),
  card({ id: "t-training", name: "Academia", kind: "training", status: "todo", startedAt: "2026-09-12T21:00:00.000Z", recurrence: occurrence("series-1", "2026-09-12"), tags: ["saúde"] }),
  // As bordas do dia e da semana (domingo a sábado).
  card({ id: "t-edge-sat-5", name: "Sábado 5, 23:59", status: "todo", startedAt: "2026-09-06T02:59:59.999Z" }),
  card({ id: "t-edge-sun-6", name: "Domingo 6, 00:00", status: "todo", startedAt: "2026-09-06T03:00:00.000Z" }),
  card({ id: "t-edge-sat-12", name: "Sábado 12, 23:59", status: "todo", startedAt: "2026-09-13T02:59:59.999Z" }),
  card({ id: "t-edge-sun-13", name: "Domingo 13, 00:00", status: "todo", startedAt: "2026-09-13T03:00:00.000Z" }),
  card({ id: "t-edge-sat-19", name: "Sábado 19, 23:59", status: "todo", startedAt: "2026-09-20T02:59:59.999Z" }),
  card({ id: "t-edge-sun-20", name: "Domingo 20, 00:00", status: "todo", startedAt: "2026-09-20T03:00:00.000Z" }),
  // A tarefa longa se situa pelo prazo, não pelo início.
  card({ id: "t-long-deadline-sat", name: "Longa, prazo sábado 12", status: "doing", longRunning: true, startedAt: "2026-08-01T12:00:00.000Z", estimatedFinishAt: "2026-09-12T20:00:00.000Z" }),
  card({ id: "t-long-deadline-past", name: "Longa, prazo vencido", status: "inHold", longRunning: true, startedAt: "2026-08-01T12:00:00.000Z", estimatedFinishAt: "2026-09-01T12:00:00.000Z" }),
  card({ id: "t-long-no-deadline", name: "Longa sem prazo", status: "doing", longRunning: true, startedAt: "2026-08-01T12:00:00.000Z" }),
  card({ id: "t-no-date", name: "Sem dia", status: "toDefine", priority: "low" }),
  card({ id: "t-hold-no-date", name: "Em espera sem dia", status: "inHold", tags: ["casa"] }),
];

const taskNows = [
  /** Sábado 12, 23:30 em São Paulo. */
  "2026-09-13T02:30:00.000Z",
  /** Domingo 13, 00:00 em São Paulo, a primeira hora da semana. */
  "2026-09-13T03:00:00.000Z",
  /** Segunda 14, 12:00. */
  "2026-09-14T15:00:00.000Z",
  /** Domingo 20, 00:00: a semana seguinte. */
  "2026-09-20T03:00:00.000Z",
];

const taskSelections: FacetSelection[] = [
  {},
  { status: ["A fazer"] },
  { status: ["Cancelado"] },
  { status: ["A fazer", "Feito"], priority: ["high", "low"] },
  { status: ["Cancelado"], project: [AGENT_SKILLS_PROJECT.id] },
  { kind: ["meal", "sleep"] },
  { tag: ["casa"] },
  { tag: ["casa", "Casa"], status: ["A fazer"] },
  { tag: ["inexistente"] },
  { when: ["today"] },
  { when: ["overdue", "none"] },
  { when: ["week"], other: ["artifact"] },
  { other: ["recurring"] },
  { priority: ["urgent"], status: ["Feito"] },
];

/** A Agenda: os mesmos cartões e mais uma conversa com a IA, com uma tag que só ela tem. */
const chatCard = card({ id: "t-agent-chat", name: "Conversa", actor: "agent", kind: "chat", status: "completed", project: ACAI_PROJECT, tags: ["só-da-conversa"], startedAt: "2026-09-14T11:00:00.000Z" });

const agendaSelections: FacetSelection[] = [{}, { kind: ["chat"] }, { kind: ["chat", "request"] }, { tag: ["casa"] }, { tag: ["só-da-conversa"] }, { project: [ACAI_PROJECT.id] }, { kind: ["chat"], status: ["Cancelado"] }];

function jsonOf<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function tasksFixture() {
  const view = (now: string | null, chosen: FacetSelection) => {
    const defs = taskFacetDefs(taskCards, now ? new Date(now) : undefined);
    return {
      now,
      selection: chosen,
      ids: filterByFacets(taskCards, defs, chosen).map((item) => item.id),
      views: facetViews(taskCards, defs, chosen),
    };
  };
  return {
    cards: taskCards,
    nows: taskNows,
    /** O valor da faceta de status de cada cartão: o nome, não o código. */
    statusValues: Object.fromEntries(taskCards.map((item) => [item.id, taskStatusFacetValue(item)])),
    statusNames: { human: humanStatusNames, agent: agentStatusNames, reference: REFERENCE_STATUS_NAME },
    /** Os valores de cada cartão em cada faceta, por `now`; sem `now` (a Agenda) a faceta "Quando" não existe. */
    values: [null, ...taskNows].map((now) => {
      const defs = taskFacetDefs(taskCards, now ? new Date(now) : undefined);
      return {
        now,
        defs: defs.map((def) => ({ id: def.id, label: def.label, order: def.order ?? null })),
        cards: Object.fromEntries(taskCards.map((item) => [item.id, Object.fromEntries(defs.map((def) => [def.id, def.valuesOf(item)]))])),
        labels: Object.fromEntries(
          defs.map((def) => [def.id, Object.fromEntries([...new Set(taskCards.flatMap((item) => def.valuesOf(item)))].map((value) => [value, def.labelOf(value)]))]),
        ),
      };
    }),
    cases: [null, ...taskNows].flatMap((now) => taskSelections.map((chosen) => view(now, chosen))),
    agenda: {
      chatCard,
      hiddenKinds: AGENDA_HIDDEN_KINDS,
      cases: taskNows.flatMap((now) =>
        agendaSelections.map((chosen) => {
          const all = [...taskCards, chatCard];
          const defs = taskFacetDefs(all, new Date(now), AGENDA_HIDDEN_KINDS);
          return { now, selection: chosen, ids: filterByFacets(all, defs, chosen).map((item) => item.id), views: facetViews(all, defs, chosen) };
        }),
      ),
    },
  };
}

// --- Artefatos -----------------------------------------------------------------------------------------------------

type ArtifactInput = Record<string, unknown> & { id: string; name: string; type: string; data: unknown };

function artifact(input: ArtifactInput) {
  return artifactSchema.parse({
    schemaVersion: 1,
    global: false,
    derived: false,
    tags: [],
    revision: 1,
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-09-14T12:12:00.000Z",
    ...input,
  });
}

const body = { body: "Texto" };
const link = (taskId: string) => ({ taskId, relation: "uses", name: "Tarefa", actor: "human", kind: "common", startedAt: "2026-09-14T12:00:00.000Z" });

/** Um tipo que o app não conhece não passa pelo schema: chega como a rede o entregaria. */
const unknownArtifact = {
  id: "a-unknown",
  name: "Tipo novo",
  type: "hologram",
  schemaVersion: 1,
  global: false,
  derived: false,
  tags: ["ideias"],
  data: body,
  revision: 1,
  createdAt: "2026-08-01T12:00:00.000Z",
  updatedAt: "2026-09-12T12:00:00.000Z",
};

/** Quarta 30 de setembro de 2026 e as bordas do mês, da semana e do dia em São Paulo. */
const artifacts = [
  artifact({ id: "a-text-today", name: "Nota de hoje", type: "text", data: body, tags: ["ideias", "casa"], updatedAt: "2026-09-14T12:12:00.000Z", tasks: [link("t1")] }),
  artifact({ id: "a-text-week", name: "Nota da semana", type: "text", data: body, tags: ["casa"], updatedAt: "2026-09-13T15:00:00.000Z" }),
  artifact({ id: "a-news-month", name: "Notícias do mês", type: "news", data: body, tags: ["Casa"], updatedAt: "2026-09-02T15:00:00.000Z" }),
  artifact({ id: "a-email-last-month", name: "Resumo de agosto", type: "email_summary", data: body, tags: ["áurea"], updatedAt: "2026-08-31T15:00:00.000Z", tasks: [link("t2")] }),
  artifact({ id: "a-youtube-sat", name: "Vídeo de sábado", type: "youtube_transcript", data: body, updatedAt: "2026-09-13T02:59:59.999Z" }),
  artifact({ id: "a-sleep", name: "Noite", type: "sleep", data: { trackedSleepTime: 450, score: 87 }, tags: ["saúde"], updatedAt: "2026-09-14T02:59:59.999Z" }),
  artifact({ id: "a-month-edge", name: "Primeira hora do mês", type: "text", data: body, tags: ["abc"], updatedAt: "2026-09-01T03:00:00.000Z" }),
  artifact({ id: "a-month-before", name: "Última hora de agosto", type: "text", data: body, tags: ["abc"], updatedAt: "2026-09-01T02:59:59.999Z" }),
  unknownArtifact,
];

const artifactNows = [
  /** Segunda 14, 12:00. */
  "2026-09-14T15:00:00.000Z",
  /** Sábado 12, 23:30: o domingo ainda é amanhã. */
  "2026-09-13T02:30:00.000Z",
  /** Domingo 13, 00:00: a semana nova. */
  "2026-09-13T03:00:00.000Z",
  /** Terça 1º de setembro, 00:30: o mês acabou de virar. */
  "2026-09-01T03:30:00.000Z",
  /** Quarta 30 de setembro, 23:30. */
  "2026-10-01T02:30:00.000Z",
];

const artifactSelections: FacetSelection[] = [
  {},
  { type: ["text"] },
  { type: ["text", "news"], other: ["loose"] },
  { type: ["hologram"] },
  { tag: ["casa"] },
  { tag: ["casa", "Casa"], updated: ["week"] },
  { updated: ["today"] },
  { updated: ["month"], other: ["task"] },
  { other: ["task"] },
  { type: ["skill"] },
];

function artifactsFixture() {
  return {
    artifacts,
    nows: artifactNows,
    typeOrder: artifactFacetDefs(new Date(artifactNows[0])).find((def) => def.id === "type")?.order,
    values: artifactNows.map((now) => {
      const defs = artifactFacetDefs(new Date(now));
      return {
        now,
        defs: defs.map((def) => ({ id: def.id, label: def.label, order: def.order ?? null })),
        artifacts: Object.fromEntries(artifacts.map((item) => [item.id, Object.fromEntries(defs.map((def) => [def.id, def.valuesOf(item as never)]))])),
        labels: Object.fromEntries(
          defs.map((def) => [def.id, Object.fromEntries([...new Set(artifacts.flatMap((item) => def.valuesOf(item as never)))].map((value) => [value, def.labelOf(value)]))]),
        ),
      };
    }),
    cases: artifactNows.flatMap((now) =>
      artifactSelections.map((chosen) => {
        const defs = artifactFacetDefs(new Date(now));
        return {
          now,
          selection: chosen,
          ids: filterByFacets(artifacts as never[], defs as never, chosen).map((item: { id: string }) => item.id),
          views: facetViews(artifacts as never[], defs as never, chosen),
        };
      }),
    ),
  };
}

export function facetsFixtures(): Record<string, unknown> {
  return {
    "facets-engine": jsonOf(engineFixture()),
    "facets-tasks": jsonOf(tasksFixture()),
    "facets-artifacts": jsonOf(artifactsFixture()),
  };
}
