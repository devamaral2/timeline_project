import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { type RepositoriesSeed, repositoriesArea } from "@/test/fake-api/external-repositories";
import { projectsArea } from "@/test/fake-api/projects";
import { projectFixture } from "@/test/project-fixture";
import { ProjectsScreen } from "./ProjectsScreen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/projetos",
}));

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const MERGE = { operation: "pull_request.merge", target: "ana/app", action: "Fazer o merge de um pull request" };
const ISSUE = { operation: "issue.create", target: "ana/app", action: "Criar uma issue", freeLine: true };

const BRAID_CODE = {
  id: "p-braid", description: "\nO app do Braid.\nEm vários pacotes.", repository: "ana/braid",
  computers: [{ id: "00000000-0000-4000-8000-000000000001", name: "mesa-linux" }],
};

let api: FakeApi;

async function open(seed: RepositoriesSeed = {}) {
  api = createFakeApi({
    areas: [projectsArea, repositoriesArea(seed)],
    seed: {
      projects: [projectFixture("p-braid", "braid"), projectFixture("p-site", "Site")],
      "project-descriptions": [BRAID_CODE],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<ProjectsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Seus projetos" });
}

beforeEach(() => {
  net.authedFetch.mockReset();
});
afterEach(() => setReadOnly(false));

const grants = () => within(screen.getByRole("region", { name: "O que o agente faz no GitHub sem perguntar" }));
const grantRow = (action: string) => grants().getByText(action).closest("li") as HTMLElement;
const writes = () => api.calls.filter((call) => call.method !== "GET").map(({ method, pathname }) => `${method} ${pathname}`);

test("lista os projetos com a descrição e onde está o código, e leva aos detalhes e ao projeto novo", async () => {
  await open();

  const links = within(screen.getByRole("region", { name: "Seus projetos" })).getAllByRole("link");
  expect(links.map((link) => link.textContent)).toEqual([
    "diarioSem código ligado",
    "braidO app do Braid.ana/braid · Pasta no mesa-linux",
    "SiteSem código ligado",
  ]);
  expect(links[1]).toHaveAttribute("href", "/user-1/projetos/p-braid?de=%2Fuser-1%2Fprojetos");
  expect(screen.getByRole("link", { name: "Novo projeto" })).toHaveAttribute("href", "/user-1/projetos/novo");
});

test("sem nenhuma liberação, a seção do GitHub não aparece", async () => {
  await open();
  await waitFor(() => expect(api.calls.some((call) => call.pathname === "/api/ai/permissions")).toBe(true));
  expect(screen.queryByRole("region", { name: /sem perguntar/ })).toBeNull();
});

test("toda liberação aparece e sai, também a do repositório que não está em projeto nenhum", async () => {
  await open({ chosen: [{ repository: "eu/avulso", public: true }, { repository: "ana/app" }], permissions: [MERGE, { ...ISSUE, public: null }] });

  await screen.findByRole("region", { name: "O que o agente faz no GitHub sem perguntar" });
  expect(grants().getAllByRole("listitem")).toHaveLength(4);
  const loose = grants().getByText(/eu\/avulso/).closest("li") as HTMLElement;
  expect(loose).toHaveTextContent("Trabalha sozinho");
  expect(loose).toHaveTextContent("Repositório público: o agente pode publicar nele sem perguntar.");
  expect(grantRow(MERGE.action)).toHaveTextContent("ana/app · desde 26/12/2026");
  expect(grantRow(ISSUE.action)).toHaveTextContent("Não deu para conferir se é público.");
  expect(grantRow(ISSUE.action)).toHaveTextContent("O agente também trabalha sozinho neste repositório");
  expect(grantRow(MERGE.action)).not.toHaveTextContent("O agente também");

  fireEvent.click(screen.getByRole("button", { name: "Remover Trabalha sozinho em ana/app" }));
  await waitFor(() => expect(grantRow(ISSUE.action)).not.toHaveTextContent("O agente também"));
  fireEvent.click(screen.getByRole("button", { name: "Remover Trabalha sozinho em eu/avulso" }));
  await waitFor(() => expect(grants().getAllByRole("listitem")).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: `Remover ${MERGE.action} em ana/app` }));
  await waitFor(() => expect(grants().getAllByRole("listitem")).toHaveLength(1));
  expect(screen.getByText(`Permissão removida: “${MERGE.action}” em ana/app.`)).toHaveAttribute("role", "status");

  expect(writes()).toEqual([
    "DELETE /api/ai/repositories/ana/app", "DELETE /api/ai/repositories/eu/avulso", "DELETE /api/ai/permissions/github/pull_request.merge/ana/app",
  ]);
});

test("a falha ao remover fica escrita, e a linha continua", async () => {
  await open({ permissions: [MERGE] });
  await screen.findByText(MERGE.action);
  api.failNext("DELETE", "/api/ai/permissions/github/pull_request.merge/ana/app", 500);

  fireEvent.click(grants().getByRole("button", { name: /Remover Fazer o merge/ }));

  expect(await grants().findByRole("alert")).toHaveTextContent("Não foi possível remover");
  expect(grantRow(MERGE.action)).toBeInTheDocument();
});

test("a permissão removida sai mesmo se a tela releu enquanto a remoção ia", async () => {
  await open({ permissions: [MERGE, ISSUE] });
  await screen.findByText(MERGE.action);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  net.authedFetch.mockImplementation(async (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") await held;
    return api.authedFetch(input, init);
  });

  fireEvent.click(grants().getByRole("button", { name: /Remover Fazer o merge/ }));
  await act(async () => { await currentPullRefresh()?.(); });
  release();

  await waitFor(() => expect(grants().queryByText(MERGE.action)).toBeNull());
});

test("não ler as permissões é dito na tela, em vez de parecer que não há nenhuma", async () => {
  api = createFakeApi({ areas: [projectsArea, repositoriesArea({ permissions: [MERGE] })] });
  api.failNext("GET", "/api/ai/permissions", 503);
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<ProjectsScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar as permissões do agente no GitHub.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByText(MERGE.action)).toBeInTheDocument();
});

test("a falha da lista diz o que houve e tenta de novo", async () => {
  api = createFakeApi({ areas: [projectsArea, repositoriesArea()] });
  api.failNext("GET", "/api/projects", 503);
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<ProjectsScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar os projetos.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("link", { name: /diario/ })).toBeInTheDocument();
});

test("a sessão vencida pede para entrar de novo, e quem veio pelo link da agenda nada lê", async () => {
  net.authedFetch.mockRejectedValue(new ApiError(401, "expirou"));
  const view = render(<ProjectsScreen userId="user-1" />);
  expect(await screen.findByText(/Sua sessão venceu/)).toBeInTheDocument();
  view.unmount();

  net.authedFetch.mockClear();
  setReadOnly(true);
  render(<ProjectsScreen userId="user-1" />);
  expect(screen.getByText(/Só quem entrou na própria conta/)).toBeInTheDocument();
  expect(net.authedFetch).not.toHaveBeenCalled();
});
