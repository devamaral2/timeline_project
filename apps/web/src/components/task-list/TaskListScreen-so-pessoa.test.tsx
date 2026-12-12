import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RequestDto, TaskDto } from "@repo/contracts";
import { createFakeApi } from "@/test/fake-api";
import { requestFixture, requestsArea } from "@/test/fake-api/requests";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { writeViewMode } from "@/lib/tasks/view-mode";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/tasks/new-task-forms/TagInput", () => ({ TagInput: () => null }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { TaskListScreen } = await import("./TaskListScreen");

/**
 * A lista de Tarefas é só de pessoa (ticket #354, critério 1): a conversa e a tarefa agendada dos agentes moram em
 * Execuções e nunca viram linha aqui, qualquer que seja o modo de visualização guardado no navegador (que agora é dos artefatos).
 */
const tasks: TaskDto[] = [taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", startedAt: "2026-09-13T00:00:00-03:00" })];
const requests: RequestDto[] = [
  requestFixture({ id: "conversa", kind: "chat", status: "waiting", title: "Qual hotel prefere?" }),
  requestFixture({ id: "agendada", kind: "request", status: "completed", title: "Resumo da manhã agendado" }),
];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-14T10:00:00-03:00"));
  net.authedFetch.mockReset();
  push.mockReset();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

function serve() {
  const api = createFakeApi({ areas: [tasksArea, requestsArea()], seed: { tasks, requests } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return api;
}

test.each([undefined, "human", "agent", "all"] as const)("com o modo guardado %s, a lista traz só a tarefa de pessoa: nenhuma conversa nem agendada vira linha", async (stored) => {
  if (stored) writeViewMode(stored);
  const api = serve();
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(screen.queryByRole("link", { name: /Qual hotel prefere\?/ })).toBeNull();
  expect(screen.queryByRole("link", { name: /Resumo da manhã agendado/ })).toBeNull();
  expect(screen.getAllByRole("link").filter((link) => link.closest("li"))).toHaveLength(1);
  expect(screen.queryAllByRole("link").filter((link) => link.getAttribute("href")?.includes("/conversas/"))).toEqual([]);
  // A lista lê só as tarefas acompanhadas, sem filtro de executor, e não lê os pedidos nem as agendadas.
  const tracked = api.calls.filter((call) => call.pathname === "/api/tasks/tracked");
  expect(tracked.length).toBeGreaterThan(0);
  expect(tracked.at(-1)?.query).not.toHaveProperty("actor");
  expect(api.calls.some((call) => call.pathname.startsWith("/api/requests"))).toBe(false);
});

test("o cabeçalho de Tarefas não leva ao atalho de tarefas agendadas: ele fica em Execuções", async () => {
  serve();
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(screen.queryByRole("link", { name: "Tarefas agendadas" })).toBeNull();
});

test("trocar o modo guardado na mesma aba não refaz a lista nem traz agente", async () => {
  const api = serve();
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  const reads = api.calls.filter((call) => call.pathname === "/api/tasks/tracked").length;

  writeViewMode("agent");

  await waitFor(() => expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument());
  expect(api.calls.filter((call) => call.pathname === "/api/tasks/tracked").length).toBe(reads);
  expect(screen.queryByRole("link", { name: /Qual hotel prefere\?/ })).toBeNull();
});
