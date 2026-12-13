import type { ProjectDto, ThreadDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { facetViews } from "@/lib/filters/facets";
import { activeThreads, awaitsReply, filterThreads, groupThreads, isFilteringThreads, isThreadActive, isThreadRunning, NO_THREAD_FILTER, runCountLabel, shownSituation, situationChoiceOf, situationChoices, situationFromChoice, type ThreadFilter, threadFacetDefs, threadTitle } from "./thread-groups";

const thread = (id: string, overrides: Partial<ThreadDto> = {}): ThreadDto => ({
  id, kind: "run", title: `pedido ${id}`, projectId: "p1", situation: null, status: "succeeded", phase: null, lastRun: null, runCount: 1,
  createdAt: "2026-12-11T12:00:00.000Z", updatedAt: "2026-12-11T12:00:00.000Z", ...overrides,
});
const project = (id: string, name: string) => ({ id, name }) as ProjectDto;

test("os grupos seguem a situacao da thread e a que nao tem vai para Recentes", () => {
  const groups = groupThreads([
    thread("a", { situation: "awaiting_review" }), thread("b", { situation: "reserved" }), thread("c", { situation: "routines", kind: "routine" }),
    thread("d", { situation: "finished" }), thread("e"),
  ]);

  expect(Object.fromEntries(Object.entries(groups).map(([group, list]) => [group, list.map((item) => item.id)]))).toEqual({
    awaiting_review: ["a"], routines: ["c"], reserved: ["b"], finished: ["d"], recent: ["e"],
  });
});

test("a busca olha o titulo e o nome do projeto, e as fichas de projeto somam entre si e estreitam com a busca", () => {
  const threads = [thread("1", { title: "Treino da semana", projectId: "p1" }), thread("2", { title: "Deploy", projectId: "p2" }), thread("3", { title: "Treino de casa", projectId: "p2" })];
  const projects = [project("p1", "Saúde"), project("p2", "Casa"), project("p3", "Trabalho")];
  const ids = (filter: ThreadFilter) => filterThreads(threads, filter, projects).map((item) => item.id);

  expect(ids({ ...NO_THREAD_FILTER, query: "TREINO" })).toEqual(["1", "3"]);
  expect(ids({ ...NO_THREAD_FILTER, query: "casa" })).toEqual(["2", "3"]);
  expect(ids({ ...NO_THREAD_FILTER, selection: { project: ["p1"] } })).toEqual(["1"]);
  expect(ids({ ...NO_THREAD_FILTER, selection: { project: ["p1", "p2"] } })).toEqual(["1", "2", "3"]);
  expect(ids({ query: "treino", selection: { project: ["p2"] } })).toEqual(["3"]);
  expect(ids(NO_THREAD_FILTER)).toEqual(["1", "2", "3"]);
});

test("filtrar so conta com busca ou ficha escolhida", () => {
  expect([isFilteringThreads(NO_THREAD_FILTER), isFilteringThreads({ query: "  ", selection: {} }), isFilteringThreads({ query: "x", selection: {} }), isFilteringThreads({ query: "", selection: { project: ["p1"] } })]).toEqual([false, false, true, true]);
});

test("a faceta Projeto tem uma ficha por projeto que aparece nas threads, a mais usada primeiro, com o nome do projeto", () => {
  const threads = [thread("1", { projectId: "p1" }), thread("2", { projectId: "p2" }), thread("3", { projectId: "p2" })];
  const projects = [project("p1", "Saúde"), project("p2", "Casa"), project("p3", "Trabalho")];

  const [view] = facetViews(threads, threadFacetDefs(projects), { project: ["p1"] });

  expect(view).toMatchObject({ id: "project", label: "Projeto" });
  expect(view?.options.map((option) => [option.label, option.selected])).toEqual([["Casa", false], ["Saúde", true]]);
});

test("a thread que anda e a de ultima execucao aberta", () => {
  expect([isThreadRunning({ status: "running" }), isThreadRunning({ status: "queued" }), isThreadRunning({ status: "failed" }), isThreadRunning({ status: null })]).toEqual([true, true, false, false]);
});

test("a faixa Em andamento pega as threads ativas de qualquer tipo, na ordem da lista", () => {
  const threads = [
    thread("a", { status: "succeeded" }), thread("b", { kind: "chat", status: "awaiting_user" }), thread("c", { kind: "local", status: "running" }),
    thread("d", { kind: "routine", status: null }), thread("e", { status: "queued" }), thread("f", { status: "failed" }),
  ];

  expect(activeThreads(threads).map((item) => item.id)).toEqual(["b", "c", "e"]);
});

test("as escolhas de situacao tem o Sem marcacao no fim, que na rotina se chama Padrao (Rotinas)", () => {
  expect(situationChoices("chat").map((option) => [option.value, option.label, option.current])).toEqual([
    ["awaiting_review", "Aguardar revisão", "Aguardando revisão"],
    ["reserved", "Reservar", "Reservada"],
    ["finished", "Finalizar", "Finalizada"],
    ["none", "Sem marcação", "Sem marcação"],
  ]);
  expect(situationChoices("routine").at(-1)).toEqual({ value: "none", label: "Padrão (Rotinas)", current: "Padrão (Rotinas)" });
});

test("a situacao da linha e a escolha: a thread sem marcacao e a rotina em Rotinas valem none, e limpar grava null", () => {
  const situations: ThreadDto["situation"][] = [null, "routines", "awaiting_review", "reserved", "finished"];
  expect(situations.map(situationChoiceOf)).toEqual(["none", "none", "awaiting_review", "reserved", "finished"]);
  expect([situationFromChoice("none"), situationFromChoice("reserved")]).toEqual([null, "reserved"]);
});

test("a escolha vale na hora: limpar uma rotina a devolve a Rotinas, e a thread comum a Recentes", () => {
  expect(shownSituation("routine", null)).toBe("routines");
  expect(shownSituation("chat", null)).toBeNull();
  expect(shownSituation("chat", "finished")).toBe("finished");
});

test("so a thread que parou numa pergunta pede resposta", () => {
  expect([awaitsReply({ status: "awaiting_user" }), awaitsReply({ status: "running" }), awaitsReply({ status: null })]).toEqual([true, false, false]);
});

test("thread ativa e a que esta na fila, roda ou aguarda resposta; a releitura automatica e so de quem roda", () => {
  const statuses = ["queued", "running", "awaiting_user", "succeeded", "failed", "cancelled", null] as const;
  expect(statuses.map((status) => isThreadActive({ status }))).toEqual([true, true, true, false, false, false, false]);
  // Aguardando resposta e ativa (aparece em Em andamento) mas nada anda sozinho nela: a tela nao relê de tempos em tempos.
  expect(statuses.map((status) => isThreadRunning({ status }))).toEqual([true, true, false, false, false, false, false]);
});

test("o titulo cai num nome pelo tipo e a contagem tem plural", () => {
  expect(threadTitle({ title: null, kind: "routine" })).toBe("Rotina sem nome");
  expect(threadTitle({ title: "  oi  ", kind: "chat" })).toBe("oi");
  expect([0, 1, 4].map(runCountLabel)).toEqual(["sem execuções", "1 execução", "4 execuções"]);
});
