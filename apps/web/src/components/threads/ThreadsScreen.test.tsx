import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { threadFixture } from "@/test/fake-api/threads";
import { threadsArea } from "@/test/fake-api/threads";
import { projectFixture } from "@/test/project-fixture";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ThreadsScreen } = await import("./ThreadsScreen");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");
const work = projectFixture("p-trabalho", "Trabalho");

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea],
    seed: {
      projects: [home, work],
      "agent-runs": [
        agentRunFixture({ id: "r1", threadId: "t-review", prompt: "organize a semana", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
        agentRunFixture({ id: "r2", threadId: "t-review", prompt: "agora a de sexta", status: "failed", projectId: "p-casa", createdAt: "2026-12-11T09:30:00.000Z" }),
        agentRunFixture({ id: "r3", threadId: "t-recent", prompt: "resuma os e-mails", status: "succeeded", projectId: "p-trabalho", createdAt: "2026-12-11T10:00:00.000Z" }),
        agentRunFixture({ id: "r4", threadId: "t-routine", prompt: "resumo da manhã", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T07:00:00.000Z" }),
        agentRunFixture({ id: "r5", threadId: "t-done", prompt: "pesquise passagens", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-10T07:00:00.000Z" }),
      ],
      "agent-threads": [
        threadFixture({ id: "t-review", situation: "awaiting_review" }),
        threadFixture({ id: "t-routine", kind: "routine", title: "Resumo da manhã" }),
        threadFixture({ id: "t-done", situation: "finished" }),
        threadFixture({ id: "t-empty", kind: "routine", title: "Backup semanal", projectId: "p-casa" }),
      ],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const group = (name: string) => screen.getByRole("region", { name });
const titles = (region: HTMLElement) => within(region).getAllByRole("link").map((link) => link.querySelector("[data-part=title]")?.textContent);

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("as threads se repartem nos grupos pela decisao: Aguardando revisao primeiro e destacado, Finalizadas recolhida", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const order = screen.getAllByRole("region").map((region) => region.getAttribute("aria-label")).filter((name) => ["Aguardando revisão", "Rotinas", "Reservados", "Finalizadas", "Recentes"].includes(name ?? ""));
  expect(order).toEqual(["Aguardando revisão", "Rotinas", "Finalizadas", "Recentes"]);
  expect(group("Aguardando revisão")).toHaveAttribute("data-highlight", "true");
  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(titles(group("Recentes"))).toEqual(["resuma os e-mails"]);
  expect(within(group("Finalizadas")).queryAllByRole("link")).toHaveLength(0);
  expect(screen.getByRole("status")).toHaveTextContent("1 aguardando revisão");
});

test("a thread aguardando resposta mostra Aguardando resposta na linha, fica no grupo da decisao e nao dispara releitura automatica", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install({
      "agent-runs": [agentRunFixture({ id: "r9", threadId: "t-ask", conversationId: "t-ask", prompt: "qual o dia?", status: "awaiting_user", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" })],
      "agent-threads": [threadFixture({ id: "t-ask", kind: "chat", situation: "reserved" })],
    });
    render(<ThreadsScreen userId="user-1" />);
    const reserved = await screen.findByRole("region", { name: "Reservados" });

    // A situacao e a decisao da pessoa (Reservados); o status e o do agente (parou numa pergunta): as duas coisas aparecem juntas.
    expect(within(reserved).getByText("Aguardando resposta")).toBeInTheDocument();
    expect(titles(reserved)).toEqual(["qual o dia?"]);

    const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/threads").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test("a linha mostra o titulo, o projeto, o status da ultima execucao, a contagem e leva ao detalhe da thread", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const row = within(group("Aguardando revisão")).getByRole("link", { name: /organize a semana/ });
  expect(row).toHaveAttribute("href", "/user-1/execucoes/threads/t-review");
  // O status e o da ULTIMA execucao (a que falhou), nao o da primeira.
  expect(within(row).getByText("Falhou")).toBeInTheDocument();
  expect(within(row).getByText("2 execuções")).toBeInTheDocument();
  expect(within(row).getByText("Casa")).toBeInTheDocument();
});

test("a rotina que ainda nao disparou aparece sem status e sem execucoes", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Rotinas" });

  const row = within(group("Rotinas")).getByRole("link", { name: /Backup semanal/ });
  expect(within(row).getByText("Aguardando o primeiro disparo")).toBeInTheDocument();
  expect(within(row).getByText("sem execuções")).toBeInTheDocument();
});

test("a gaveta de Finalizadas abre ao clicar", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Finalizadas" });

  fireEvent.click(screen.getByRole("button", { name: /Finalizadas/ }));

  expect(titles(group("Finalizadas"))).toEqual(["pesquise passagens"]);
});

test("a busca e o filtro por projeto estreitam a lista, e Limpar volta", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  fireEvent.change(screen.getByRole("searchbox", { name: "Buscar threads" }), { target: { value: "e-mails" } });
  expect(screen.getByRole("status")).toHaveTextContent("1 thread no filtro");
  expect(screen.queryByRole("region", { name: "Aguardando revisão" })).toBeNull();
  expect(titles(group("Recentes"))).toEqual(["resuma os e-mails"]);

  fireEvent.click(screen.getByRole("button", { name: "Limpar" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Filtrar por projeto" }), { target: { value: "p-trabalho" } });
  expect(screen.getByRole("status")).toHaveTextContent("1 thread no filtro");
  expect(screen.queryByRole("region", { name: "Rotinas" })).toBeNull();
});

test("sem nenhuma thread o aviso leva ao assistente; lista que nao carrega mostra o erro e Tentar de novo recarrega", async () => {
  install({ "agent-runs": [], "agent-threads": [] });
  const first = render(<ThreadsScreen userId="user-1" />);
  expect(await screen.findByText("Nenhuma execução ainda")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir o assistente" })).toHaveAttribute("href", "/user-1/assistente");
  first.unmount();

  net.authedFetch.mockReset();
  net.authedFetch.mockRejectedValueOnce(new Error("offline"));
  net.authedFetch.mockImplementation(api.authedFetch);
  net.authedFetch.mockRejectedValueOnce(new Error("offline"));
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});
