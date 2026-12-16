import type { ComposioConnectionsDto, ComposioToolkitDto } from "@repo/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

test("lists the connected accounts with their situation and the catalog to add", async () => {
  render(<ConnectionsScreen userId="user-1" />);

  const list = await screen.findByRole("region", { name: "Conectadas" });
  expect(within(list).getByText("Gmail")).toBeInTheDocument();
  expect(within(list).getByText("pessoal · Conectada")).toBeInTheDocument();
  expect(within(list).getByText("Expirada — reconecte")).toBeInTheDocument();
  expect(within(list).getAllByRole("button", { name: "Reconectar" })).toHaveLength(1);
  await waitFor(() => expect(within(section("Adicionar conexão")).getAllByRole("button", { name: /Outra conta/ })).toHaveLength(2));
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

test("disconnecting asks for confirmation on the button and then removes the row", async () => {
  api.deleteConnection.mockResolvedValue(undefined);
  render(<ConnectionsScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: "Desconectar Gmail" }));
  expect(api.deleteConnection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar desconexão de Gmail" }));

  await waitFor(() => expect(screen.getByText("Gmail desconectado.")).toBeInTheDocument());
  expect(api.deleteConnection).toHaveBeenCalledWith("ca_gmail");
  expect(within(section("Conectadas")).queryByText("Gmail")).toBeNull();
});

test("without the Composio key the page says so and offers nothing to connect", async () => {
  api.listConnections.mockResolvedValue({ configured: false, connections: [] });
  render(<ConnectionsScreen userId="user-1" />);

  expect(await screen.findByText(/O Composio não está configurado/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Conectar/ })).toBeNull();
  expect(api.searchConnectionToolkits).not.toHaveBeenCalled();
});

test("the read-only visitor sees the accounts but cannot connect or disconnect", async () => {
  setReadOnly(true);
  render(<ConnectionsScreen userId="user-1" />);

  await screen.findByRole("region", { name: "Conectadas" });
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("region", { name: "Adicionar conexão" })).toBeNull();
});

test("the return from Composio turns into a notice", () => {
  expect(returnNotice("?status=success")).toEqual({ ok: true, text: "Conta conectada." });
  expect(returnNotice("?status=failed")?.ok).toBe(false);
  expect(returnNotice("")).toBeNull();
});
