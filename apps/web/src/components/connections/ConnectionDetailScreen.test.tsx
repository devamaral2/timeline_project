import type { ComposioKeyFormDto, ComposioToolDto, ComposioToolkitDetailDto, ComposioToolkitGuideStateDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/conexoes/gmail",
}));

const api = vi.hoisted(() => ({
  getConnectionToolkitDetail: vi.fn(),
  refreshConnectionToolkitGuide: vi.fn(),
  startConnection: vi.fn(),
  connectWithKey: vi.fn(),
  deleteConnection: vi.fn(),
}));
vi.mock("@/lib/api/connections", () => api);
const vault = vi.hoisted(() => ({ listVaultKeys: vi.fn() }));
vi.mock("@/lib/api/vault", async (original) => ({ ...(await original<typeof import("@/lib/api/vault")>()), ...vault }));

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
  keyForm: null,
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
  guide: { status: "unavailable", content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null },
};

const exaForm: ComposioKeyFormDto = {
  fields: [{ name: "generic_api_key", label: "Chave de API", description: "Your Exa API key", required: true, secret: true, defaultValue: null }],
  helpUrl: "https://dashboard.exa.ai/api-keys",
};
const EXA_KEY = "exa-de-mentira-0123";
const exaDetail: ComposioToolkitDetailDto = { ...baseDetail, slug: "exa", name: "Exa", authSchemes: ["API_KEY"], keyForm: exaForm, accounts: [] };

const assign = vi.fn();

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.getConnectionToolkitDetail.mockResolvedValue(baseDetail);
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", search: "", pathname: "/user-1/conexoes/gmail" });
});

afterEach(() => {
  vi.useRealTimers();
  setReadOnly(false);
  vi.unstubAllGlobals();
});

test("the details of a service that takes a key show the field for it, and saving there connects the account", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue(exaDetail);
  api.connectWithKey.mockResolvedValue(undefined);
  render(<ConnectionDetailScreen userId="user-1" slug="exa" />);

  const section = await screen.findByRole("region", { name: "Chave de API" });
  fireEvent.change(within(section).getByLabelText("Chave de API"), { target: { value: EXA_KEY } });
  api.getConnectionToolkitDetail.mockResolvedValue({ ...exaDetail, accounts: [{ ...baseDetail.accounts[0], id: "ca_exa", alias: null }] });
  fireEvent.click(within(section).getByRole("button", { name: "Salvar no Composio" }));

  expect(await screen.findByText("Chave de Exa salva no Composio.")).toBeInTheDocument();
  expect(api.connectWithKey).toHaveBeenCalledWith("exa", { generic_api_key: EXA_KEY });
  expect(within(section).getByLabelText("Chave de API")).toHaveValue("");
  // Com a conta ligada, o campo continua ali e diz o que outra chave faz.
  expect(await within(section).findByText(/Cada chave salva cria mais uma conta/)).toBeInTheDocument();
});

test("connecting from the details of a service without a login opens the key dialog instead of the Composio page", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue(exaDetail);
  api.startConnection.mockResolvedValue({ kind: "key", form: exaForm });
  api.connectWithKey.mockResolvedValue(undefined);
  render(<ConnectionDetailScreen userId="user-1" slug="exa" />);

  fireEvent.click(await screen.findByRole("button", { name: "Conectar no Composio" }));
  const dialog = await screen.findByRole("dialog", { name: "Conectar Exa" });
  fireEvent.change(within(dialog).getByLabelText("Chave de API"), { target: { value: EXA_KEY } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Salvar no Composio" }));

  expect(await screen.findByText("Chave de Exa salva no Composio.")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(assign).not.toHaveBeenCalled();
});

test("the key form shows every field the service asks for and sends only the filled ones", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...exaDetail,
    keyForm: {
      helpUrl: "javascript:alert(1)",
      fields: [
        ...exaForm.fields,
        { name: "region", label: "Region", description: null, required: false, secret: false, defaultValue: "us" },
        { name: "subdomain", label: "Subdomain", description: null, required: false, secret: false, defaultValue: null },
      ],
    },
  });
  api.connectWithKey.mockResolvedValue(undefined);
  render(<ConnectionDetailScreen userId="user-1" slug="exa" />);

  const section = await screen.findByRole("region", { name: "Chave de API" });
  expect(within(section).queryByRole("link")).toBeNull();
  expect(within(section).getByLabelText("Region (opcional)")).toHaveValue("us");
  expect(within(section).getByLabelText("Subdomain (opcional)")).toHaveAttribute("type", "text");
  fireEvent.change(within(section).getByLabelText("Chave de API"), { target: { value: EXA_KEY } });
  fireEvent.click(within(section).getByRole("button", { name: "Salvar no Composio" }));

  await waitFor(() => expect(api.connectWithKey).toHaveBeenCalledWith("exa", { generic_api_key: EXA_KEY, region: "us" }));
});

test("a service without a key, or a person who only reads, sees no key field", async () => {
  const { unmount } = render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);
  await screen.findByRole("heading", { name: "Gmail" });
  expect(screen.queryByRole("region", { name: "Chave de API" })).toBeNull();
  unmount();

  setReadOnly(true);
  api.getConnectionToolkitDetail.mockResolvedValue(exaDetail);
  render(<ConnectionDetailScreen userId="user-1" slug="exa" />);
  await screen.findByRole("heading", { name: "Exa" });
  expect(screen.queryByRole("region", { name: "Chave de API" })).toBeNull();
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
  api.startConnection.mockResolvedValue({ kind: "login", redirectUrl: "https://connect.composio.dev/link/gmail" });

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
  // O servidor ja nao tem a conta: a releitura que vem depois da desconexao a confirma.
  api.deleteConnection.mockImplementation(async () => {
    api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, accounts: [] });
  });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByRole("button", { name: "Reconectar" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Desconectar Gmail" }));
  expect(api.deleteConnection).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Confirmar desconexão de Gmail" }));
  await waitFor(() => expect(screen.getByText("Gmail desconectado.")).toBeInTheDocument());
  expect(api.deleteConnection).toHaveBeenCalledWith("ca_gmail");
  await waitFor(() => expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("button", { name: "Conectar no Composio" })).toBeInTheDocument();
});

test("renders not-found message when API returns 404", async () => {
  api.getConnectionToolkitDetail.mockRejectedValue(new ApiRequestError("not_found", 404, "GET", "/api/ai/connections/toolkits/missing"));

  render(<ConnectionDetailScreen userId="user-1" slug="missing" />);

  expect(await screen.findByText("Serviço não encontrado no seu projeto do Composio.")).toBeInTheDocument();
});

test("without the person's Composio key the detail asks for it right there", async () => {
  api.getConnectionToolkitDetail.mockRejectedValue(new ApiRequestError("conflict", 409, "GET", "/api/ai/connections/toolkits/gmail"));

  vault.listVaultKeys.mockResolvedValue({ ready: true, keys: [{ name: "composio", current: null, candidate: null }] });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByText(/Falta a sua chave do Composio/)).toBeInTheDocument();
  expect(await screen.findByLabelText("Chave do Composio")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Conectar/ })).toBeNull();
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
    enabledInChat: false,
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
  expect(within(section).getAllByText("Ativa no chat")).toHaveLength(2);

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
  expect(within(section).queryByText("GMAIL_SEND_EMAIL")).toBeNull();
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

const readyGuideContent = {
  overview: "Permite buscar, ler, rascunhar e enviar e-mails na sua conta Gmail conectada.",
  capabilities: [
    {
      group: "Leitura e busca",
      access: "read" as const,
      accessNote: "não altera sua caixa",
      items: ["Buscar e-mails por remetente, assunto ou marcador."],
    },
    {
      group: "Rascunhos",
      access: "write" as const,
      items: ["Criar rascunho para você revisar antes de enviar."],
    },
    {
      group: "Envio direto",
      access: "send" as const,
      accessNote: "ação irreversível",
      items: ["Enviar mensagens diretamente pela sua conta."],
    },
  ],
  examples: [
    { command: "/email", prompt: "Resuma meus e-mails não lidos de hoje." },
    { command: null, prompt: "Crie um rascunho de resposta para a última mensagem da Maria." },
  ],
  caveats: ["O envio direto entrega imediatamente ao destinatário."],
  officialMcpDocUrl: "https://docs.composio.dev/docs/mcp#gmail",
};

const readyGuideState: ComposioToolkitGuideStateDto = {
  status: "ready",
  toolCount: 4,
  generatedAt: "2026-12-16T12:00:00.000Z",
  error: null,
  refreshAvailableAt: null,
  content: readyGuideContent,
};

test("1st visit shows non-blocking generating progress, keeps top/tools interactive, polls until ready, and cleans up on unmount", async () => {
  api.getConnectionToolkitDetail
    .mockResolvedValueOnce({
      ...baseDetail,
      tools: sampleTools,
      guide: { status: "generating", content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null },
    })
    .mockResolvedValueOnce({
      ...baseDetail,
      tools: sampleTools,
      guide: readyGuideState,
    });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByText(/Consultando documentação · 1ª visita/i)).toBeInTheDocument();
  // Top actions, facts, docs, and tools explorer are immediately interactive while generating
  expect(screen.getByRole("button", { name: "Outra conta" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Documentação oficial do MCP/i })).toBeInTheDocument();
  expect(screen.getByText("GMAIL_FETCH_EMAILS")).toBeInTheDocument();

  // Polling fires after 2s and updates to ready
  await waitFor(
    () => {
      expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(2);
    },
    { timeout: 4000 },
  );
  expect(await screen.findByText(readyGuideContent.overview)).toBeInTheDocument();

  // Does not poll again after ready
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2200));
  });
  expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(2);
});

test("cleans up polling timer on unmount while generating", async () => {
  vi.useFakeTimers();
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    guide: { status: "generating", content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null },
  });

  const { unmount } = render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(1);

  unmount();
  await act(async () => {
    vi.advanceTimersByTime(5000);
    await Promise.resolve();
  });
  expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(1);
});

test("cached ready guide renders sections, copies examples with clipboard and fallback, uses officialMcpDocUrl, and supports refresh", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    tools: sampleTools,
    guide: readyGuideState,
  });
  // O pedido marca o guia como gerando no servidor: a releitura que vem depois ja o ve assim.
  api.refreshConnectionToolkitGuide.mockImplementation(async () => {
    const generatingGuide = { status: "generating" as const, content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null };
    const before = await api.getConnectionToolkitDetail.getMockImplementation()?.("gmail");
    api.getConnectionToolkitDetail.mockResolvedValue({ ...(before ?? baseDetail), guide: generatingGuide });
    return generatingGuide;
  });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByText(readyGuideContent.overview)).toBeInTheDocument();
  expect(screen.getByText(/4 ferramentas reais lidas · salvo em cache/i)).toBeInTheDocument();

  const capabilities = screen.getByRole("region", { name: /O que o agente consegue fazer/i });
  expect(within(capabilities).getByText("Leitura e busca")).toBeInTheDocument();
  expect(within(capabilities).getByText(/LEITURA · não altera sua caixa/)).toBeInTheDocument();
  expect(within(capabilities).getByText("ESCRITA")).toBeInTheDocument();
  expect(within(capabilities).getByText(/ENVIO · ação irreversível/)).toBeInTheDocument();

  expect(screen.getByText("O envio direto entrega imediatamente ao destinatário.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Documentação oficial do MCP/i })).toHaveAttribute(
    "href",
    "https://docs.composio.dev/docs/mcp#gmail",
  );

  // Copy example via navigator.clipboard
  fireEvent.click(screen.getByRole("button", { name: /Resuma meus e-mails não lidos de hoje/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("Resuma meus e-mails não lidos de hoje."));
  expect(screen.getByRole("status")).toHaveTextContent("Pedido copiado para colar no chat.");

  // Fallback when navigator.clipboard is unavailable
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  const execCommand = vi.fn().mockReturnValue(true);
  Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
  fireEvent.click(screen.getByRole("button", { name: /Crie um rascunho de resposta/i }));
  await waitFor(() => expect(execCommand).toHaveBeenCalledWith("copy"));

  // Manual refresh triggers POST refresh and switches to generating
  fireEvent.click(screen.getByRole("button", { name: "Atualizar guia" }));
  await waitFor(() => expect(api.refreshConnectionToolkitGuide).toHaveBeenCalledWith("gmail"));
  expect(await screen.findByText(/Consultando documentação · 1ª visita/i)).toBeInTheDocument();
});

test("rejects unsafe redirectUrl and unsafe doc URLs, and resets detail when slug changes", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    docs: {
      composioMcpUrl: "https://docs.composio.dev/docs/mcp",
      composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail",
      serviceAppUrl: "javascript:alert(1)",
    },
    guide: {
      ...readyGuideState,
      content: { ...readyGuideContent, officialMcpDocUrl: "javascript:alert(2)" },
    },
  });
  api.startConnection.mockResolvedValue({ kind: "login", redirectUrl: "javascript:alert(3)" });

  const { rerender } = render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByRole("heading", { name: "Gmail" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Documentação oficial do MCP/i })).toHaveAttribute(
    "href",
    "https://docs.composio.dev/docs/mcp",
  );
  expect(screen.queryByRole("link", { name: /Site oficial/i })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Outra conta" }));
  await waitFor(() => expect(screen.getByText("Não foi possível abrir a conexão. Tente novamente.")).toBeInTheDocument());
  expect(assign).not.toHaveBeenCalled();

  let resolveGithub!: (value: ComposioToolkitDetailDto) => void;
  api.getConnectionToolkitDetail.mockImplementationOnce(
    () => new Promise<ComposioToolkitDetailDto>((resolve) => { resolveGithub = resolve; }),
  );
  rerender(<ConnectionDetailScreen userId="user-1" slug="github" />);
  expect(screen.getByText("Carregando conexão…")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Gmail" })).toBeNull();

  await act(async () => {
    resolveGithub({ ...baseDetail, slug: "github", name: "GitHub" });
  });
  expect(await screen.findByRole("heading", { name: "GitHub" })).toBeInTheDocument();
});

test("failed guide renders error and retry button calls refreshConnectionToolkitGuide", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    guide: {
      status: "failed",
      content: null,
      toolCount: null,
      generatedAt: null,
      error: "Não foi possível consultar o Composio.",
      refreshAvailableAt: null,
    },
  });
  // O pedido marca o guia como gerando no servidor: a releitura que vem depois ja o ve assim.
  api.refreshConnectionToolkitGuide.mockImplementation(async () => {
    const generatingGuide = { status: "generating" as const, content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null };
    const before = await api.getConnectionToolkitDetail.getMockImplementation()?.("gmail");
    api.getConnectionToolkitDetail.mockResolvedValue({ ...(before ?? baseDetail), guide: generatingGuide });
    return generatingGuide;
  });

  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByText("Não foi possível consultar o Composio.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Tentar gerar novamente" }));

  await waitFor(() => expect(api.refreshConnectionToolkitGuide).toHaveBeenCalledWith("gmail"));
  await waitFor(() => expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/Consultando documentação · 1ª visita/i)).toBeInTheDocument();
});

test("a leitura começada antes de atualizar o guia não devolve o guia antigo nem para o polling", async () => {
  const readyGuide = readyGuideState;
  const generating = { status: "generating" as const, content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null };
  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: readyGuide });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);
  await screen.findByRole("button", { name: /Atualizar guia/i });

  let finishStale: (value: ComposioToolkitDetailDto) => void = () => undefined;
  api.getConnectionToolkitDetail.mockReturnValueOnce(new Promise<ComposioToolkitDetailDto>((resolve) => { finishStale = resolve; }));
  const pending = currentPullRefresh()?.();

  api.refreshConnectionToolkitGuide.mockResolvedValue(generating);
  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: generating });
  fireEvent.click(screen.getByRole("button", { name: /Atualizar guia/i }));
  await waitFor(() => expect(api.refreshConnectionToolkitGuide).toHaveBeenCalledWith("gmail"));
  await screen.findByText(/Inspecionando/i);

  await act(async () => {
    finishStale({ ...baseDetail, tools: sampleTools, guide: readyGuide });
    await pending;
  });
  expect(screen.queryByRole("button", { name: /Atualizar guia/i })).toBeNull();
  expect(screen.getByText(/Inspecionando/i)).toBeInTheDocument();
});

test("a lista de ferramentas mostra 100 de cada vez e volta ao começo quando o filtro muda", async () => {
  const many = Array.from({ length: 250 }, (_, index) => ({
    slug: `GITHUB_TOOL_${String(index).padStart(3, "0")}`,
    name: `Tool ${index}`,
    description: "",
    access: "read" as const,
    enabledInChat: false,
    params: [],
  }));
  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: many });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  const more = await screen.findByRole("button", { name: "Mostrar mais 100 · 100 de 250" });
  expect(screen.getAllByText(/^GITHUB_TOOL_/)).toHaveLength(100);

  fireEvent.click(more);
  fireEvent.click(screen.getByRole("button", { name: "Mostrar mais 50 · 200 de 250" }));
  expect(screen.getAllByText(/^GITHUB_TOOL_/)).toHaveLength(250);
  expect(screen.queryByRole("button", { name: /Mostrar mais/ })).toBeNull();

  fireEvent.change(screen.getByRole("searchbox", { name: "Filtrar ferramentas disponíveis" }), { target: { value: "Tool" } });
  expect(screen.getAllByText(/^GITHUB_TOOL_/)).toHaveLength(100);
});

test("uma carga começada antes da leitura do polling não devolve o guia gerando por cima do pronto", async () => {
  const generating = { status: "generating" as const, content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null };
  api.getConnectionToolkitDetail.mockResolvedValueOnce({ ...baseDetail, tools: sampleTools, guide: generating });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);
  await screen.findByText(/Inspecionando/i);

  let finishStale: (value: ComposioToolkitDetailDto) => void = () => undefined;
  api.getConnectionToolkitDetail.mockReturnValueOnce(new Promise<ComposioToolkitDetailDto>((resolve) => { finishStale = resolve; }));
  const pending = currentPullRefresh()?.();

  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: readyGuideState });
  expect(await screen.findByText(readyGuideContent.overview, undefined, { timeout: 4000 })).toBeInTheDocument();

  await act(async () => {
    finishStale({ ...baseDetail, tools: sampleTools, guide: generating });
    await pending;
  });
  expect(screen.getByText(readyGuideContent.overview)).toBeInTheDocument();
  expect(screen.queryByText(/Inspecionando/i)).toBeNull();
});

test("atualizar o guia mantém o anterior à vista até o novo ficar pronto", async () => {
  const regenerating: ComposioToolkitGuideStateDto = { ...readyGuideState, status: "generating" };
  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: readyGuideState });
  api.refreshConnectionToolkitGuide.mockImplementation(async () => {
    api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: regenerating });
    return regenerating;
  });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  fireEvent.click(await screen.findByRole("button", { name: "Atualizar guia" }));
  expect(await screen.findByText("Gerando um guia novo · este fica até ele ficar pronto")).toBeInTheDocument();
  expect(screen.getByText(readyGuideContent.overview)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Rascunhos" })).toBeInTheDocument();
  expect(screen.queryByText(/Consultando documentação/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Atualizar guia" })).toBeNull();
});

test("se a geração nova falha, o guia anterior continua com o erro e dá para tentar de novo", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    tools: sampleTools,
    guide: { ...readyGuideState, status: "failed", error: "Sem modelo configurado." },
  });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Não foi possível gerar um guia novo; este é o anterior. Sem modelo configurado.",
  );
  expect(screen.getByText(readyGuideContent.overview)).toBeInTheDocument();
  expect(screen.queryByText("Não foi possível gerar o guia inicial")).toBeNull();
  expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
});

test("com o limite da semana atingido, o botão de atualizar dá lugar à data em que libera", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({
    ...baseDetail,
    tools: sampleTools,
    guide: { ...readyGuideState, refreshAvailableAt: "2026-12-23T12:00:00.000Z" },
  });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  expect(await screen.findByText("Limite de 3 atualizações por semana · libera em 23/12")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Atualizar guia" })).toBeNull();
});

test("o 429 de pedidos demais em andamento não é o limite semanal do guia: mostra o texto do servidor", async () => {
  const text = "Você já tem 10 pedidos em andamento. Espere um deles terminar, ou cancele algum, e tente de novo.";
  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: readyGuideState });
  api.refreshConnectionToolkitGuide.mockRejectedValue(new ApiError(429, "POST -> 429", "open_run_limit", text));
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  fireEvent.click(await screen.findByRole("button", { name: "Atualizar guia" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(text);
});

test("a recusa do limite mostra o aviso e relê o detalhe com a data", async () => {
  api.getConnectionToolkitDetail.mockResolvedValue({ ...baseDetail, tools: sampleTools, guide: readyGuideState });
  api.refreshConnectionToolkitGuide.mockImplementation(async () => {
    api.getConnectionToolkitDetail.mockResolvedValue({
      ...baseDetail,
      tools: sampleTools,
      guide: { ...readyGuideState, refreshAvailableAt: "2026-12-23T12:00:00.000Z" },
    });
    throw new ApiError(429, "O guia deste serviço já foi atualizado 3 vezes nesta semana.");
  });
  render(<ConnectionDetailScreen userId="user-1" slug="gmail" />);

  fireEvent.click(await screen.findByRole("button", { name: "Atualizar guia" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("O guia deste serviço já foi atualizado 3 vezes nesta semana.");
  expect(await screen.findByText("Limite de 3 atualizações por semana · libera em 23/12")).toBeInTheDocument();
  expect(api.getConnectionToolkitDetail).toHaveBeenCalledTimes(2);
});
