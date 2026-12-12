import { expect, test } from "vitest";
import { facetViews, filterByFacets } from "@/lib/filters/facets";
import { agentCardFixture } from "@/test/agent-card-fixture";
import { taskFixture } from "@/test/fake-api/tasks";
import { projectFixture } from "@/test/project-fixture";
import { taskFacetDefs, taskStatusFacetValue } from "./task-facets";

/** Segunda-feira, 14 de setembro de 2026, 10h em São Paulo: a semana vai de domingo 13 a sábado 19. */
const NOW = new Date("2026-09-14T10:00:00-03:00");
const HOME = projectFixture("p-casa", "Casa nova");

const cards = [
  taskFixture({ id: "luz", name: "Pagar a luz", status: "todo", priority: "high", tags: ["casa", "financas"], project: HOME, startedAt: "2026-09-13T00:00:00-03:00" }),
  taskFixture({ id: "treino", name: "Treino", kind: "training", status: "doing", tags: ["saude"], startedAt: "2026-09-14T07:00:00-03:00", recurrence: { id: "r1", occurrenceOn: "2026-09-14", detached: false, rule: { frequency: "daily", interval: 1, timeOfDay: "07:00", timeZone: "America/Sao_Paulo", startsOn: "2026-09-01" } } }),
  taskFixture({ id: "fotos", name: "Organizar fotos", status: "toDefine", priority: "low" }),
  taskFixture({ id: "antiga", name: "Assinatura", status: "cancel", startedAt: "2026-08-01T09:00:00-03:00" }),
  agentCardFixture({ id: "resumo", name: "Resumo", kind: "chat", status: "cancelled", artifactTypes: ["text"], startedAt: "2026-09-19T23:30:00-03:00" }),
  agentCardFixture({ id: "voo", name: "Pesquisar voos", kind: "cron", status: "completed", project: HOME, startedAt: "2026-09-20T00:30:00-03:00" }),
];

const defs = taskFacetDefs(cards, NOW);
const view = (id: string) => facetViews(cards, defs, {}).find((facet) => facet.id === id);
const labels = (id: string) => view(id)?.options.map((option) => option.label);
const ids = (selection: Record<string, string[]>) => filterByFacets(cards, defs, selection).map((card) => card.id);

test("as facetas vêm na ordem da gaveta, e Quando só existe com o agora", () => {
  expect(defs.map((def) => def.label)).toEqual(["Status", "Tipo", "Projeto", "Tag", "Prioridade", "Quando", "Outros"]);
  expect(taskFacetDefs(cards).map((def) => def.label)).toEqual(["Status", "Tipo", "Projeto", "Tag", "Prioridade", "Outros"]);
});

test("o status vale pelo nome: pessoa e agente dividem a ficha quando o nome é o mesmo", () => {
  expect(taskStatusFacetValue({ actor: "human", status: "cancel" })).toBe("Cancelado");
  expect(taskStatusFacetValue({ actor: "agent", status: "cancelled" })).toBe("Cancelado");
  expect(taskStatusFacetValue({ actor: "human", status: undefined })).toBe("Só agenda");
  expect(labels("status")).toEqual(["A fazer", "Sem data", "Em curso", "Cancelado", "Concluído"]);
  expect(ids({ status: ["Cancelado"] })).toEqual(["antiga", "resumo"]);
});

test("o tipo tem nome, na ordem dos tipos, e o que o app não conhece aparece com o código", () => {
  expect(labels("kind")).toEqual(["Padrão", "Treino", "Conversa", "Agendada"]);
  expect(defs.find((def) => def.id === "kind")?.labelOf("tipo_novo")).toBe("tipo_novo");
});

test("projeto e tag vão do mais usado para o menos usado; a tag leva a cerquilha", () => {
  expect(labels("project")).toEqual(["diario", "Casa nova"]);
  expect(labels("tag")).toEqual(["#casa", "#financas", "#saude"]);
  expect(ids({ project: ["p-casa"] })).toEqual(["luz", "voo"]);
  expect(ids({ tag: ["saude", "financas"] })).toEqual(["luz", "treino"]);
});

test("a prioridade segue a escala, só com os níveis que estão na lista", () => {
  expect(labels("priority")).toEqual(["Alta", "Média", "Baixa"]);
  expect(ids({ priority: ["high", "low"] })).toEqual(["luz", "fotos"]);
});

test("quando: hoje, atrasadas, a semana de domingo a sábado e sem dia", () => {
  expect(labels("when")).toEqual(["Hoje", "Atrasadas", "Esta semana", "Sem dia"]);
  expect(ids({ when: ["today"] })).toEqual(["treino"]);
  // Atrasada é a tarefa a fazer com o dia já passado; a cancelada de agosto não atrasa.
  expect(ids({ when: ["overdue"] })).toEqual(["luz"]);
  // Sábado às 23h30 ainda é desta semana; domingo à 0h30 já é da próxima.
  expect(ids({ when: ["week"] })).toEqual(["luz", "treino", "resumo"]);
  expect(ids({ when: ["none"] })).toEqual(["fotos"]);
});

test("a tarefa longa se situa pelo prazo, não pelo início", () => {
  const long = taskFixture({ id: "longa", status: "doing", longRunning: true, startedAt: "2026-08-01T09:00:00-03:00", estimatedFinishAt: "2026-09-14T18:00:00-03:00" });
  const noDeadline = taskFixture({ id: "aberta", status: "doing", longRunning: true, startedAt: "2026-08-01T09:00:00-03:00" });
  const when = taskFacetDefs([long, noDeadline], NOW).find((def) => def.id === "when");
  expect(when?.valuesOf(long)).toEqual(["today", "week"]);
  expect(when?.valuesOf(noDeadline)).toEqual(["none"]);
});

test("outros: com artefato e recorrente", () => {
  expect(labels("other")).toEqual(["Com artefato", "Recorrente"]);
  expect(ids({ other: ["artifact"] })).toEqual(["resumo"]);
  expect(ids({ other: ["recurring"] })).toEqual(["treino"]);
});
