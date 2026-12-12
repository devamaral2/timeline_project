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

test("a conversa que ainda é tarefa `chat` e está na janela de pedidos é uma linha só, a do pedido", async () => {
  serve({
    tasks: [taskFixture({ id: "mesma", name: "Nome do cartão", actor: "agent", kind: "chat", status: "completed", situation: "reviewed" })],
    requests: [conversation({ id: "mesma", title: "Título do pedido", situation: "to_review" })],
  });
  render(<TaskListScreen userId="user-1" />);

  const link = await screen.findByRole("link", { name: /Título do pedido/ });
  expect(link).toHaveAttribute("href", "/user-1/conversas/mesma");
  expect(screen.queryByRole("link", { name: /Nome do cartão/ })).not.toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(drawerNames()).toEqual(["Para agora1"]);
});

test("o cartão `chat` que a janela de pedidos não confirma segue na lista, no endereço da tarefa", async () => {
  serve({
    tasks: [taskFixture({ id: "antiga", name: "Conversa antiga", actor: "agent", kind: "chat", status: "completed", situation: "to_review" })],
    requests: [conversation({ id: "nova", title: "Conversa nova", situation: "to_review" })],
  });
  render(<TaskListScreen userId="user-1" />);

  expect(await screen.findByRole("link", { name: /Conversa nova/ })).toHaveAttribute("href", "/user-1/conversas/nova");
  expect(screen.getByRole("link", { name: /Conversa antiga/ })).toHaveAttribute("href", "/user-1/tarefas/antiga");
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

test("o cartão `chat` legado, fora da janela de pedidos, também grava a situação por skip-review", async () => {
  // O pedido dele não está na lista (fora dos 50 mais novos): a API falsa não o conhece, a gravação falha e a linha volta;
  // o que importa aqui é a rota, a mesma da conversa, e não `PUT /api/tasks/:id/situation`.
  const api = serve({ tasks: [taskFixture({ id: "antiga", name: "Conversa antiga", actor: "agent", kind: "chat", status: "completed", situation: "to_review" })] });
  render(<TaskListScreen userId="user-1" />);

  fireEvent.click(await situationButton("Conversa antiga"));
  fireEvent.click(screen.getByRole("option", { name: "Revisada" }));
  await waitFor(() => expect(api.calls.filter((call) => call.method === "PUT")).toHaveLength(1));
  expect(api.calls.find((call) => call.method === "PUT")).toMatchObject({ pathname: "/api/requests/antiga/skip-review", body: { choice: "reviewed" } });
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
