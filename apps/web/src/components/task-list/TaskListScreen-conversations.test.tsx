import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
 * As conversas na lista de Tarefas (S22e, spec 346): depois do corte as conversas do `agents.db` já não são tarefa e não
 * saem de `GET /api/tasks/tracked`; a lista as lê de `GET /api/requests` e as junta às tarefas acompanhadas.
 */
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

const conversation = (overrides: Partial<RequestDto> & { id: string }) => requestFixture({ kind: "chat", status: "completed", title: "Conversa", ...overrides });

function serve(options: { tasks?: TaskDto[]; requests?: RequestDto[] }) {
  const api = createFakeApi({ areas: [tasksArea, requestsArea()], seed: { tasks: options.tasks ?? [], requests: options.requests ?? [] } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return api;
}

const drawerNames = () => screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
const situationButton = (name: string) => screen.findByRole("button", { name: new RegExp(`Mudar situação de “${name}”`) });

test("a conversa que só existe no agents.db aparece na gaveta da situação e abre em /conversas/<id>, nunca em /tarefas", async () => {
  serve({
    requests: [
      conversation({ id: "c-agora", title: "Revisar o plano", situation: "to_review" }),
      conversation({ id: "c-depois", title: "Ler depois", situation: "bookmarked" }),
      conversation({ id: "c-fim", title: "Já resolvida", situation: "reviewed" }),
    ],
  });
  render(<TaskListScreen userId="user-1" />);

  const now = within(await screen.findByRole("region", { name: /Para agora/ }));
  expect(now.getByRole("link", { name: /Revisar o plano/ })).toHaveAttribute("href", "/user-1/conversas/c-agora");
  expect(drawerNames()).toEqual(["Para agora1", "Para depois1", "Finalizadas1"]);
  fireEvent.click(screen.getByRole("button", { name: /Para depois/ }));
  expect(within(screen.getByRole("region", { name: /Para depois/ })).getByRole("link", { name: /Ler depois/ })).toHaveAttribute("href", "/user-1/conversas/c-depois");
  fireEvent.click(screen.getByRole("button", { name: /Finalizadas/ }));
  expect(within(screen.getByRole("region", { name: /Finalizadas/ })).getByRole("link", { name: /Já resolvida/ })).toHaveAttribute("href", "/user-1/conversas/c-fim");
  expect(screen.queryAllByRole("link").filter((link) => link.getAttribute("href")?.includes("/tarefas/"))).toEqual([]);
});

test("a tarefa de agente que sobrou no app.db (inclusive o cartão `chat` antigo) não vira linha: só a conversa do pedido e as tarefas de pessoa", async () => {
  const api = serve({
    tasks: [
      taskFixture({ id: "mesma", name: "Nome do cartão", actor: "agent", kind: "chat", status: "completed", situation: "reviewed" }),
      taskFixture({ id: "antiga", name: "Conversa antiga", actor: "agent", kind: "chat", status: "completed", situation: "to_review" }),
      taskFixture({ id: "pedido-velho", name: "Pedido velho", actor: "agent", kind: "request", status: "completed", situation: "to_review" }),
      taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" }),
    ],
    requests: [conversation({ id: "mesma", title: "Título do pedido", situation: "to_review" })],
  });
  render(<TaskListScreen userId="user-1" />);

  expect(await screen.findByRole("link", { name: /Título do pedido/ })).toHaveAttribute("href", "/user-1/conversas/mesma");
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toHaveAttribute("href", "/user-1/tarefas/luz");
  // As duas linhas, mais o atalho "Tarefas agendadas" do cabeçalho.
  expect(screen.getAllByRole("link").filter((link) => link.closest("li"))).toHaveLength(2);
  expect(api.calls.find((call) => call.pathname === "/api/tasks/tracked")?.query).toMatchObject({ actor: "human" });
});

test("a conversa local leva a marca de local", async () => {
  serve({ requests: [conversation({ id: "loc", title: "Pelo terminal", route: "local", situation: "to_review" })] });
  render(<TaskListScreen userId="user-1" />);

  const row = (await screen.findByRole("link", { name: /Pelo terminal/ })).closest("li") as HTMLElement;
  expect(within(row).getByText("Claude (local)")).toBeInTheDocument();
});

test("a lista de pedidos é lida com o teto de 50", async () => {
  const api = serve({ requests: [conversation({ id: "a", title: "Café da manhã", situation: "to_review" }), conversation({ id: "b", title: "Treino", situation: "to_review" })] });
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Treino/ });
  expect(api.calls.find((call) => call.pathname === "/api/requests")?.query).toEqual({ limit: "50" });
});

test("o modo de pessoa não lê as conversas", async () => {
  writeViewMode("human");
  const api = serve({ tasks: [taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" })], requests: [conversation({ id: "c", title: "Uma conversa" })] });
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(screen.queryByRole("link", { name: /Uma conversa/ })).not.toBeInTheDocument();
  expect(api.calls.some((call) => call.pathname === "/api/requests")).toBe(false);
});

test("o glifo da conversa terminada abre as três situações, com a atual marcada", async () => {
  serve({ requests: [conversation({ id: "c1", title: "Revisar o plano", situation: "to_review" })] });
  render(<TaskListScreen userId="user-1" />);

  expect(await situationButton("Revisar o plano")).toHaveAccessibleName("Para revisar. Mudar situação de “Revisar o plano”");
  fireEvent.click(await situationButton("Revisar o plano"));
  const menu = within(screen.getByRole("dialog", { name: "Situação de “Revisar o plano”" })).getByRole("listbox", { name: "Situação da tarefa" });
  expect(within(menu).getAllByRole("option").map((option) => option.textContent)).toEqual(["Para revisar", "Revisada", "Guardada"]);
  expect(within(menu).getByRole("option", { name: "Para revisar" })).toHaveAttribute("aria-selected", "true");
});

test("mudar a situação da conversa grava por skip-review (não por /api/tasks), na hora, e a linha muda de gaveta", async () => {
  const api = serve({ requests: [conversation({ id: "c1", title: "Revisar o plano", situation: "to_review" })] });
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT") await held;
    return api.authedFetch(path, init);
  });
  render(<TaskListScreen userId="user-1" />);

  fireEvent.click(await situationButton("Revisar o plano"));
  fireEvent.click(screen.getByRole("option", { name: "Guardada" }));

  // Antes de a API responder a linha já está em Para depois.
  expect(screen.queryByRole("link", { name: /Revisar o plano/ })).not.toBeInTheDocument();
  expect(drawerNames()).toEqual(["Para depois1"]);
  expect(api.calls.some((call) => call.method === "PUT")).toBe(false);
  release();
  await waitFor(() => expect(api.calls.filter((call) => call.method === "PUT")).toHaveLength(1));
  expect(api.calls.find((call) => call.method === "PUT")).toMatchObject({ pathname: "/api/requests/c1/skip-review", body: { choice: "bookmarked" } });
  expect(api.calls.some((call) => call.pathname.startsWith("/api/tasks/c1"))).toBe(false);
});

test("com a gravação falhando, a conversa volta para a gaveta de antes e a tela avisa", async () => {
  const api = serve({ requests: [conversation({ id: "c1", title: "Revisar o plano", situation: "to_review" })] });
  render(<TaskListScreen userId="user-1" />);
  api.failNext("PUT", "/api/requests/c1/skip-review", 500);

  fireEvent.click(await situationButton("Revisar o plano"));
  fireEvent.click(screen.getByRole("option", { name: "Revisada" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mudar a situação");
  expect(await situationButton("Revisar o plano")).toHaveAccessibleName("Para revisar. Mudar situação de “Revisar o plano”");
  expect(drawerNames()).toEqual(["Para agora1"]);
});

test("a leitura de pedidos que falha mantém as conversas que já estavam à mostra", async () => {
  // Uma conversa esperando a pessoa fica aberta: a lista se relê sozinha a cada 3 s.
  const api = serve({ requests: [conversation({ id: "espera", title: "Qual hotel prefere?", status: "waiting" })] });
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Qual hotel prefere\?/ });
  const reads = () => api.calls.filter((call) => call.pathname === "/api/requests").length;
  const before = reads();

  api.failNext("GET", "/api/requests", 500);
  await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
  await waitFor(() => expect(reads()).toBeGreaterThan(before));

  expect(screen.getByRole("link", { name: /Qual hotel prefere\?/ })).toBeInTheDocument();
  expect(screen.queryByText("Não foi possível carregar as tarefas.")).not.toBeInTheDocument();
});

test("a lista de pedidos que falha na primeira leitura não derruba a lista de tarefas", async () => {
  const api = serve({ tasks: [taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" })] });
  api.failNext("GET", "/api/requests", 500);
  render(<TaskListScreen userId="user-1" />);

  expect(await screen.findByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(screen.queryByText("Não foi possível carregar as tarefas.")).not.toBeInTheDocument();
});
