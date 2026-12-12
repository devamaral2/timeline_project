import { expect, test } from "vitest";
import type { RequestDto } from "@repo/contracts";
import { requestFixture } from "@/test/fake-api/requests";
import { drawerGrows, executionRunsOf, shownRowCount } from "./execution-runs";

const request = (overrides: Partial<RequestDto> & { id: string }) => requestFixture({ kind: "chat", status: "running", ...overrides });

test("só a conversa em andamento entra, da mais recente para a mais antiga: a terminada, a que espera a pessoa e o pedido avulso ou agendado ficam de fora", () => {
  const runs = executionRunsOf([
    request({ id: "rodando", status: "running", createdAt: "2026-09-14T09:00:00-03:00" }),
    request({ id: "fila", status: "queued", createdAt: "2026-09-14T09:01:00-03:00" }),
    request({ id: "preparando", status: "preparing", createdAt: "2026-09-14T09:02:00-03:00" }),
    request({ id: "pronta", status: "completed", createdAt: "2026-09-14T09:03:00-03:00" }),
    request({ id: "falhou", status: "failed", createdAt: "2026-09-14T09:04:00-03:00" }),
    request({ id: "espera", status: "waiting", createdAt: "2026-09-14T09:05:00-03:00" }),
    request({ id: "avulso", kind: "request", status: "running", createdAt: "2026-09-14T09:06:00-03:00" }),
    request({ id: "agendada", kind: "cron_run", status: "running", createdAt: "2026-09-14T09:07:00-03:00" }),
  ]);
  expect(runs.map((run) => run.id)).toEqual(["preparando", "fila", "rodando"]);
});

test("a linha leva o título, o status, o projeto e o início do pedido", () => {
  const [run] = executionRunsOf([request({ id: "c", title: "Plano da semana", status: "queued", createdAt: "2026-09-14T09:00:00-03:00" })]);
  expect(run).toMatchObject({ id: "c", name: "Plano da semana", status: "queued", startedAt: "2026-09-14T09:00:00-03:00" });
});

test("a conversa local em andamento entra como as demais", () => {
  const runs = executionRunsOf([request({ id: "local", route: "local", status: "running" })]);
  expect(runs.map((run) => run.id)).toEqual(["local"]);
});

test("o empate no início se desfaz pelo id", () => {
  const same = "2026-09-14T09:00:00-03:00";
  const runs = executionRunsOf([request({ id: "a", createdAt: same }), request({ id: "b", createdAt: same })]);
  expect(runs.map((run) => run.id)).toEqual(["b", "a"]);
});

test("sem pedido não há execução", () => {
  expect(executionRunsOf([])).toEqual([]);
});

test("cada altura mostra uma, até três ou todas as linhas", () => {
  expect([shownRowCount("one", 5), shownRowCount("three", 5), shownRowCount("all", 5)]).toEqual([1, 3, 5]);
  expect([shownRowCount("one", 0), shownRowCount("three", 2), shownRowCount("all", 2)]).toEqual([0, 2, 2]);
});

test("a gaveta cresce de uma para três e de três para todas, e encolhe no caminho inverso", () => {
  expect(drawerGrows("one", "three")).toBe(true);
  expect(drawerGrows("three", "all")).toBe(true);
  expect(drawerGrows("all", "three")).toBe(false);
  expect(drawerGrows("three", "one")).toBe(false);
  expect(drawerGrows("three", "three")).toBe(false);
});
