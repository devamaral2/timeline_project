import type { AgentRunDto, ProjectDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { facetViews, filterByFacets } from "@/lib/filters/facets";
import { agentRunFacetDefs, agentRunStatusName, NO_PROJECT } from "./run-list";

const run = (id: string, overrides: Partial<AgentRunDto> = {}): AgentRunDto => ({
  id,
  kind: "general-agent",
  status: "queued",
  prompt: `pedido ${id}`,
  projectId: null,
  result: null,
  error: null,
  createdAt: "2026-12-11T12:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  phase: null,
  conversationId: null,
  meta: {},
  ...overrides,
});
const project = (id: string, name: string) => ({ id, name }) as ProjectDto;

test("cada status tem o nome que a tela mostra", () => {
  expect(["queued", "running", "succeeded", "failed", "cancelled"].map((status) => agentRunStatusName(status as AgentRunDto["status"]))).toEqual([
    "Na fila",
    "Em andamento",
    "Concluída",
    "Falhou",
    "Cancelada",
  ]);
});

test("o filtro por projeto lista os projetos que as execucoes tem, por nome, e 'Sem projeto' para as soltas", () => {
  const runs = [run("a", { projectId: "p1" }), run("b", { projectId: "p1" }), run("c", { projectId: "p2" }), run("d")];
  const defs = agentRunFacetDefs([project("p1", "Casa"), project("p2", "Trabalho")]);
  const views = facetViews(runs, defs, {});
  const projectView = views.find((view) => view.id === "project");
  expect(projectView?.label).toBe("Projeto");
  expect(projectView?.options.map((option) => [option.id, option.label])).toEqual([
    ["p1", "Casa"],
    ["p2", "Trabalho"],
    [NO_PROJECT, "Sem projeto"],
  ]);
});

test("escolher um projeto deixa so as execucoes dele, e escolher 'Sem projeto' as soltas", () => {
  const runs = [run("a", { projectId: "p1" }), run("c", { projectId: "p2" }), run("d")];
  const defs = agentRunFacetDefs([project("p1", "Casa"), project("p2", "Trabalho")]);
  expect(filterByFacets(runs, defs, { project: ["p2"] }).map((r) => r.id)).toEqual(["c"]);
  expect(filterByFacets(runs, defs, { project: [NO_PROJECT] }).map((r) => r.id)).toEqual(["d"]);
  expect(filterByFacets(runs, defs, { project: ["p1"], status: ["running"] }).map((r) => r.id)).toEqual([]);
});
