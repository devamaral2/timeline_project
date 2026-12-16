import type { ComposioToolkitDetailDto } from "@repo/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiRequestError } from "@/lib/api/client-request";
import { setReadOnly } from "@/lib/session/read-only-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/conexoes/gmail",
}));

const api = vi.hoisted(() => ({
  getConnectionToolkitDetail: vi.fn(),
  startConnection: vi.fn(),
  deleteConnection: vi.fn(),
}));
vi.mock("@/lib/api/connections", () => api);

const { ConnectionDetailScreen } = await import("./ConnectionDetailScreen");

const baseDetail: ComposioToolkitDetailDto = {
  slug: "gmail",
  name: "Gmail",
  logo: null,
  description: "Ler, buscar e rascunhar e-mails na sua caixa.",
  categories: ["Communication"],
  authSchemes: ["OAUTH2"],
  toolsCount: 14,
  docs: {
    composioMcpUrl: "https://docs.composio.dev/docs/mcp",
    composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail",
    serviceAppUrl: "https://mail.google.com/",
  },
  accounts: [
    {
      id: "ca_gmail",
      toolkit: { slug: "gmail", name: "Gmail", logo: null, description: "Ler, buscar e rascunhar e-mails na sua caixa." },
      status: "ACTIVE",
      alias: "pessoal@gmail.com",
      createdAt: "2026-12-01T00:00:00Z",
    },
  ],
  chatSupport: { status: "enabled", command: "/email", label: "Ativo no chat via /email" },
  tools: [],
  guide: { status: "unavailable", content: null, toolCount: null, generatedAt: null, error: null },
};

const assign = vi.fn();

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.getConnectionToolkitDetail.mockResolvedValue(baseDetail);
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", search: "", pathname: "/user-1/conexoes/gmail" });
});

afterEach(() => {
  setReadOnly(false);
  vi.unstubAllGlobals();
});

test("renders status, facts table, back link, and official MCP/toolkit/service documentation links", async () => {
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByRole("heading", { name: "Gmail" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Conexões/i })).toHaveAttribute("href", "/user-1/conexoes");

  expect(screen.getByText("Conectada · Tool Router")).toBeInTheDocument();
  expect(screen.getByText("pessoal@gmail.com")).toBeInTheDocument();
  expect(screen.getByText("Ativo no chat via /email")).toBeInTheDocument();
  expect(screen.getByText("OAUTH2")).toBeInTheDocument();

  const mcpLink = screen.getByRole("link", { name: /Documentação oficial do MCP/i });
  expect(mcpLink).toHaveAttribute("href", "https://docs.composio.dev/docs/mcp");
  expect(mcpLink).toHaveAttribute("target", "_blank");
  expect(mcpLink).toHaveAttribute("rel", "noopener noreferrer");

  const toolkitLink = screen.getByRole("link", { name: /Documentação do serviço no Composio/i });
  expect(toolkitLink).toHaveAttribute("href", "https://docs.composio.dev/toolkits/gmail");
  expect(toolkitLink).toHaveAttribute("target", "_blank");
  expect(toolkitLink).toHaveAttribute("rel", "noopener noreferrer");

  const serviceLink = screen.getByRole("link", { name: /Site oficial de Gmail/i });
  expect(serviceLink).toHaveAttribute("href", "https://mail.google.com/");
  expect(serviceLink).toHaveAttribute("target", "_blank");
  expect(serviceLink).toHaveAttribute("rel", "noopener noreferrer");
});

test("shows Connect button when not connected and redirects to Connect Link with detail callback", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    accounts: [],
    docs: { ...baseDetail.docs, serviceAppUrl: null },
  });
  api.startConnection.mockResolvedValue({ redirectUrl: "https://connect.composio.dev/link/gmail" });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  fireEvent.click(await screen.findByRole("button", { name: "Conectar no Composio" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://connect.composio.dev/link/gmail"));
  expect(api.startConnection).toHaveBeenCalledWith("gmail", "http://localhost:3000/user-1/conexoes/gmail");
  expect(screen.getByText("Sem conta ligada")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Site oficial/i })).toBeNull();
});

test("shows Reconnect for expired accounts and two-step Disconnect confirmation", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    accounts: [{ ...baseDetail.accounts[0], status: "EXPIRED" }],
  });
  api.deleteConnection.mockResolvedValue(undefined);

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByRole("button", { name: "Reconectar" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Desconectar Gmail" }));
  expect(api.deleteConnection).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Confirmar desconexão de Gmail" }));
  await waitFor(() => expect(screen.getByText("Gmail desconectado.")).toBeInTheDocument());
  expect(api.deleteConnection).toHaveBeenCalledWith("ca_gmail");
  expect(screen.getByRole("button", { name: "Conectar no Composio" })).toBeInTheDocument();
});

test("renders not-found message when API returns 404", async () => {
  api.getConnectionToolkitDetail.mockRejectedValue(new ApiRequestError("not_found", 404, "GET", "/api/ai/connections/toolkits/missing"));

  render(<ConnectionDetailScreen userId="user-1" slug="missing" />);

  expect(await screen.findByText(/Serviço não encontrado ou Composio não configurado/)).toBeInTheDocument();
});

test("read-only visitor sees details and doc links without action buttons", async () => {
  setReadOnly(true);
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  await screen.findByRole("heading", { name: "Gmail" });
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("link", { name: /Documentação oficial do MCP/i })).toBeInTheDocument();
});
