/**
 * Fixtures das Conexões do Composio: as respostas de `GET /api/ai/connections`, `GET /api/ai/connections/toolkits`,
 * `GET /api/ai/connections/toolkits/:slug`, `POST /api/ai/connections/toolkits/:slug/guide/refresh` e
 * `POST /api/ai/connections`, validadas pelos schemas do contrato. O app não manda `callbackUrl`: o Composio mostra a
 * própria página de fim e o app relê as contas quando volta ao primeiro plano.
 */
import {
  composioConnectionsSchema,
  composioToolkitDetailSchema,
  composioToolkitGuideStateSchema,
  composioToolkitSchema,
  startComposioConnectionInputSchema,
  startComposioConnectionResultSchema,
} from "../../../packages/contracts/src/schemas";
import { COMPOSIO_KEY_TEXTS, COMPOSIO_KEY_URL } from "@/lib/connections/key-texts";
import { SEARCH_SERVICES, SERVICE_KEY_TEXTS } from "@/lib/connections/service-key-texts";

const GMAIL = { slug: "gmail", name: "Gmail", logo: "https://logos.composio.dev/api/gmail", description: "E-mail do Google" };
const NOTION = { slug: "notion", name: "Notion", logo: null, description: null };
const GITHUB = { slug: "github", name: "GitHub", logo: "https://logos.composio.dev/api/github", description: "Código e issues" };

const EXA = { slug: "exa", name: "Exa", logo: null, description: "Busca na web" };
/** Um serviço sem login com dois dados: a chave e o endereço da conta, que já vem sugerido. */
const EXA_KEY_FORM = {
  fields: [
    { name: "generic_api_key", label: "API Key", description: "A chave da sua conta do Exa.", required: true, secret: true, defaultValue: null },
    { name: "base_url", label: "Endereço da API", description: null, required: false, secret: false, defaultValue: "https://api.exa.ai" },
  ],
  helpUrl: "https://dashboard.exa.ai/api-keys",
};
const EXA_ACCOUNT = { id: "ca_exa", toolkit: EXA, status: "ACTIVE", alias: null, createdAt: "2026-12-05T10:00:00.000Z" } as const;

const GMAIL_ACCOUNT = { id: "ca_gmail", toolkit: GMAIL, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-01T10:00:00.000Z" } as const;
const NOTION_ACCOUNT = { id: "ca_notion", toolkit: NOTION, status: "EXPIRED", alias: null, createdAt: "2026-12-02T10:00:00.000Z" } as const;
const NOTION_ACTIVE_ACCOUNT = { id: "ca_notion_work", toolkit: NOTION, status: "ACTIVE", alias: "trabalho", createdAt: "2026-12-04T10:00:00.000Z" } as const;
const GITHUB_ACCOUNT = { id: "ca_github", toolkit: GITHUB, status: "FAILED", alias: "trabalho", createdAt: "2026-12-03T10:00:00.000Z" } as const;

const GMAIL_TOOLS = [
  {
    slug: "GMAIL_FETCH_EMAILS",
    name: "Buscar e-mails",
    description: "Lista mensagens da caixa de entrada com filtros de consulta.",
    access: "read",
    enabledInChat: true,
    params: [
      { name: "query", type: "string", required: false, description: "Consulta no formato de busca do Gmail." },
      { name: "max_results", type: "integer", required: false, description: null },
    ],
  },
  {
    slug: "GMAIL_CREATE_EMAIL_DRAFT",
    name: "Criar rascunho",
    description: "Cria um rascunho de e-mail sem enviar.",
    access: "write",
    enabledInChat: true,
    params: [
      { name: "recipient_email", type: "string", required: true, description: "Endereço do destinatário." },
      { name: "subject", type: "string", required: true, description: "Assunto do rascunho." },
      { name: "body", type: "string", required: true, description: "Corpo da mensagem." },
    ],
  },
  {
    slug: "GMAIL_SEND_EMAIL",
    name: "Enviar e-mail",
    description: "Envia um e-mail diretamente pela conta conectada.",
    access: "send",
    enabledInChat: false,
    params: [
      { name: "recipient_email", type: "string", required: true, description: "Destinatário principal." },
      { name: "subject", type: "string", required: true, description: "Assunto." },
    ],
  },
  {
    slug: "GMAIL_LIST_LABELS",
    name: "Listar marcadores",
    description: "Lista marcadores personalizados da conta.",
    access: "read",
    enabledInChat: false,
    params: [],
  },
] as const;

const GMAIL_GUIDE_CONTENT = {
  overview: "Permite buscar mensagens, ler threads, montar rascunhos e enviar e-mails pela sua conta Google.",
  capabilities: [
    {
      group: "Leitura e busca",
      access: "read",
      accessNote: null,
      items: ["Pesquisar e-mails por remetente, assunto ou palavra-chave", "Listar marcadores da conta"],
    },
    {
      group: "Escrita e rascunhos",
      access: "write",
      accessNote: "não envia sozinho",
      items: ["Preparar rascunhos com destinatário, assunto e corpo"],
    },
    {
      group: "Envio direto",
      access: "send",
      accessNote: "pede confirmação no chat",
      items: ["Enviar mensagens quando você confirmar explicitamente"],
    },
  ],
  examples: [
    { command: "/email", prompt: "Veja os e-mails não lidos de hoje e resuma os que pedem resposta." },
    { command: null, prompt: "Crie um rascunho para Ana confirmando a reunião de amanhã às 10h." },
  ],
  caveats: ["O envio de e-mail só acontece após confirmação explícita na conversa."],
  officialMcpDocUrl: "https://docs.composio.dev/docs/mcp",
} as const;

const GMAIL_BASE_DETAIL = {
  slug: "gmail",
  name: "Gmail",
  logo: "https://logos.composio.dev/api/gmail",
  description: "E-mail do Google",
  categories: ["Email", "Productivity"],
  authSchemes: ["OAUTH2"],
  toolsCount: 4,
  docs: {
    composioMcpUrl: "https://docs.composio.dev/docs/mcp",
    composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail",
    serviceAppUrl: "https://mail.google.com",
  },
  keyForm: null,
  accounts: [GMAIL_ACCOUNT],
  chatSupport: {
    status: "enabled",
    command: "/email",
    label: "Ativo no chat via /email",
  },
  tools: GMAIL_TOOLS,
} as const;

export function connectionsFixtures(): Record<string, unknown> {
  const fixtures: Record<string, unknown> = {
    "connections-key-texts": { ...COMPOSIO_KEY_TEXTS, url: COMPOSIO_KEY_URL },
    "connections-list": composioConnectionsSchema.parse({ configured: true, connections: [GMAIL_ACCOUNT, NOTION_ACCOUNT] }),
    "connections-list-reconnected": composioConnectionsSchema.parse({
      configured: true,
      connections: [GMAIL_ACCOUNT, { ...NOTION_ACCOUNT, status: "ACTIVE" }],
    }),
    // Depois da desconexão do Gmail: o servidor também já traz o Notion reconectado, para o teste distinguir a releitura
    // da remoção feita na tela.
    "connections-list-without-gmail": composioConnectionsSchema.parse({
      configured: true,
      connections: [{ ...NOTION_ACCOUNT, status: "ACTIVE" }],
    }),
    "connections-list-with-github": composioConnectionsSchema.parse({ configured: true, connections: [GMAIL_ACCOUNT, NOTION_ACCOUNT, GITHUB_ACCOUNT] }),
    "connections-empty": composioConnectionsSchema.parse({ configured: true, connections: [] }),
    "connections-unconfigured": composioConnectionsSchema.parse({ configured: false, connections: [] }),
    "connections-toolkits": composioToolkitSchema.array().parse([GMAIL, NOTION, GITHUB]),
    "connections-toolkits-github": composioToolkitSchema.array().parse([GITHUB]),
    "connections-start-input": startComposioConnectionInputSchema.parse({ toolkit: "github" }),
    "connections-start-result": startComposioConnectionResultSchema.parse({ kind: "login", redirectUrl: "https://connect.composio.dev/link/lk_abc123" }),
    // O serviço sem login: a chave dele é pedida no app e volta no mesmo POST.
    "connections-start-key": startComposioConnectionResultSchema.parse({ kind: "key", form: EXA_KEY_FORM }),
    "connections-start-key-input": startComposioConnectionInputSchema.parse({
      toolkit: "exa",
      credentials: { generic_api_key: "exa-0123456789", base_url: "https://api.exa.ai" },
    }),
    "connections-start-connected": startComposioConnectionResultSchema.parse({ kind: "connected" }),
    "connections-list-with-exa": composioConnectionsSchema.parse({ configured: true, connections: [GMAIL_ACCOUNT, NOTION_ACCOUNT, EXA_ACCOUNT] }),
    "connections-service-key-texts": {
      ...SERVICE_KEY_TEXTS,
      dialogTitle: SERVICE_KEY_TEXTS.dialogTitle("Exa"),
      optional: SERVICE_KEY_TEXTS.optional("Endereço"),
      getKey: SERVICE_KEY_TEXTS.getKey("Exa"),
      saved: SERVICE_KEY_TEXTS.saved("Exa"),
      searchServices: SEARCH_SERVICES,
    },
    "connections-detail-gmail-generating": composioToolkitDetailSchema.parse({
      ...GMAIL_BASE_DETAIL,
      guide: {
        status: "generating",
        content: null,
        toolCount: null,
        generatedAt: null,
        error: null,
        refreshAvailableAt: null,
      },
    }),
    "connections-detail-gmail-ready": composioToolkitDetailSchema.parse({
      ...GMAIL_BASE_DETAIL,
      guide: {
        status: "ready",
        content: GMAIL_GUIDE_CONTENT,
        toolCount: 4,
        generatedAt: "2026-12-16T12:00:00.000Z",
        error: null,
        refreshAvailableAt: null,
      },
    }),
    // Depois da desconexão: sem a conta e com o guia gerado mais tarde, para o teste distinguir a releitura da remoção
    // feita na tela.
    "connections-detail-gmail-disconnected": composioToolkitDetailSchema.parse({
      ...GMAIL_BASE_DETAIL,
      accounts: [],
      guide: {
        status: "ready",
        content: GMAIL_GUIDE_CONTENT,
        toolCount: 4,
        generatedAt: "2026-12-16T13:00:00.000Z",
        error: null,
        refreshAvailableAt: null,
      },
    }),
    "connections-detail-github-failed": composioToolkitDetailSchema.parse({
      slug: "github",
      name: "GitHub",
      logo: "https://logos.composio.dev/api/github",
      description: "Código e issues",
      categories: ["Developer Tools"],
      authSchemes: ["OAUTH2"],
      toolsCount: 1,
      docs: {
        composioMcpUrl: "https://docs.composio.dev/docs/mcp",
        composioToolkitUrl: "https://docs.composio.dev/toolkits/github",
        serviceAppUrl: null,
      },
      keyForm: null,
      accounts: [],
      chatSupport: {
        status: "planned",
        command: null,
        label: "Conta pronta · comando no chat em breve",
      },
      tools: [
        {
          slug: "GITHUB_LIST_ISSUES",
          name: "Listar issues",
          description: "Lista issues abertas de um repositório.",
          access: "read",
          enabledInChat: false,
          params: [{ name: "repo", type: "string", required: true, description: "Repositório no formato dono/nome." }],
        },
      ],
      guide: {
        status: "failed",
        content: null,
        toolCount: null,
        generatedAt: null,
        error: "Não foi possível gerar o guia inicial deste serviço.",
        refreshAvailableAt: null,
      },
    }),
    "connections-detail-notion-multi": composioToolkitDetailSchema.parse({
      slug: "notion",
      name: "Notion",
      logo: null,
      description: null,
      categories: [],
      authSchemes: [],
      toolsCount: 0,
      docs: {
        composioMcpUrl: "https://docs.composio.dev/docs/mcp",
        composioToolkitUrl: "https://docs.composio.dev/toolkits/notion",
        serviceAppUrl: null,
      },
      keyForm: null,
      accounts: [NOTION_ACTIVE_ACCOUNT, NOTION_ACCOUNT],
      chatSupport: {
        status: "planned",
        command: null,
        label: "Conta pronta · comando no chat em breve",
      },
      tools: [],
      guide: {
        status: "unavailable",
        content: null,
        toolCount: null,
        generatedAt: null,
        error: null,
        refreshAvailableAt: null,
      },
    }),
    "connections-guide-generating": composioToolkitGuideStateSchema.parse({
      status: "generating",
      content: null,
      toolCount: null,
      generatedAt: null,
      error: null,
      refreshAvailableAt: null,
    }),
    "connections-guide-ready": composioToolkitGuideStateSchema.parse({
      status: "ready",
      content: GMAIL_GUIDE_CONTENT,
      toolCount: 4,
      generatedAt: "2026-12-16T12:00:00.000Z",
      error: null,
      refreshAvailableAt: null,
    }),
    "connections-guide-failed": composioToolkitGuideStateSchema.parse({
      status: "failed",
      content: null,
      toolCount: null,
      generatedAt: null,
      error: "Tempo esgotado ao gerar o guia.",
      refreshAvailableAt: null,
    }),
  };
  // O GitHub depois de um guia novo: a releitura que vem depois do pedido o traz pronto (com outra contagem, para o
  // teste saber que a releitura chegou).
  fixtures["connections-detail-github-ready"] = composioToolkitDetailSchema.parse({
    ...(fixtures["connections-detail-github-failed"] as object),
    guide: {
      status: "ready",
      content: GMAIL_GUIDE_CONTENT,
      toolCount: 5,
      generatedAt: "2026-12-16T12:00:00.000Z",
      error: null,
      refreshAvailableAt: null,
    },
  });
  // Um servico sem login, antes e depois de salvar a chave.
  const exa = {
    ...EXA,
    categories: ["Search"],
    authSchemes: ["API_KEY"],
    toolsCount: 0,
    docs: {
      composioMcpUrl: "https://docs.composio.dev/docs/mcp",
      composioToolkitUrl: "https://docs.composio.dev/toolkits/exa",
      serviceAppUrl: "https://exa.ai",
    },
    keyForm: EXA_KEY_FORM,
    chatSupport: { status: "planned", command: null, label: "Conta pronta · comando no chat em breve" },
    tools: [],
    guide: { status: "unavailable", content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null },
  } as const;
  fixtures["connections-detail-exa"] = composioToolkitDetailSchema.parse({ ...exa, accounts: [] });
  fixtures["connections-detail-exa-connected"] = composioToolkitDetailSchema.parse({ ...exa, accounts: [EXA_ACCOUNT] });
  // Atualizacao do guia com um guia anterior: ele vem junto enquanto o novo e gerado e continua se a tentativa falhar.
  const regenerating = {
    status: "generating",
    content: GMAIL_GUIDE_CONTENT,
    toolCount: 4,
    generatedAt: "2026-12-16T12:00:00.000Z",
    error: null,
    refreshAvailableAt: null,
  } as const;
  fixtures["connections-guide-regenerating"] = composioToolkitGuideStateSchema.parse(regenerating);
  fixtures["connections-detail-gmail-regenerating"] = composioToolkitDetailSchema.parse({
    ...GMAIL_BASE_DETAIL,
    guide: regenerating,
  });
  fixtures["connections-detail-gmail-refresh-failed"] = composioToolkitDetailSchema.parse({
    ...GMAIL_BASE_DETAIL,
    guide: { ...regenerating, status: "failed", error: "Sem modelo configurado." },
  });
  // Limite da semana (3 atualizacoes por servico): o detalhe diz quando a proxima cabe; o 429 da recusa traz a mesma data.
  fixtures["connections-detail-gmail-refresh-locked"] = composioToolkitDetailSchema.parse({
    ...GMAIL_BASE_DETAIL,
    guide: { ...regenerating, status: "ready", refreshAvailableAt: "2026-12-23T12:00:00.000Z" },
  });
  fixtures["connections-guide-refresh-limit"] = {
    error: "O guia deste serviço já foi atualizado 3 vezes nesta semana.",
    refreshAvailableAt: "2026-12-23T12:00:00.000Z",
  };
  return fixtures;
}
