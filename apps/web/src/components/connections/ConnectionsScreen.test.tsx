import type { ComposioConnectionsDto, ComposioToolkitDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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
  deleteConnection: vi.fn(),
}));
vi.mock("@/lib/api/connections", () => api);

const { ConnectionsScreen, returnNotice } = await import("./ConnectionsScreen");

const gmail: ComposioToolkitDto = { slug: "gmail", name: "Gmail", logo: null, description: "E-mail do Google" };
const notion: ComposioToolkitDto = { slug: "notion", name: "Notion", logo: null, description: null };
const connected: ComposioConnectionsDto = {
  configured: true,
  connections: [
    { id: "ca_gmail", toolkit: gmail, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-01T00:00:00Z" },
    { id: "ca_notion", toolkit: notion, status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
  ],
};

const assign = vi.fn();

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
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
  api.startConnection.mockResolvedValue({ redirectUrl: "https://connect.composio.dev/link/x" });
  api.searchConnectionToolkits.mockResolvedValue([{ slug: "github", name: "GitHub", logo: null, description: null }]);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://connect.composio.dev/link/x"));
  expect(api.startConnection).toHaveBeenCalledWith("github", "http://localhost:3000/user-1/conexoes");
});

test("reconnecting from the expired alert strip starts the Connect Link", async () => {
  api.startConnection.mockResolvedValue({ redirectUrl: "https://connect.composio.dev/link/notion" });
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

test("without the person's Composio key the page says what is missing, leads to Provedores and shows no catalog", async () => {
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  render(<ConnectionsScreen userId="user-1" />);

  expect(await screen.findByText(/Falta a sua chave do Composio/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir Provedores" })).toHaveAttribute("href", "/user-1/provedores");
  expect(screen.queryByRole("region", { name: "Adicionar serviço" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Conectar/ })).toBeNull();
  expect(api.searchConnectionToolkits).not.toHaveBeenCalled();
});

test("the read-only visitor sees the accounts and links but cannot connect, reconnect, or disconnect", async () => {
  setReadOnly(true);
  render(<ConnectionsScreen userId="user-1" />);

  const list = await screen.findByRole("region", { name: "Conectadas" });
  expect(within(list).getByRole("link", { name: /Gmail/i })).toHaveAttribute("href", "/user-1/conexoes/gmail");
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("region", { name: "Adicionar serviço" })).toBeNull();
});

test("the return from Composio turns into a notice", () => {
  expect(returnNotice("?status=success")).toEqual({ ok: true, text: "Conta conectada." });
  expect(returnNotice("?status=failed")?.ok).toBe(false);
  expect(returnNotice("")).toBeNull();
});

test("refuses non-http(s) redirectUrl and displays an error notice instead of navigating", async () => {
  api.startConnection.mockResolvedValue({ redirectUrl: "javascript:alert(1)" });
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
