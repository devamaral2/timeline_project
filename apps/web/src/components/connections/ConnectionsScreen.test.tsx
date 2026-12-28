import type { ComposioConnectionsDto, ComposioKeyFormDto, ComposioToolkitDto } from "@repo/contracts";
import type { VaultKeyDto } from "@repo/contracts/vault";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiRequestError } from "@/lib/api/client-request";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/conexoes",
}));

const api = vi.hoisted(() => ({
  listConnections: vi.fn(),
  searchConnectionToolkits: vi.fn(),
  startConnection: vi.fn(),
  connectWithKey: vi.fn(),
  deleteConnection: vi.fn(),
}));
vi.mock("@/lib/api/connections", () => api);
const vault = vi.hoisted(() => ({ listVaultKeys: vi.fn(), saveVaultKey: vi.fn(), deleteVaultKey: vi.fn() }));
vi.mock("@/lib/api/vault", async (original) => ({ ...(await original<typeof import("@/lib/api/vault")>()), ...vault }));

const { ConnectionsScreen, returnNotice } = await import("./ConnectionsScreen");

const gmail: ComposioToolkitDto = { slug: "gmail", name: "Gmail", logo: null, description: "E-mail do Google" };
const notion: ComposioToolkitDto = { slug: "notion", name: "Notion", logo: null, description: null };
const exa: ComposioToolkitDto = { slug: "exa", name: "Exa", logo: null, description: null };
const exaForm: ComposioKeyFormDto = {
  fields: [{ name: "generic_api_key", label: "Chave de API", description: "Your Exa API key", required: true, secret: true, defaultValue: null }],
  helpUrl: "https://dashboard.exa.ai/api-keys",
};
const EXA_KEY = "exa-de-mentira-0123";
const connected: ComposioConnectionsDto = {
  configured: true,
  connections: [
    { id: "ca_gmail", toolkit: gmail, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-01T00:00:00Z" },
    { id: "ca_notion", toolkit: notion, status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
  ],
};

const assign = vi.fn();

const savedKey = (status: VaultKeyDto["status"]): VaultKeyDto =>
  ({ lastFour: "co05", status, checkFailed: false, savedAt: "2026-12-25T10:00:00Z", checkedAt: null });
const composioKey = (candidate: VaultKeyDto | null, current: VaultKeyDto | null = null) => ({ name: "composio" as const, current, candidate });
const KEY = "ak_0123456789abcdefco05";

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(vault)]) fn.mockReset();
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null)] });
  api.listConnections.mockResolvedValue(connected);
  api.searchConnectionToolkits.mockResolvedValue([gmail, notion]);
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", search: "", pathname: "/user-1/conexoes" });
});
afterEach(() => {
  setReadOnly(false);
  vi.unstubAllGlobals();
});

const section = (name: string) => screen.getByRole("region", { name });

test("lists connected accounts with status, expired alert strip, detail links, and catalog rows", async () => {
  render(<ConnectionsScreen userId="user-1" />);

  const list = await screen.findByRole("region", { name: "Conectadas" });
  expect(within(list).getByText("Gmail")).toBeInTheDocument();
  expect(within(list).getByText("pessoal")).toBeInTheDocument();
  expect(within(list).getByText("Conectada")).toBeInTheDocument();
  expect(within(list).getByText("Expirada — reconecte")).toBeInTheDocument();

  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent(/Notion precisa de nova autorização/i);
  expect(within(alert).getByRole("button", { name: /Reconectar/i })).toBeInTheDocument();

  const gmailLink = within(list).getByRole("link", { name: /Gmail/i });
  expect(gmailLink).toHaveAttribute("href", "/user-1/conexoes/gmail");
  const notionLink = within(list).getByRole("link", { name: /Notion/i });
  expect(notionLink).toHaveAttribute("href", "/user-1/conexoes/notion");

  const rowReconnect = within(list).getByRole("button", { name: /Reconectar/i });
  expect(rowReconnect.closest("a")).toBeNull();
  const rowDisconnect = within(list).getByRole("button", { name: "Desconectar Gmail" });
  expect(rowDisconnect.closest("a")).toBeNull();

  const catalog = section("Adicionar serviço");
  await waitFor(() => expect(within(catalog).getAllByRole("button", { name: /Outra conta/ })).toHaveLength(2));
  const catalogGmailLink = within(catalog).getByRole("link", { name: /Gmail/i });
  expect(catalogGmailLink).toHaveAttribute("href", "/user-1/conexoes/gmail");
  expect(within(catalog).getAllByRole("button", { name: /Outra conta/ })[0].closest("a")).toBeNull();
  expect(api.searchConnectionToolkits).toHaveBeenCalledWith("");
});

test("connecting sends the person to the Connect Link with this page as the callback", async () => {
  api.startConnection.mockResolvedValue({ kind: "login", redirectUrl: "https://connect.composio.dev/link/x" });
  api.searchConnectionToolkits.mockResolvedValue([{ slug: "github", name: "GitHub", logo: null, description: null }]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://connect.composio.dev/link/x"));
  expect(api.startConnection).toHaveBeenCalledWith("github", "http://localhost:3000/user-1/conexoes");
});

test("a service without a login asks for its key in a dialog, without leaving the app, and lists the account after saving", async () => {
  api.startConnection.mockResolvedValue({ kind: "key", form: exaForm });
  api.connectWithKey.mockResolvedValue(undefined);
  api.searchConnectionToolkits.mockResolvedValue([exa]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));

  const dialog = await screen.findByRole("dialog", { name: "Conectar Exa" });
  const field = within(dialog).getByLabelText("Chave de API");
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute("type", "password");
  expect(within(dialog).getByText(/A pesquisa dos agentes não usa esta chave/)).toBeInTheDocument();
  expect(within(dialog).getByRole("link", { name: "Pegar a chave em Exa" })).toHaveAttribute("href", "https://dashboard.exa.ai/api-keys");
  const save = within(dialog).getByRole("button", { name: "Salvar no Composio" });
  expect(save).toBeDisabled();

  api.listConnections.mockResolvedValue({ configured: true, connections: [{ id: "ca_exa", toolkit: exa, status: "ACTIVE", alias: null, createdAt: "2026-12-28T00:00:00Z" }] });
  fireEvent.change(field, { target: { value: `  ${EXA_KEY} ` } });
  fireEvent.click(save);

  expect(await screen.findByText("Chave de Exa salva no Composio.")).toBeInTheDocument();
  expect(api.connectWithKey).toHaveBeenCalledWith("exa", { generic_api_key: EXA_KEY });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await within(section("Conectadas")).findByText("Exa")).toBeInTheDocument();
  expect(assign).not.toHaveBeenCalled();
});

test("a refused key stays in the dialog to be fixed, and closing the dialog forgets it", async () => {
  api.startConnection.mockResolvedValue({ kind: "key", form: exaForm });
  api.connectWithKey.mockRejectedValue(new ApiRequestError("invalid_input", 422, "POST", "/api/ai/connections"));
  api.searchConnectionToolkits.mockResolvedValue([exa]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));
  const dialog = await screen.findByRole("dialog", { name: "Conectar Exa" });
  fireEvent.change(within(dialog).getByLabelText("Chave de API"), { target: { value: EXA_KEY } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Salvar no Composio" }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent("O Composio não aceitou estes dados. Confira e tente de novo.");
  expect(within(dialog).getByLabelText("Chave de API")).toHaveValue(EXA_KEY);

  api.connectWithKey.mockRejectedValue(new Error("fora"));
  fireEvent.click(within(dialog).getByRole("button", { name: "Salvar no Composio" }));
  await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Não foi possível salvar a chave. Tente novamente."));

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));
  expect(within(await screen.findByRole("dialog")).getByLabelText("Chave de API")).toHaveValue("");
});

test("Tab stays inside the key dialog", async () => {
  api.startConnection.mockResolvedValue({ kind: "key", form: exaForm });
  api.searchConnectionToolkits.mockResolvedValue([exa]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));
  const dialog = await screen.findByRole("dialog", { name: "Conectar Exa" });
  const field = within(dialog).getByLabelText("Chave de API");
  const cancel = within(dialog).getByRole("button", { name: "Cancelar" });

  // "Salvar no Composio" ainda está desativado: a última parada é "Cancelar".
  expect(fireEvent.keyDown(field, { key: "Tab", shiftKey: true })).toBe(false);
  expect(cancel).toHaveFocus();
  expect(fireEvent.keyDown(cancel, { key: "Tab" })).toBe(false);
  expect(field).toHaveFocus();
  // No meio, quem anda é o navegador.
  expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(true);

  field.blur();
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(field).toHaveFocus();
});

test("without the person's Composio key the dialog gives way to the screen that asks for it", async () => {
  api.startConnection.mockResolvedValue({ kind: "key", form: exaForm });
  api.connectWithKey.mockRejectedValue(new ApiRequestError("conflict", 409, "POST", "/api/ai/connections"));
  api.searchConnectionToolkits.mockResolvedValue([exa]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));
  const dialog = await screen.findByRole("dialog");
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  fireEvent.change(within(dialog).getByLabelText("Chave de API"), { target: { value: EXA_KEY } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Salvar no Composio" }));

  expect(await screen.findByText(/Falta a sua chave do Composio/)).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("reconnecting from the expired alert strip starts the Connect Link", async () => {
  api.startConnection.mockResolvedValue({ kind: "login", redirectUrl: "https://connect.composio.dev/link/notion" });
  render(<ConnectionsScreen userId="user-1" />);

  const alert = await screen.findByRole("alert");
  fireEvent.click(within(alert).getByRole("button", { name: /Reconectar/i }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://connect.composio.dev/link/notion"));
  expect(api.startConnection).toHaveBeenCalledWith("notion", "http://localhost:3000/user-1/conexoes");
});

test("disconnecting asks for confirmation on the button and then removes the row", async () => {
  // O servidor ja nao tem a conta: a releitura que vem depois da desconexao a confirma.
  api.deleteConnection.mockImplementation(async () => {
    api.listConnections.mockResolvedValue({ ...connected, connections: connected.connections.filter((item) => item.id !== "ca_gmail") });
  });
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: "Desconectar Gmail" }));
  expect(api.deleteConnection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar desconexão de Gmail" }));

  await waitFor(() => expect(screen.getByText("Gmail desconectado.")).toBeInTheDocument());
  expect(api.deleteConnection).toHaveBeenCalledWith("ca_gmail");
  await waitFor(() => expect(api.listConnections).toHaveBeenCalledTimes(2));
  expect(within(section("Conectadas")).queryByText("Gmail")).toBeNull();
});

test("without the person's Composio key the page asks for it right there, with where to get it and no catalog", async () => {
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  render(<ConnectionsScreen userId="user-1" />);

  expect(await screen.findByText(/Falta a sua chave do Composio/)).toBeInTheDocument();
  expect(await screen.findByLabelText("Chave do Composio")).toHaveValue("");
  expect(screen.getByRole("link", { name: "Pegar a chave no Composio" })).toHaveAttribute("href", "https://dashboard.composio.dev/~/project/settings/api-keys");
  expect(screen.queryByRole("link", { name: /Provedores/ })).toBeNull();
  expect(screen.queryByRole("region", { name: "Adicionar serviço" })).toBeNull();
  expect(api.searchConnectionToolkits).not.toHaveBeenCalled();
});

test("the key saved in Conexões is checked, and once accepted the accounts and the catalog show up by themselves", async () => {
  api.listConnections.mockResolvedValueOnce({ configured: false, connections: [] });
  vault.saveVaultKey.mockResolvedValue(composioKey(savedKey("checking")));
  render(<ConnectionsScreen userId="user-1" />);
  fireEvent.change(await screen.findByLabelText("Chave do Composio"), { target: { value: KEY } });
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null, savedKey("valid"))] });

  fireEvent.click(screen.getByRole("button", { name: "Salvar a chave do Composio" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Salvar a chave do Composio" })).toHaveTextContent("Conferindo..."));
  expect(vault.saveVaultKey).toHaveBeenCalledWith("composio", KEY);
  const list = await screen.findByRole("region", { name: "Conectadas" }, { timeout: 3000 });
  expect(within(list).getByText("Gmail")).toBeInTheDocument();
  expect(await within(section("Adicionar serviço")).findByText("Notion")).toBeInTheDocument();
});

test("a key the Composio refused says so under the field and waits for another one", async () => {
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(savedKey("rejected"))] });
  render(<ConnectionsScreen userId="user-1" />);

  expect(await screen.findByText("O serviço recusou esta chave. Cole outra.")).toBeInTheDocument();
  expect(screen.getByLabelText("Nova chave do Composio")).toBeEnabled();
  expect(api.listConnections).toHaveBeenCalledTimes(1);
});

test("the key that worked and was refused later says why another one is needed", async () => {
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null, savedKey("rejected"))] });
  render(<ConnectionsScreen userId="user-1" />);

  expect(await screen.findByText("Recusada pelo serviço. Cole outra.")).toBeInTheDocument();
  expect(screen.getByLabelText("Nova chave do Composio")).toBeEnabled();
});

test("the read-only visitor without a key is not asked for one", async () => {
  setReadOnly(true);
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  render(<ConnectionsScreen userId="user-1" />);

  expect(await screen.findByText("Falta a chave do Composio desta conta.")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(vault.listVaultKeys).not.toHaveBeenCalled();
});

test("the read-only visitor sees the accounts and links but cannot connect, reconnect, or disconnect", async () => {
  setReadOnly(true);
  render(<ConnectionsScreen userId="user-1" />);

  const list = await screen.findByRole("region", { name: "Conectadas" });
  expect(within(list).getByRole("link", { name: /Gmail/i })).toHaveAttribute("href", "/user-1/conexoes/gmail");
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("region", { name: "Adicionar serviço" })).toBeNull();
});

test("the key in use is swapped on this page, and once accepted the accounts and the catalog are read again", async () => {
  const current = savedKey("valid");
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null, current)] });
  render(<ConnectionsScreen userId="user-1" />);

  const keySection = await screen.findByRole("region", { name: "Chave do Composio" });
  expect(await within(keySection).findByText("Termina em co05")).toBeInTheDocument();
  expect(within(keySection).queryByLabelText("Nova chave do Composio")).toBeNull();
  await waitFor(() => expect(api.searchConnectionToolkits).toHaveBeenCalledTimes(1));

  fireEvent.click(within(keySection).getByRole("button", { name: "Trocar" }));
  fireEvent.change(within(keySection).getByLabelText("Nova chave do Composio"), { target: { value: KEY } });
  vault.saveVaultKey.mockResolvedValue(composioKey({ ...savedKey("checking"), lastFour: "co06" }, current));
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null, { ...current, lastFour: "co06", savedAt: "2026-12-26T10:00:00Z" })] });
  fireEvent.click(within(keySection).getByRole("button", { name: "Salvar a chave do Composio" }));

  expect(await within(keySection).findByText(/Conferindo a chave nova/)).toBeInTheDocument();
  expect(api.listConnections).toHaveBeenCalledTimes(1);
  expect(await within(keySection).findByText("Termina em co06", {}, { timeout: 2500 })).toBeInTheDocument();
  await waitFor(() => expect(api.listConnections).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(api.searchConnectionToolkits).toHaveBeenCalledTimes(2));
  expect(within(keySection).queryByLabelText("Nova chave do Composio")).toBeNull();
});

test("removing the key asks first, then takes the accounts away and asks for a new key", async () => {
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null, savedKey("valid"))] });
  vault.deleteVaultKey.mockResolvedValue(undefined);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: "Remover a chave do Composio" }));
  expect(vault.deleteVaultKey).not.toHaveBeenCalled();
  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [composioKey(null)] });
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remover a chave" }));

  expect(await screen.findByText("Chave do Composio removida.")).toBeInTheDocument();
  expect(await screen.findByLabelText("Chave do Composio")).toHaveValue("");
  expect(vault.deleteVaultKey).toHaveBeenCalledWith("composio");
  expect(screen.queryByRole("region", { name: "Conectadas" })).toBeNull();
});

test("the return from Composio turns into a notice", () => {
  expect(returnNotice("?status=success")).toEqual({ ok: true, text: "Conta conectada." });
  expect(returnNotice("?status=failed")?.ok).toBe(false);
  expect(returnNotice("")).toBeNull();
});

test("refuses non-http(s) redirectUrl and displays an error notice instead of navigating", async () => {
  api.startConnection.mockResolvedValue({ kind: "login", redirectUrl: "javascript:alert(1)" });
  api.searchConnectionToolkits.mockResolvedValue([{ slug: "github", name: "GitHub", logo: null, description: null }]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));

  await waitFor(() => expect(screen.getByText("Não foi possível abrir a conexão. Tente novamente.")).toBeInTheDocument());
  expect(assign).not.toHaveBeenCalled();
});

test("a leitura começada antes de desconectar não traz a conta de volta", async () => {
  // O servidor ja nao tem a conta: a releitura que vem depois da desconexao a confirma.
  api.deleteConnection.mockImplementation(async () => {
    api.listConnections.mockResolvedValue({ ...connected, connections: connected.connections.filter((item) => item.id !== "ca_gmail") });
  });
  render(<ConnectionsScreen userId="user-1" />);
  await within(await screen.findByRole("region", { name: "Conectadas" })).findByText("Gmail");

  let finishStale: (value: ComposioConnectionsDto) => void = () => undefined;
  api.listConnections.mockReturnValueOnce(new Promise<ComposioConnectionsDto>((resolve) => { finishStale = resolve; }));
  const pending = currentPullRefresh()?.();

  fireEvent.click(screen.getByRole("button", { name: "Desconectar Gmail" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar desconexão de Gmail" }));
  await waitFor(() => expect(screen.getByText("Gmail desconectado.")).toBeInTheDocument());

  await act(async () => {
    finishStale(connected);
    await pending;
  });
  expect(within(section("Conectadas")).queryByText("Gmail")).toBeNull();
});

test("o pull-refresh busca o catálogo de novo depois de uma busca que falhou", async () => {
  api.searchConnectionToolkits.mockRejectedValueOnce(new Error("offline"));
  render(<ConnectionsScreen userId="user-1" />);

  const catalog = await screen.findByRole("region", { name: "Adicionar serviço" });
  await within(catalog).findByText("Não foi possível falar com o servidor. Tente novamente.");

  await currentPullRefresh()?.();

  await waitFor(() => expect(within(catalog).getAllByRole("button", { name: /Outra conta/ })).toHaveLength(2));
  expect(within(catalog).queryByText("Não foi possível falar com o servidor. Tente novamente.")).toBeNull();
});
