import type { ProjectDto, ThreadDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { filterThreads, groupThreads, isThreadActive, isThreadRunning, NO_THREAD_FILTER, runCountLabel, threadsSummary, threadTitle } from "./thread-groups";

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

test("a busca olha o titulo e o nome do projeto, e o projeto estreita", () => {
  const threads = [thread("1", { title: "Treino da semana", projectId: "p1" }), thread("2", { title: "Deploy", projectId: "p2" })];
  const projects = [project("p1", "Saúde"), project("p2", "Casa")];

  expect(filterThreads(threads, { ...NO_THREAD_FILTER, query: "TREINO" }, projects).map((item) => item.id)).toEqual(["1"]);
  expect(filterThreads(threads, { ...NO_THREAD_FILTER, query: "casa" }, projects).map((item) => item.id)).toEqual(["2"]);
  expect(filterThreads(threads, { ...NO_THREAD_FILTER, projectId: "p1" }, projects).map((item) => item.id)).toEqual(["1"]);
});

test("o resumo conta o filtro ou o que espera a pessoa; a thread que anda e a de ultima execucao aberta", () => {
  expect(threadsSummary({ filtering: true, shown: 1, awaiting: 3, reserved: 2 })).toBe("1 thread no filtro");
  expect(threadsSummary({ filtering: false, shown: 5, awaiting: 3, reserved: 1 })).toBe("3 aguardando revisão · 1 reservada");
  expect(threadsSummary({ filtering: false, shown: 5, awaiting: 0, reserved: 0 })).toBe("Nada aguardando revisão");
  expect([isThreadRunning({ status: "running" }), isThreadRunning({ status: "queued" }), isThreadRunning({ status: "failed" }), isThreadRunning({ status: null })]).toEqual([true, true, false, false]);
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
