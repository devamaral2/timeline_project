import { act, render, screen, waitFor } from "@testing-library/react";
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

/** Uma tarefa de pessoa, uma tarefa de agente que sobrou do app.db (legado) e uma conversa do `agents.db`. */
const tasks: TaskDto[] = [
  taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", startedAt: "2026-09-13T00:00:00-03:00" }),
  taskFixture({ id: "pesquisa", name: "Pesquisar voos", actor: "agent", kind: "request", status: "waiting" }),
];
const requests: RequestDto[] = [requestFixture({ id: "conversa", kind: "chat", status: "waiting", title: "Qual hotel prefere?" })];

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

/** Os parâmetros da última leitura da lista de tarefas. */
function lastTrackedQuery(api: ReturnType<typeof serve>): Record<string, string> {
  const calls = api.calls.filter((call) => call.pathname === "/api/tasks/tracked");
  const last = calls.at(-1);
  if (!last) throw new Error("A lista de tarefas não leu a API");
  return last.query;
}

test("sem escolha guardada, a lista pede só as tarefas de pessoa e traz as conversas dos pedidos; a tarefa de agente do legado não aparece", async () => {
  const api = serve();
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Qual hotel prefere\?/ });
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Pesquisar voos/ })).toBeNull();
  expect(lastTrackedQuery(api)).toMatchObject({ actor: "human" });
  expect(api.calls.some((call) => call.pathname === "/api/requests")).toBe(true);
});

test("o modo de pessoa vai como executor humano, sem conversas", async () => {
  writeViewMode("human");
  const api = serve();
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(lastTrackedQuery(api)).toMatchObject({ actor: "human" });
  expect(screen.queryByRole("link", { name: /Pesquisar voos|Qual hotel/ })).toBeNull();
  expect(api.calls.some((call) => call.pathname === "/api/requests")).toBe(false);
});

test("o modo de agentes mostra só as conversas e não lê a lista de tarefas acompanhadas, guardado no navegador", async () => {
  writeViewMode("agent");
  const api = serve();
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Qual hotel prefere\?/ });
  expect(api.calls.some((call) => call.pathname === "/api/tasks/tracked")).toBe(false);
  expect(screen.queryByRole("link", { name: /Pagar conta de luz|Pesquisar voos/ })).toBeNull();
  expect(window.localStorage.getItem("braid-view-mode")).toBe("agent");
});

test("trocar o modo na mesma aba refaz a lista", async () => {
  const api = serve();
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  act(() => writeViewMode("agent"));
  await waitFor(() => expect(screen.queryByRole("link", { name: /Pagar conta de luz/ })).toBeNull());
  expect(screen.getByRole("link", { name: /Qual hotel prefere\?/ })).toBeInTheDocument();

  const reads = api.calls.filter((call) => call.pathname === "/api/tasks/tracked").length;
  act(() => writeViewMode("human"));
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(api.calls.filter((call) => call.pathname === "/api/tasks/tracked").length).toBeGreaterThan(reads);
  expect(screen.queryByRole("link", { name: /Qual hotel/ })).toBeNull();
});

test("a tarefa agendada nao e linha da lista, mas a lista leva a elas: o link Tarefas agendadas aparece nos modos que incluem agentes e some no modo de pessoa", async () => {
  const api = serve();
  const view = render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(screen.getByRole("link", { name: "Tarefas agendadas" })).toHaveAttribute("href", "/user-1/execucoes/agendadas");
  view.unmount();

  writeViewMode("agent");
  serve();
  const agents = render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Qual hotel prefere\?/ });
  expect(screen.getByRole("link", { name: "Tarefas agendadas" })).toHaveAttribute("href", "/user-1/execucoes/agendadas");
  agents.unmount();

  writeViewMode("human");
  serve();
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(screen.queryByRole("link", { name: "Tarefas agendadas" })).toBeNull();
  expect(api.calls.some((call) => call.pathname.startsWith("/api/requests/scheduled"))).toBe(false);
});
