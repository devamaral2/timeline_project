import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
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

const { ThreadDetailScreen } = await import("./ThreadDetailScreen");

let api: FakeApi;

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea],
    seed: {
      projects: [projectFixture("p-casa", "Casa")],
      "agent-runs": [
        agentRunFixture({ id: "r1", threadId: "t1", conversationId: "t1", prompt: "organize a semana", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
        agentRunFixture({ id: "r2", threadId: "t1", conversationId: "t1", prompt: "agora a de sexta", status: "failed", error: "boom", projectId: "p-casa", createdAt: "2026-12-11T09:30:00.000Z" }),
      ],
      "agent-threads": [threadFixture({ id: "t1", kind: "chat" }), threadFixture({ id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa" })],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const putCalls = () => api.calls.filter((call) => call.method === "PUT");

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("a thread mostra o status da ultima execucao e cada execucao com o proprio status, da mais nova para a mais antiga", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(screen.getByText(/Falhou · 2 execuções/)).toBeInTheDocument();
  const list = screen.getByRole("list", { name: "Execuções da thread" });
  const rows = within(list).getAllByRole("link");
  expect(rows.map((row) => row.getAttribute("href"))).toEqual(["/user-1/execucoes/r2", "/user-1/execucoes/r1"]);
  expect(within(rows[0]).getByText("Falhou")).toBeInTheDocument();
  expect(within(rows[1]).getByText("Concluída")).toBeInTheDocument();
});

test("a thread aguardando resposta mostra o nome curto no topo e o longo nas fatos, sem trocar a situacao nem reler sozinha", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install({
      "agent-runs": [agentRunFixture({ id: "r1", threadId: "t1", conversationId: "t1", prompt: "organize a semana", status: "awaiting_user", projectId: "p-casa" })],
      "agent-threads": [threadFixture({ id: "t1", kind: "chat", situation: "awaiting_review" })],
    });
    render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
    await screen.findByRole("heading", { name: "organize a semana" });

    expect(screen.getByText(/Aguardando resposta · 1 execução/)).toBeInTheDocument();
    const facts = screen.getByLabelText("Fatos da thread");
    expect(within(facts).getByText("Aguardando resposta do usuário")).toBeInTheDocument();
    // A situacao segue sendo a decisao da pessoa: o status novo nao a muda.
    expect(within(facts).getByText("Aguardando revisão")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Aguardando resposta/ })).toHaveAttribute("href", "/user-1/execucoes/r1");

    // Nada anda sozinho nela: a tela nao relê de tempos em tempos (so quem fila ou roda tem releitura automatica).
    const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/threads/t1").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test("Abrir a conversa leva ao chat com a conversa da thread carregada, sem rota de resumo", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });
  const opened: Array<string | undefined> = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail?.conversation?.id);
  window.addEventListener(hubOpenEvent, onOpen);

  expect(screen.queryByRole("link", { name: "Abrir a conversa" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Abrir a conversa" }));
  window.removeEventListener(hubOpenEvent, onOpen);

  expect(opened).toEqual(["t1"]);
});

test("Aguardar revisao, Reservar e Finalizar gravam a decisao na thread (PUT), e tocar no ligado a limpa", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  fireEvent.click(screen.getByRole("button", { name: "Aguardar revisão" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Aguardar revisão" })).toHaveAttribute("aria-pressed", "true"));
  fireEvent.click(screen.getByRole("button", { name: "Reservar" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Reservar" })).toHaveAttribute("aria-pressed", "true"));
  fireEvent.click(screen.getByRole("button", { name: "Finalizar" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Finalizar" })).toHaveAttribute("aria-pressed", "true"));
  fireEvent.click(screen.getByRole("button", { name: "Finalizar" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Finalizar" })).toHaveAttribute("aria-pressed", "false"));

  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([
    ["/api/threads/t1/situation", { situation: "awaiting_review" }],
    ["/api/threads/t1/situation", { situation: "reserved" }],
    ["/api/threads/t1/situation", { situation: "finished" }],
    ["/api/threads/t1/situation", { situation: null }],
  ]);
  expect(screen.getByRole("button", { name: "Limpar" })).toBeDisabled();
});

test("Limpar devolve a thread a Recentes, e a decisao que o servidor recusa volta ao que era e avisa", async () => {
  install({ "agent-threads": [threadFixture({ id: "t1", kind: "chat", situation: "reserved" })] });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });
  expect(screen.getByRole("button", { name: "Reservar" })).toHaveAttribute("aria-pressed", "true");

  net.authedFetch.mockImplementationOnce(async () => { throw new Error("offline"); });
  fireEvent.click(screen.getByRole("button", { name: "Limpar" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a decisão");
  expect(screen.getByRole("button", { name: "Reservar" })).toHaveAttribute("aria-pressed", "true");
});

test("a rotina que ainda nao disparou mostra a thread sem execucoes e leva a tarefa agendada", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  expect(screen.getByText("Esta rotina ainda não disparou.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir a tarefa agendada" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/routine-1");
  expect(screen.getByText("Rotinas")).toBeInTheDocument();
  // Limpar a rotina a deixa em Rotinas: nao ha o que limpar.
  expect(screen.getByRole("button", { name: "Limpar" })).toBeDisabled();
});

test("a thread que nao existe mostra o aviso", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="nao-existe" />);

  expect(await screen.findByText("Thread não encontrada.")).toBeInTheDocument();
});
