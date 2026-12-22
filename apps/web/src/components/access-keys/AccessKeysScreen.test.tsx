import { mcpSetups } from "@repo/contracts/access-key";
import type { AccessKeySummary, CreatedAccessKey } from "@repo/contracts/access-key";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/chaves-de-acesso",
}));

const client = vi.hoisted(() => ({ listAccessKeys: vi.fn(), createAccessKey: vi.fn(), revokeAccessKey: vi.fn() }));
vi.mock("@/lib/access-keys/access-keys-client", async (original) => ({ ...(await original<object>()), ...client }));

const { AccessKeysScreen } = await import("./AccessKeysScreen");
const { CreationLimitError } = await import("@/lib/access-keys/access-keys-client");

const MCP_URL = "https://api.braidapp.site/mcp";
const SECRET = "bak_segredo-que-so-aparece-uma-vez";

const used: AccessKeySummary = { id: "key-1", name: "notebook", lastFour: "a1b2", createdAt: "2026-12-01T12:00:00Z", expiresAt: null, lastUsedAt: "2026-12-20T15:00:00Z" };
const expired: AccessKeySummary = { id: "key-2", name: "antigo", lastFour: "c3d4", createdAt: "2026-01-01T12:00:00Z", expiresAt: "2026-02-01T12:00:00Z", lastUsedAt: null };
const created: CreatedAccessKey = { id: "key-3", name: "agente novo", lastFour: "veze", createdAt: "2026-12-21T12:00:00Z", expiresAt: null, lastUsedAt: null, key: SECRET };

const writeText = vi.fn<(value: string) => Promise<void>>();

beforeEach(() => {
  for (const fn of Object.values(client)) fn.mockReset();
  client.listAccessKeys.mockResolvedValue({ keys: [used, expired], mcpUrl: MCP_URL });
  client.createAccessKey.mockResolvedValue(created);
  client.revokeAccessKey.mockResolvedValue(undefined);
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
});
afterEach(() => {
  setReadOnly(false);
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const region = (name: string) => screen.getByRole("region", { name });

async function createKey(name = "agente novo") {
  await screen.findByRole("region", { name: "Suas chaves" });
  client.listAccessKeys.mockResolvedValue({ keys: [{ ...created, key: undefined }, used, expired], mcpUrl: MCP_URL });
  fireEvent.change(screen.getByRole("textbox", { name: "Nome da chave" }), { target: { value: name } });
  fireEvent.submit(screen.getByRole("form", { name: "Criar chave" }));
  return screen.findByRole("region", { name: "Sua chave nova" });
}

test("a lista mostra nome, final, criação, validade e último uso, e marca a chave vencida", async () => {
  render(<AccessKeysScreen userId="user-1" />);

  expect(screen.getByText("Carregando chaves…")).toBeInTheDocument();
  const list = await screen.findByRole("region", { name: "Suas chaves" });
  const [first, second] = within(list).getAllByRole("listitem");
  expect(first).toHaveTextContent("notebook");
  expect(first).toHaveTextContent("termina em a1b2");
  expect(first).toHaveTextContent("Criada em 01/12/2026");
  expect(first).toHaveTextContent("Não vence");
  expect(first).toHaveTextContent("Último uso: 20/12/2026");
  expect(first).not.toHaveTextContent("Vencida");
  expect(second).toHaveTextContent("Vencida em 01/02/2026");
  expect(second).toHaveTextContent("Nunca usada");
});

test("sem chave nenhuma, diz o que fazer e não mostra configuração", async () => {
  client.listAccessKeys.mockResolvedValue({ keys: [], mcpUrl: MCP_URL });
  render(<AccessKeysScreen userId="user-1" />);

  expect(await screen.findByText("Você ainda não tem nenhuma chave. Crie a primeira para ligar o seu agente.")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Configuração pronta" })).not.toBeInTheDocument();
});

test("com chave na lista, a configuração pronta traz o espaço reservado nas três formas", async () => {
  render(<AccessKeysScreen userId="user-1" />);

  const config = await screen.findByRole("region", { name: "Configuração pronta" });
  for (const setup of mcpSetups(MCP_URL, null)) {
    expect(within(config).getByRole("heading", { name: setup.title })).toBeInTheDocument();
    fireEvent.click(within(config).getByRole("button", { name: `Copiar configuração do ${setup.title}` }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(setup.text));
  }
});

test("ao criar, mostra a chave uma vez, com aviso, leva o foco a ela e a copia com a configuração já preenchida", async () => {
  render(<AccessKeysScreen userId="user-1" />);

  const panel = await createKey();

  expect(client.createAccessKey).toHaveBeenCalledWith({ name: "agente novo" });
  // O foco vem de um efeito, depois de o painel aparecer: com a maquina ocupada ele ainda nao rodou.
  await waitFor(() => expect(within(panel).getByRole("button", { name: "Copiar chave" })).toHaveFocus());
  expect(within(panel).getByRole("button", { name: "Copiar chave" })).toHaveAccessibleDescription("Copie agora: esta chave não será mostrada de novo.");
  expect(within(panel).getByRole("textbox", { name: "Chave nova" })).toHaveValue(SECRET);
  expect(panel).toHaveTextContent("Copie agora: esta chave não será mostrada de novo.");

  fireEvent.click(within(panel).getByRole("button", { name: "Copiar chave" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Chave copiada"));
  expect(writeText).toHaveBeenLastCalledWith(SECRET);

  for (const setup of mcpSetups(MCP_URL, SECRET)) {
    fireEvent.click(screen.getByRole("button", { name: `Copiar configuração do ${setup.title}` }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(`Configuração do ${setup.title} copiada`));
    expect(writeText).toHaveBeenLastCalledWith(setup.text);
  }
});

test("a chave inteira não vai para o endereço, o armazenamento nem o log, e some ao fechar ou ao sair da página", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
  const { unmount } = render(<AccessKeysScreen userId="user-1" />);

  await createKey();
  expect(window.location.href).not.toContain(SECRET);
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET);
  expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(SECRET);

  fireEvent.click(screen.getByRole("button", { name: "Já guardei a chave" }));
  expect(screen.queryByRole("region", { name: "Sua chave nova" })).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain(SECRET);

  await createKey();
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  expect(document.body.innerHTML).not.toContain(SECRET);

  unmount();
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Suas chaves" });
  expect(document.body.innerHTML).not.toContain(SECRET);
  for (const spy of logs) spy.mockRestore();
});

test("a validade escolhida vai como data", async () => {
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Suas chaves" });

  fireEvent.change(screen.getByRole("combobox", { name: "Validade" }), { target: { value: "30-days" } });
  await createKey();

  const { expiresAt } = client.createAccessKey.mock.calls[0][0] as { expiresAt: string };
  expect(Math.round((Date.parse(expiresAt) - Date.now()) / 86_400_000)).toBe(30);
});

test("sem nome, pede o nome e não cria", async () => {
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Suas chaves" });

  fireEvent.change(screen.getByRole("textbox", { name: "Nome da chave" }), { target: { value: "   " } });
  fireEvent.submit(screen.getByRole("form", { name: "Criar chave" }));

  expect(screen.getByRole("alert")).toHaveTextContent("Dê um nome para a chave.");
  expect(client.createAccessKey).not.toHaveBeenCalled();
});

test("limite de criação atingido diz quanto esperar; falha de rede tem outro texto e mantém o nome", async () => {
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Suas chaves" });
  const name = screen.getByRole("textbox", { name: "Nome da chave" });
  fireEvent.change(name, { target: { value: "mais uma" } });

  client.createAccessKey.mockRejectedValueOnce(new CreationLimitError(1800));
  fireEvent.submit(screen.getByRole("form", { name: "Criar chave" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Você criou chaves demais em pouco tempo. Espere 30 minutos e tente de novo."));

  client.createAccessKey.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fireEvent.submit(screen.getByRole("form", { name: "Criar chave" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível criar a chave. Confira a internet e tente de novo."));
  expect(name).toHaveValue("mais uma");
});

test("erro de rede na lista tem texto próprio e deixa tentar de novo", async () => {
  client.listAccessKeys.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(<AccessKeysScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível falar com o servidor. Confira a internet e tente de novo.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("region", { name: "Suas chaves" })).toBeInTheDocument();
});

test.each([
  ["na leitura", () => client.listAccessKeys.mockRejectedValue(new ApiError(401, "x")), async () => undefined],
  ["ao criar", () => client.createAccessKey.mockRejectedValue(new ApiError(401, "x")), async () => {
    await screen.findByRole("region", { name: "Suas chaves" });
    fireEvent.change(screen.getByRole("textbox", { name: "Nome da chave" }), { target: { value: "x" } });
    fireEvent.submit(screen.getByRole("form", { name: "Criar chave" }));
  }],
])("sessão vencida %s tem texto próprio e leva a entrar de novo", async (_when, arrange, act_) => {
  arrange();
  render(<AccessKeysScreen userId="user-1" />);
  await act_();

  expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão venceu. Entre de novo para ver as suas chaves.");
  expect(screen.getByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("revogar pede confirmação, com o foco em Cancelar, e a chave sai da lista", async () => {
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Suas chaves" });

  fireEvent.click(screen.getByRole("button", { name: "Revogar notebook" }));
  expect(client.revokeAccessKey).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveAccessibleDescription(/para de funcionar na hora/);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.getByRole("button", { name: "Revogar notebook" })).toHaveFocus();

  client.listAccessKeys.mockResolvedValue({ keys: [expired], mcpUrl: MCP_URL });
  fireEvent.click(screen.getByRole("button", { name: "Revogar notebook" }));
  fireEvent.click(screen.getByRole("button", { name: "Revogar agora" }));

  await waitFor(() => expect(client.revokeAccessKey).toHaveBeenCalledWith("key-1"));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Chave notebook revogada"));
  await waitFor(() => expect(within(region("Suas chaves")).getAllByRole("listitem")).toHaveLength(1));
  expect(document.activeElement).not.toBe(document.body);
});

test("se revogar falhar, avisa que a chave continua valendo", async () => {
  client.revokeAccessKey.mockRejectedValue(new TypeError("Failed to fetch"));
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Suas chaves" });

  fireEvent.click(screen.getByRole("button", { name: "Revogar notebook" }));
  fireEvent.click(screen.getByRole("button", { name: "Revogar agora" }));

  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível revogar a chave. Ela continua valendo: tente de novo."));
  expect(within(region("Suas chaves")).getAllByRole("listitem")).toHaveLength(2);
});

test("o puxar para atualizar relê a lista, e o último uso muda", async () => {
  client.listAccessKeys.mockResolvedValue({ keys: [{ ...used, lastUsedAt: null }], mcpUrl: MCP_URL });
  render(<AccessKeysScreen userId="user-1" />);
  await screen.findByText(/Nunca usada/);

  client.listAccessKeys.mockResolvedValue({ keys: [used], mcpUrl: MCP_URL });
  await act(async () => { await currentPullRefresh()?.(); });

  expect(screen.getByText(/Último uso: 20\/12\/2026/)).toBeInTheDocument();
});

test("quem abriu o link da agenda não vê as chaves", async () => {
  setReadOnly(true);
  render(<AccessKeysScreen userId="user-1" />);

  expect(screen.getByText("Só quem entrou na própria conta vê as chaves de acesso.")).toBeInTheDocument();
  expect(screen.queryByRole("form", { name: "Criar chave" })).not.toBeInTheDocument();
  expect(client.listAccessKeys).not.toHaveBeenCalled();
});
