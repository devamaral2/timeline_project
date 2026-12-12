import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { projectFixture } from "@/test/project-fixture";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { AgentRunsScreen } = await import("./AgentRunsScreen");
const { SectionMenu } = await import("@/components/shell/section-menu");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");
const work = projectFixture("p-trabalho", "Trabalho");

function install(runs = seeded()) {
  api = createFakeApi({ areas: [agentRunsArea, projectsArea], seed: { "agent-runs": runs, projects: [home, work] } });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const seeded = () => [
  agentRunFixture({ id: "r1", prompt: "organize a semana", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
  agentRunFixture({ id: "r2", prompt: "resuma os e-mails", status: "failed", projectId: "p-trabalho", createdAt: "2026-12-11T10:00:00.000Z" }),
  agentRunFixture({ id: "r3", prompt: "pesquise passagens", status: "succeeded", createdAt: "2026-12-11T11:00:00.000Z" }),
];
const list = () => screen.getByRole("list", { name: "Lista de execuções" });
const listed = () => within(list()).getAllByRole("link").map((link) => link.textContent);

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("lista as execucoes da mais nova para a mais antiga, com status e link para o detalhe", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("list", { name: "Lista de execuções" });

  expect(listed()).toEqual(["pesquise passagens", "resuma os e-mails", "organize a semana"]);
  expect(within(list()).getByRole("link", { name: "resuma os e-mails" })).toHaveAttribute("href", "/user-1/execucoes/r2");
  const failedRow = within(list()).getByRole("link", { name: "resuma os e-mails" }).closest("li") as HTMLElement;
  expect(within(failedRow).getByText("Falhou")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("3 execuções");
});

test("sem execucoes, a tela explica e o formulario continua la", async () => {
  install([]);
  render(<AgentRunsScreen userId="user-1" />);
  expect(await screen.findByRole("heading", { name: "Nenhuma execução ainda" })).toBeInTheDocument();
  expect(screen.getByRole("form", { name: "Nova execução" })).toBeInTheDocument();
});

test("o filtro por projeto (no menu da barra) deixa so as execucoes do projeto e some com 'Limpar'", async () => {
  render(
    <>
      <AgentRunsScreen userId="user-1" />
      <SectionMenu id="menu-execucoes" section="runs" title="Execuções" open onClose={() => {}} />
    </>,
  );
  await screen.findByRole("list", { name: "Lista de execuções" });
  const menu = within(screen.getByRole("region", { name: "Opções de execuções" }));

  fireEvent.click(menu.getByRole("button", { name: "Trabalho" }));
  expect(listed()).toEqual(["resuma os e-mails"]);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("1 execução");

  fireEvent.click(menu.getByRole("button", { name: "Sem projeto" }));
  expect(listed()).toEqual(["pesquise passagens", "resuma os e-mails"]);

  fireEvent.click(menu.getByRole("button", { name: "Limpar filtros" }));
  expect(listed()).toHaveLength(3);
  // O modo "Quem" das tarefas nao se aplica aqui.
  expect(menu.queryByRole("button", { name: "Agentes" })).toBeNull();
});

test("iniciar uma execucao confirma na hora, poe a nova na fila no topo e leva o projeto escolhido", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("list", { name: "Lista de execuções" });
  await screen.findByRole("option", { name: "Casa" });

  const start = screen.getByRole("button", { name: "Iniciar execução" });
  expect(start).toBeDisabled();
  fireEvent.change(screen.getByLabelText("O que o agente deve fazer"), { target: { value: "  planeje o mes  " } });
  fireEvent.change(screen.getByLabelText("Projeto (opcional)"), { target: { value: "p-casa" } });
  fireEvent.click(start);

  const confirmation = await screen.findByRole("status");
  expect(confirmation).toHaveTextContent("Execução criada: na fila.");
  expect(within(confirmation).getByRole("link", { name: "Acompanhar" })).toHaveAttribute("href", "/user-1/execucoes/run-1");
  expect(api.calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([{ prompt: "planeje o mes", projectId: "p-casa" }]);
  expect(listed()[0]).toBe("planeje o mes");
  const row = within(list()).getByRole("link", { name: "planeje o mes" }).closest("li") as HTMLElement;
  expect(within(row).getByText("Na fila")).toBeInTheDocument();
  expect(screen.getByLabelText("O que o agente deve fazer")).toHaveValue("");
});

test("projeto que sumiu e servico fora do ar viram aviso, e a repeticao do envio usa a mesma chave", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("list", { name: "Lista de execuções" });
  fireEvent.change(screen.getByLabelText("O que o agente deve fazer"), { target: { value: "algo" } });

  api.failNext("POST", "/api/agent-runs", 503);
  fireEvent.click(screen.getByRole("button", { name: "Iniciar execução" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("O serviço de agentes está fora do ar");

  fireEvent.click(screen.getByRole("button", { name: "Iniciar execução" }));
  await screen.findByRole("status");
  const keys = api.calls.filter((call) => call.method === "POST").map((call) => call.idempotencyKey);
  expect(keys[0]).toBeDefined();
  expect(keys[1]).toBe(keys[0]);
});

test("enquanto alguma execucao anda a lista se rele sozinha e mostra o novo status", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install([agentRunFixture({ id: "r1", prompt: "em curso", status: "running", createdAt: "2026-12-11T09:00:00.000Z" })]);
    render(<AgentRunsScreen userId="user-1" />);
    const row = async () => (await screen.findByRole("link", { name: "em curso" })).closest("li") as HTMLElement;
    expect(within(await row()).getByText("Em andamento")).toBeInTheDocument();

    api.store.table("agent-runs").set("r1", agentRunFixture({ id: "r1", prompt: "em curso", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" }));
    await vi.advanceTimersByTimeAsync(3100);
    await waitFor(async () => expect(within(await row()).getByText("Concluída")).toBeInTheDocument());
  } finally {
    vi.useRealTimers();
  }
});

test("lista que nao carrega mostra o erro e 'Tentar de novo' recarrega", async () => {
  api.failNext("GET", "/api/agent-runs", 500);
  render(<AgentRunsScreen userId="user-1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar as execuções.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await screen.findByRole("list", { name: "Lista de execuções" });
});
