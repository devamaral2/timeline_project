import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { setReadOnly } from "@/lib/session/read-only-store";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { repositoriesArea, type RepositoriesSeed } from "@/test/fake-api/external-repositories";
import { RepositoriesScreen } from "./RepositoriesScreen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/repositorios",
}));

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

async function open(seed: RepositoriesSeed = {}) {
  api = createFakeApi({ areas: [repositoriesArea(seed)] });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<RepositoriesScreen userId="user-1" />);
  await screen.findByRole("region", { name: /Repositórios escolhidos/ });
}

beforeEach(() => {
  net.authedFetch.mockReset();
});
afterEach(() => setReadOnly(false));

const chosen = () => within(screen.getByRole("region", { name: /Repositórios escolhidos/ }));
const rowOf = (repository: string) => chosen().getByText(repository).closest("li")!;
const field = () => screen.getByRole("textbox", { name: "Repositório do GitHub" });
const add = (repository: string) => {
  fireEvent.change(field(), { target: { value: repository } });
  fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
};
const writes = () => api.calls.filter((call) => call.method !== "GET").map(({ method, pathname, body }) => ({ method, pathname, body }));

test("diz o que o agente faz sozinho e recomenda o token restrito e a proteção da branch principal", async () => {
  await open();

  const lead = screen.getByRole("region", { name: "Resumo dos repositórios" });
  expect(lead).toHaveTextContent("cria branch agente/…");
  expect(lead).toHaveTextContent("sem perguntar");
  expect(screen.getByText(/token do GitHub restrito/)).toHaveTextContent("proteja a branch principal");
  expect(screen.getByRole("link", { name: "Abrir Provedores" })).toHaveAttribute("href", "/user-1/provedores");
  expect(chosen().getByText(/Nenhum repositório escolhido/)).toBeInTheDocument();
});

test("escolhe um repositório privado direto e o remove", async () => {
  await open();

  add("  Ana/App ");

  await waitFor(() => expect(rowOf("ana/app")).toBeInTheDocument());
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(rowOf("ana/app")).not.toHaveTextContent("Público");
  expect(field()).toHaveValue("");

  fireEvent.click(screen.getByRole("button", { name: "Remover ana/app" }));

  await waitFor(() => expect(chosen().queryByRole("listitem")).toBeNull());
  expect(writes()).toEqual([
    { method: "PUT", pathname: "/api/ai/repositories/Ana/App", body: {} },
    { method: "DELETE", pathname: "/api/ai/repositories/ana/app", body: undefined },
  ]);
});

test("repositório público só entra depois do aviso; cancelar não grava nada", async () => {
  await open({ public: ["ana/aberto"] });

  add("ana/aberto");
  const warning = await screen.findByRole("alertdialog", { name: "Escolher ana/aberto?" });
  expect(warning).toHaveTextContent("O repositório é público: o agente poderá publicar nele sem perguntar.");
  fireEvent.click(within(warning).getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(chosen().queryByRole("listitem")).toBeNull();

  add("ana/aberto");
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Escolher mesmo assim" }));

  await waitFor(() => expect(rowOf("ana/aberto")).toHaveTextContent("Público: o agente pode publicar nele sem perguntar."));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(writes().map((call) => call.body)).toEqual([{}, {}, { confirmed: true }]);
});

test("sem dar para conferir se é público, avisa antes de gravar", async () => {
  await open({ unknown: ["ana/sumido"] });

  add("ana/sumido");

  const warning = await screen.findByRole("alertdialog");
  expect(warning).toHaveTextContent("Não deu para conferir se o repositório é público.");
  expect(warning).toHaveTextContent("publicar nele sem perguntar");
  fireEvent.click(within(warning).getByRole("button", { name: "Escolher mesmo assim" }));
  await waitFor(() => expect(rowOf("ana/sumido")).toHaveTextContent("Não deu para conferir se é público."));
});

test("o que não é dono/nome não sai do navegador", async () => {
  await open();

  for (const value of ["app", "ana/app/extra", "ana/..", "https://github.com/ana/app"]) {
    add(value);
    expect(screen.getByRole("alert")).toHaveTextContent("Escreva como dono/nome");
  }
  expect(writes()).toEqual([]);
});

test("a falha ao escolher ou remover fica dita na tela, sem tirar o que foi digitado nem a linha", async () => {
  await open({ chosen: [{ repository: "ana/app" }] });
  api.failNext("PUT", "/api/ai/repositories/ana/outro", 503);
  api.failNext("DELETE", "/api/ai/repositories/ana/app", 503);

  add("ana/outro");
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível escolher o repositório.");
  expect(field()).toHaveValue("ana/outro");

  fireEvent.click(screen.getByRole("button", { name: "Remover ana/app" }));
  await waitFor(() => expect(screen.getByText("Não foi possível remover ana/app. Tente de novo.")).toBeInTheDocument());
  expect(rowOf("ana/app")).toBeInTheDocument();
});

test("a sessão vencida pede para entrar de novo, e quem veio pelo link da agenda nada lê", async () => {
  net.authedFetch.mockRejectedValue(new ApiError(401, "expirou"));
  const view = render(<RepositoriesScreen userId="user-1" />);
  expect(await screen.findByText(/Sua sessão venceu/)).toBeInTheDocument();
  view.unmount();

  net.authedFetch.mockClear();
  setReadOnly(true);
  render(<RepositoriesScreen userId="user-1" />);
  expect(screen.getByText(/Só quem entrou na própria conta/)).toBeInTheDocument();
  expect(net.authedFetch).not.toHaveBeenCalled();
});

const granted = () => within(screen.getByRole("region", { name: /Sempre permitidas/ }));
const grantedRow = (action: string) => granted().getByText(action).closest("li")!;
const MERGE = { operation: "pull_request.merge", target: "ana/app", action: "Fazer o merge de um pull request" };
const ISSUE = { operation: "issue.create", target: "ana/app", action: "Criar uma issue", freeLine: true };

test("lista o que foi sempre permitido com a operação, o repositório e a data, e remove uma linha só", async () => {
  await open({ permissions: [MERGE, { ...ISSUE, target: "ana/outro", public: true }, { ...ISSUE, target: "ana/talvez", action: "Comentar um pull request", public: null }] });

  expect(screen.getByRole("region", { name: /Sempre permitidas/ })).toHaveTextContent("Cada linha libera só aquela ação naquele repositório,");
  expect(grantedRow(MERGE.action)).toHaveTextContent("ana/app");
  expect(grantedRow(MERGE.action)).toHaveTextContent("desde 26/12/2026");
  expect(grantedRow(ISSUE.action)).toHaveTextContent("Repositório público: o agente pode fazer isto nele sem perguntar.");
  expect(grantedRow("Comentar um pull request")).toHaveTextContent("Não deu para conferir se é público.");
  expect(grantedRow(MERGE.action)).not.toHaveTextContent("público");

  fireEvent.click(granted().getByRole("button", { name: "Remover Fazer o merge de um pull request em ana/app" }));

  await waitFor(() => expect(granted().queryByText(MERGE.action)).toBeNull());
  expect(grantedRow(ISSUE.action)).toBeInTheDocument();
  expect(writes()).toEqual([{ method: "DELETE", pathname: "/api/ai/permissions/github/pull_request.merge/ana/app", body: undefined }]);
  expect(screen.getByRole("status")).toHaveTextContent("o agente volta a perguntar");
});

test("avisa quando o repositório escolhido também libera a linha, e remover o repositório não apaga as permissões", async () => {
  await open({ chosen: [{ repository: "ana/app" }], permissions: [MERGE, ISSUE] });
  const stillFree = /O repositório também está escolhido: remover esta linha não faz o agente voltar a perguntar\./;
  expect(grantedRow(ISSUE.action)).toHaveTextContent(stillFree);
  expect(grantedRow(MERGE.action)).not.toHaveTextContent(stillFree);

  fireEvent.click(screen.getByRole("button", { name: "Remover ana/app" }));

  await waitFor(() => expect(chosen().queryByText("ana/app")).toBeNull());
  expect(grantedRow(ISSUE.action)).not.toHaveTextContent(stillFree);
  expect(grantedRow(MERGE.action)).toBeInTheDocument();
});

test("sem nada sempre permitido, diz como se ganha uma linha", async () => {
  await open();

  expect(granted().getByText(/Nada sempre permitido/)).toHaveTextContent("“Sempre permitir neste repositório”");
});

test("a falha ao remover uma permissão fica escrita, e a linha continua", async () => {
  await open({ permissions: [MERGE] });
  api.failNext("DELETE", "/api/ai/permissions/github/pull_request.merge/ana/app", 500);

  fireEvent.click(granted().getByRole("button", { name: /Remover Fazer o merge/ }));

  expect(await granted().findByRole("alert")).toHaveTextContent("Não foi possível remover");
  expect(grantedRow(MERGE.action)).toBeInTheDocument();
});

test("a permissão removida sai da lista mesmo se a tela releu enquanto a remoção ia", async () => {
  await open({ permissions: [MERGE] });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  net.authedFetch.mockImplementation(async (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") await held;
    return api.authedFetch(input, init);
  });

  fireEvent.click(granted().getByRole("button", { name: /Remover Fazer o merge/ }));
  await act(async () => { await currentPullRefresh()?.(); });
  release();

  await waitFor(() => expect(granted().queryByText(MERGE.action)).toBeNull());
});
