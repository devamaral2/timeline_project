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
const { resetRunSituations } = await import("@/lib/agent-runs/run-situation");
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
const drawer = (name: string) => screen.getByRole("region", { name });
const titles = (region: HTMLElement) => within(region).getAllByRole("link").map((link) => link.querySelector("[data-part=title]")?.textContent);

beforeEach(() => {
  net.authedFetch.mockReset();
  resetRunSituations();
  install();
});

test("o historico separa o que terminou em gavetas pela situacao: tudo nasce Para revisao e a de Revisadas vem recolhida", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });

  expect(titles(drawer("Para revisão"))).toEqual(["pesquise passagens", "resuma os e-mails", "organize a semana"]);
  expect(screen.queryByRole("region", { name: "Revisadas" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("3 para revisão");
  const row = within(drawer("Para revisão")).getByRole("link", { name: /resuma os e-mails/ });
  expect(row).toHaveAttribute("href", "/user-1/execucoes/r2");
  expect(within(row).getByText("Falhou")).toBeInTheDocument();
  expect(within(row).getByText("Agente")).toBeInTheDocument();
});

test("mudar a situacao pelo glifo move a execucao de gaveta e o resumo acompanha", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });

  fireEvent.click(screen.getByRole("button", { name: /Mudar a condição de “resuma os e-mails”/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Para depois" }));

  expect(titles(drawer("Para depois"))).toEqual(["resuma os e-mails"]);
  expect(titles(drawer("Para revisão"))).toEqual(["pesquise passagens", "organize a semana"]);
  expect(screen.getByRole("status")).toHaveTextContent("2 para revisão · 1 para depois");

  // Revisadas abre recolhida: a execucao movida para la some da vista ate a gaveta ser aberta.
  fireEvent.click(screen.getByRole("button", { name: /Mudar a condição de “organize a semana”/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Revisadas" }));
  expect(screen.getByRole("button", { name: /Revisadas/ })).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(screen.getByRole("button", { name: /Revisadas/ }));
  expect(titles(drawer("Revisadas"))).toEqual(["organize a semana"]);
});

const putCalls = () => api.calls.filter((call) => call.method === "PUT");
const listCalls = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/agent-runs");

test("mudar a situacao grava no servidor (PUT da execucao) e relê a lista, que passa a trazer o que o servidor guardou", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });
  const reads = listCalls().length;

  fireEvent.click(screen.getByRole("button", { name: /Mudar a condição de “resuma os e-mails”/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Para depois" }));

  await waitFor(() => expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([["/api/agent-runs/r2/situation", { situation: "bookmarked" }]]));
  await waitFor(() => expect(listCalls().length).toBe(reads + 1));
  expect(api.store.table<{ meta: { situation?: string } }>("agent-runs").get("r2")?.meta.situation).toBe("bookmarked");
  expect(titles(drawer("Para depois"))).toEqual(["resuma os e-mails"]);
  expect(window.localStorage.getItem("braid.agent-run-situations.v1")).toBeNull();
});

test("um valor velho do servidor na lista nao desfaz a escolha da pessoa, e o que o servidor decide depois vale", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });
  // O servidor guarda "Revisadas" para a execucao antes da pessoa escolher outra coisa: a lista em tela e a velha.
  const runs = api.store.table<ReturnType<typeof agentRunFixture>>("agent-runs");
  runs.set("r2", { ...(runs.get("r2") as ReturnType<typeof agentRunFixture>), meta: { situation: "reviewed" } });

  fireEvent.click(screen.getByRole("button", { name: /Mudar a condição de “resuma os e-mails”/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Para depois" }));

  await waitFor(() => expect(titles(drawer("Para depois"))).toEqual(["resuma os e-mails"]));
  await waitFor(() => expect(listCalls().length).toBeGreaterThan(1));
  expect(screen.queryByRole("region", { name: "Revisadas" })).toBeNull();
  expect(titles(drawer("Para depois"))).toEqual(["resuma os e-mails"]);
});

test("se o servidor recusa a escolha, a execucao volta para a gaveta de antes e a tela avisa", async () => {
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });
  api.failNext("PUT", "/api/agent-runs/r2/situation", 500);

  fireEvent.click(screen.getByRole("button", { name: /Mudar a condição de “resuma os e-mails”/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Para depois" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a condição");
  expect(titles(drawer("Para revisão"))).toEqual(["pesquise passagens", "resuma os e-mails", "organize a semana"]);
  expect(screen.queryByRole("region", { name: "Para depois" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("3 para revisão");
});

test("o que ainda anda fica na faixa Em andamento, que se oculta, e nao entra nas gavetas", async () => {
  install([...seeded(), agentRunFixture({ id: "r4", prompt: "em curso", status: "running", createdAt: "2026-12-11T12:00:00.000Z" })]);
  render(<AgentRunsScreen userId="user-1" />);
  const strip = await screen.findByRole("region", { name: "Execuções em andamento" });

  expect(within(strip).getByRole("link", { name: /em curso/ })).toHaveAttribute("href", "/user-1/execucoes/r4");
  expect(within(drawer("Para revisão")).queryByText("em curso")).toBeNull();
  fireEvent.click(within(strip).getByRole("button", { name: "Ocultar" }));
  expect(within(strip).queryByRole("link")).toBeNull();
});

test("registro automatico (conteudo salvo) nao tem situacao: vai para Revisadas, com ponto no lugar do glifo", async () => {
  install([agentRunFixture({ id: "s1", prompt: "Artigo guardado", kind: "save-content", status: "succeeded" })]);
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Revisadas" });
  fireEvent.click(screen.getByRole("button", { name: /Revisadas/ }));
  expect(within(drawer("Revisadas")).getByText("Conteúdo")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Mudar a condição/ })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Tudo revisado");
});

test("sem execucoes, a tela explica e leva ao assistente", async () => {
  install([]);
  render(<AgentRunsScreen userId="user-1" />);
  expect(await screen.findByRole("heading", { name: "Nenhuma execução ainda" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir o assistente" })).toHaveAttribute("href", "/user-1/assistente");
  expect(screen.getByRole("link", { name: "Nova conversa" })).toHaveAttribute("href", "/user-1/assistente");
});

test("o filtro por projeto (no menu da barra) deixa so as execucoes do projeto e some com 'Limpar'", async () => {
  render(
    <>
      <AgentRunsScreen userId="user-1" />
      <SectionMenu id="menu-execucoes" section="runs" title="Execuções" open onClose={() => {}} />
    </>,
  );
  await screen.findByRole("region", { name: "Para revisão" });
  const menu = within(screen.getByRole("region", { name: "Opções de execuções" }));

  fireEvent.click(menu.getByRole("button", { name: "Trabalho" }));
  expect(titles(drawer("Para revisão"))).toEqual(["resuma os e-mails"]);
  expect(screen.getByRole("status")).toHaveTextContent("1 execução no filtro");

  fireEvent.click(menu.getByRole("button", { name: "Sem projeto" }));
  expect(titles(drawer("Para revisão"))).toEqual(["pesquise passagens", "resuma os e-mails"]);

  fireEvent.click(menu.getByRole("button", { name: "Limpar filtros" }));
  expect(titles(drawer("Para revisão"))).toHaveLength(3);
});

test("a busca do menu olha o pedido e o motivo da falha; o filtro por tipo estreita", async () => {
  install([...seeded(), agentRunFixture({ id: "d1", prompt: "Publicar 2.4.1", kind: "deploy", status: "failed", error: "timeout no lock", createdAt: "2026-12-11T12:00:00.000Z" })]);
  render(
    <>
      <AgentRunsScreen userId="user-1" />
      <SectionMenu id="menu-execucoes" section="runs" title="Execuções" open onClose={() => {}} />
    </>,
  );
  await screen.findByRole("region", { name: "Para revisão" });
  const menu = within(screen.getByRole("region", { name: "Opções de execuções" }));

  fireEvent.change(menu.getByRole("searchbox"), { target: { value: "LOCK" } });
  expect(titles(drawer("Para revisão"))).toEqual(["Publicar 2.4.1"]);
  expect(within(drawer("Para revisão")).getByText("timeout no lock")).toBeInTheDocument();

  fireEvent.change(menu.getByRole("searchbox"), { target: { value: "" } });
  fireEvent.click(menu.getByRole("button", { name: "Deploy" }));
  expect(titles(drawer("Para revisão"))).toEqual(["Publicar 2.4.1"]);
});

test("enquanto alguma execucao anda a lista se rele sozinha e a execucao passa da faixa para a gaveta", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install([agentRunFixture({ id: "r1", prompt: "em curso", status: "running", createdAt: "2026-12-11T09:00:00.000Z" })]);
    render(<AgentRunsScreen userId="user-1" />);
    await screen.findByRole("region", { name: "Execuções em andamento" });

    api.store.table("agent-runs").set("r1", agentRunFixture({ id: "r1", prompt: "em curso", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" }));
    await vi.advanceTimersByTimeAsync(3100);
    await waitFor(() => expect(titles(drawer("Para revisão"))).toEqual(["em curso"]));
    expect(screen.queryByRole("region", { name: "Execuções em andamento" })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("lista que nao carrega mostra o erro e 'Tentar de novo' recarrega", async () => {
  api.failNext("GET", "/api/agent-runs", 500);
  render(<AgentRunsScreen userId="user-1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar as execuções.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await screen.findByRole("region", { name: "Para revisão" });
});

test("a execucao sem pedido (deploy, agendada, transcricao) ganha o titulo que o servidor guardou em meta.title, na gaveta e na faixa em andamento", async () => {
  install([
    agentRunFixture({ id: "dep-1", kind: "deploy", prompt: "", status: "failed", meta: { title: "Deploy braid 12/12/2026 09:00:05" }, createdAt: "2026-12-11T12:00:00.000Z" }),
    agentRunFixture({ id: "dep-2", kind: "deploy", prompt: "", status: "running", meta: { title: "Deploy braid 12/12/2026 10:00:05" }, createdAt: "2026-12-11T13:00:00.000Z" }),
  ]);
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });

  expect(titles(drawer("Para revisão"))).toEqual(["Deploy braid 12/12/2026 09:00:05"]);
  expect(screen.getByRole("link", { name: /Deploy braid 12\/12\/2026 10:00:05/ })).toHaveAttribute("href", "/user-1/execucoes/dep-2");
});

test("os pedidos avulsos (voz, edicao, edicao de entidade, arquivo do agente, alimento) nao tem gaveta de tarefa: aparecem aqui pelo tipo e abrem a execucao", async () => {
  const kinds = ["voice", "entity-edit", "agent-file-edit", "food-generation"];
  install(kinds.map((kind, index) => agentRunFixture({ id: `k-${kind}`, kind, prompt: `pedido ${kind}`, status: "succeeded", createdAt: `2026-12-11T0${index + 1}:00:00.000Z` })));
  render(<AgentRunsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Para revisão" });

  for (const [label, kind] of [["Voz", "voice"], ["Edição", "entity-edit"], ["Arquivo do agente", "agent-file-edit"], ["Alimento", "food-generation"]]) {
    const row = within(drawer("Para revisão")).getByRole("link", { name: new RegExp(`pedido ${kind}`) });
    expect(row).toHaveAttribute("href", `/user-1/execucoes/k-${kind}`);
    expect(within(row).getByText(label)).toBeInTheDocument();
  }
});
