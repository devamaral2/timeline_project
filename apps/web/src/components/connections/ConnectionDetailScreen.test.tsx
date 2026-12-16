import type { ComposioToolDto, ComposioToolkitDetailDto } from "@repo/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const sampleTools: ComposioToolDto[] = [
  {
    slug: "GMAIL_FETCH_EMAILS",
    name: "Buscar e-mails",
    description: "Pesquisa mensagens na caixa de entrada.",
    access: "read",
    enabledInChat: true,
    params: [
      { name: "query", type: "string", required: false, description: "Consulta no formato Gmail" },
    ],
  },
  {
    slug: "GMAIL_CREATE_EMAIL_DRAFT",
    name: "Criar rascunho",
    description: "Salva um rascunho de mensagem.",
    access: "write",
    enabledInChat: true,
    params: [
      { name: "recipient_email", type: "string", required: true, description: "Endereço de destino" },
      { name: "cc", type: "string[]", required: false, description: null },
    ],
  },
  {
    slug: "GMAIL_SEND_EMAIL",
    name: "Enviar e-mail",
    description: "Envia uma mensagem pela conta conectada.",
    access: "send",
    enabledInChat: true,
    params: [
      { name: "recipient_email", type: "string", required: true, description: "Endereço de destino" },
    ],
  },
  {
    slug: "GMAIL_LIST_LABELS",
    name: "Listar marcadores",
    description: "Lista todas as etiquetas da caixa.",
    access: "read",
    enabledInChat: false,
    params: [],
  },
];

test("renders dedicated Tools Explorer with real count, badges, search, access filters, chat filter, and parameter inspection", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    tools: sampleTools,
  });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  const section = await screen.findByRole("region", { name: /Ferramentas disponíveis/i });
  expect(within(section).getByText("4")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_FETCH_EMAILS")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_CREATE_EMAIL_DRAFT")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_SEND_EMAIL")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_LIST_LABELS")).toBeInTheDocument();
  expect(within(section).getAllByText("Ativa no chat")).toHaveLength(3);

  // Access filter: Leitura
  fireEvent.click(within(section).getByRole("button", { name: "Leitura" }));
  expect(within(section).getByText("GMAIL_FETCH_EMAILS")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_LIST_LABELS")).toBeInTheDocument();
  expect(within(section).queryByText("GMAIL_CREATE_EMAIL_DRAFT")).toBeNull();
  expect(within(section).queryByText("GMAIL_SEND_EMAIL")).toBeNull();

  // Access filter: Escrita
  fireEvent.click(within(section).getByRole("button", { name: "Escrita" }));
  expect(within(section).getByText("GMAIL_CREATE_EMAIL_DRAFT")).toBeInTheDocument();
  expect(within(section).queryByText("GMAIL_FETCH_EMAILS")).toBeNull();

  // Access filter: Envio
  fireEvent.click(within(section).getByRole("button", { name: "Envio" }));
  expect(within(section).getByText("GMAIL_SEND_EMAIL")).toBeInTheDocument();
  expect(within(section).queryByText("GMAIL_CREATE_EMAIL_DRAFT")).toBeNull();

  // Chat filter: No chat
  fireEvent.click(within(section).getByRole("button", { name: "No chat" }));
  expect(within(section).getByText("GMAIL_FETCH_EMAILS")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_CREATE_EMAIL_DRAFT")).toBeInTheDocument();
  expect(within(section).getByText("GMAIL_SEND_EMAIL")).toBeInTheDocument();
  expect(within(section).queryByText("GMAIL_LIST_LABELS")).toBeNull();

  // Reset to Todas
  fireEvent.click(within(section).getByRole("button", { name: "Todas" }));
  expect(within(section).getByText("GMAIL_LIST_LABELS")).toBeInTheDocument();

  // Search filter by slug/name/description
  const searchInput = within(section).getByRole("searchbox", { name: /Filtrar ferramentas/i });
  fireEvent.change(searchInput, { target: { value: "etiquetas" } });
  expect(within(section).getByText("GMAIL_LIST_LABELS")).toBeInTheDocument();
  expect(within(section).queryByText("GMAIL_FETCH_EMAILS")).toBeNull();

  // Empty params inspection
  fireEvent.click(within(section).getByRole("button", { name: /Parâmetros/i }));
  expect(within(section).getByText("Sem parâmetros.")).toBeInTheDocument();

  // Non-empty params inspection
  fireEvent.change(searchInput, { target: { value: "GMAIL_CREATE_EMAIL_DRAFT" } });
  fireEvent.click(within(section).getByRole("button", { name: /Parâmetros/i }));
  expect(within(section).getByText("recipient_email")).toBeInTheDocument();
  expect(within(section).getByText("obrigatório")).toBeInTheDocument();
  expect(within(section).getByText("Endereço de destino")).toBeInTheDocument();
  expect(within(section).getByText("string[]")).toBeInTheDocument();
  expect(within(section).getByText("opcional")).toBeInTheDocument();

  // Empty filter state
  fireEvent.change(searchInput, { target: { value: "inexistente-xyz" } });
  expect(within(section).getByText(/Nenhuma ferramenta corresponde ao filtro/i)).toBeInTheDocument();
});

test("hides 'No chat' filter button when no tools are enabled in chat", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    slug: "github",
    name: "GitHub",
    chatSupport: { status: "planned", command: null, label: "Conta pronta · comando no chat em breve" },
    tools: [
      {
        slug: "GITHUB_LIST_REPOS",
        name: "List Repos",
        description: "Lista repositórios.",
        access: "read",
        enabledInChat: false,
        params: [],
      },
    ],
  });

  render(<ConnectionDetailScreen userId="user-1" slug="github" />);

  const section = await screen.findByRole("region", { name: /Ferramentas disponíveis/i });
  expect(within(section).getByRole("button", { name: "Todas" })).toBeInTheDocument();
  expect(within(section).queryByRole("button", { name: "No chat" })).toBeNull();
});
