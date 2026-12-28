import type { AgentsStore } from "@repo/agents/store";
import { openTempAgentsStore, type TempAgentsStore } from "@repo/agents/store/testing";
import type { ComposioAccount, ComposioToolkitDetails, ConnectionStart, ConnectionsGateway } from "@repo/connections";
import type { ComposioKeyFormDto, ComposioToolDto, ComposioToolkitDto, ComposioToolkitGuideContentDto } from "@repo/contracts";
import { afterEach, expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance } from "../../server/route-registrar";
import {
  deleteComposioConnectionRoute,
  getComposioToolkitDetailRoute,
  listComposioConnectionsRoute,
  refreshComposioToolkitGuideRoute,
  searchComposioToolkitsRoute,
  startComposioConnectionRoute,
} from "./composio-connections.route";
import {
  DeleteComposioConnectionUseCase,
  GetComposioToolkitDetailUseCase,
  ListComposioConnectionsUseCase,
  RefreshComposioToolkitGuideUseCase,
  SearchComposioToolkitsUseCase,
  StartComposioConnectionUseCase,
} from "./composio-connections.usecase";
import type { PersonConnections } from "./person-connections";
import { as, registerApiRoutes } from "../../testing/auth-badges";

const session = as("auth-user-1");

const gmail: ComposioToolkitDto = { slug: "gmail", name: "Gmail", logo: "https://logo/gmail.svg", description: "E-mail" };
const github: ComposioToolkitDto = { slug: "github", name: "GitHub", logo: null, description: null };
const exaForm: ComposioKeyFormDto = {
  fields: [{ name: "generic_api_key", label: "Chave de API", description: "Your Exa API key", required: true, secret: true, defaultValue: null }],
  helpUrl: "https://dashboard.exa.ai/api-keys",
};

const gmailDetail: ComposioToolkitDetails = {
  ...gmail,
  categories: ["Communication"],
  authSchemes: ["OAUTH2"],
  toolsCount: 14,
  docs: {
    composioMcpUrl: "https://docs.composio.dev/docs/mcp",
    composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail",
    serviceAppUrl: "https://mail.google.com/",
  },
  managedLogin: true,
  keyForm: null,
};

const exaDetail: ComposioToolkitDetails = {
  slug: "exa",
  name: "Exa",
  logo: null,
  description: null,
  categories: ["Search"],
  authSchemes: ["API_KEY"],
  toolsCount: 9,
  docs: {
    composioMcpUrl: "https://docs.composio.dev/docs/mcp",
    composioToolkitUrl: "https://docs.composio.dev/toolkits/exa",
    serviceAppUrl: null,
  },
  managedLogin: false,
  keyForm: exaForm,
};

const githubDetail: ComposioToolkitDetails = {
  ...github,
  categories: ["Developer Tools"],
  authSchemes: ["OAUTH2"],
  toolsCount: 28,
  docs: {
    composioMcpUrl: "https://docs.composio.dev/docs/mcp",
    composioToolkitUrl: "https://docs.composio.dev/toolkits/github",
    serviceAppUrl: "https://github.com/",
  },
  managedLogin: true,
  keyForm: null,
};

class FakeComposio implements ConnectionsGateway {
  /** As contas do projeto da chave; a `ca_other` da outra pessoa vive em outro projeto. */
  accounts: ComposioAccount[] = [
    { id: "ca_expired", toolkitSlug: "github", status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
    { id: "ca_gmail_old", toolkitSlug: "gmail", status: "EXPIRED", alias: "trabalho", createdAt: "2026-11-20T00:00:00Z" },
    { id: "ca_gmail", toolkitSlug: "gmail", status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-02T00:00:00Z" },
    { id: "ca_abandoned", toolkitSlug: "notion", status: "INITIATED", alias: null, createdAt: "2026-12-03T00:00:00Z" },
    { id: "ca_gmail_abandoned", toolkitSlug: "gmail", status: "INITIATED", alias: null, createdAt: "2026-12-04T00:00:00Z" },
  ];
  searches: Array<{ query: string; limit: number }> = [];
  started: Array<{ userId: string; toolkit: string; callbackUrl?: string }> = [];
  connected: Array<{ userId: string; toolkit: string; credentials: Readonly<Record<string, string>> }> = [];
  deleted: string[] = [];
  toolsByToolkit = new Map<string, ComposioToolDto[]>([
    ["gmail", [
      {
        slug: "GMAIL_SEND_EMAIL",
        name: "Send Email",
        description: "Envia e-mail",
        access: "send",
        enabledInChat: true,
        params: [
          { name: "recipient_email", type: "string", required: true, description: "Destinatário" },
          { name: "cc", type: "string[]", required: false, description: null },
        ],
      },
      {
        slug: "GMAIL_LIST_LABELS",
        name: "List Labels",
        description: "Lista marcadores",
        access: "read",
        enabledInChat: false,
        params: [],
      },
      {
        slug: "GMAIL_FETCH_EMAILS",
        name: "Fetch Emails",
        description: "Busca e-mails",
        access: "read",
        enabledInChat: true,
        params: [{ name: "query", type: "string", required: false, description: "Filtro Gmail" }],
      },
      {
        slug: "GMAIL_CREATE_EMAIL_DRAFT",
        name: "Create Draft",
        description: "Cria rascunho",
        access: "write",
        enabledInChat: true,
        params: [{ name: "subject", type: "string", required: true, description: "Assunto" }],
      },
    ]],
  ]);

  searchToolkits(query: string, limit: number) {
    this.searches.push({ query, limit });
    return Promise.resolve([gmail, github]);
  }
  toolkitsBySlug(slugs: readonly string[]) {
    return Promise.resolve([gmail, github].filter((toolkit) => slugs.includes(toolkit.slug)));
  }
  getToolkit(slug: string) {
    const normalized = slug.trim().toLowerCase();
    return Promise.resolve([gmailDetail, githubDetail, exaDetail].find((toolkit) => toolkit.slug === normalized) ?? null);
  }
  listTools(slug: string) {
    return Promise.resolve(this.toolsByToolkit.get(slug.trim().toLowerCase()) ?? []);
  }
  listAccounts() {
    return Promise.resolve(this.accounts);
  }
  startConnection(userId: string, toolkit: string, callbackUrl?: string): Promise<ConnectionStart> {
    this.started.push({ userId, toolkit, callbackUrl });
    return Promise.resolve(toolkit === "exa" ? { kind: "key", form: exaForm } : { kind: "login", redirectUrl: `https://connect.composio.dev/link/${toolkit}` });
  }
  connectWithKey(userId: string, toolkit: string, credentials: Readonly<Record<string, string>>) {
    this.connected.push({ userId, toolkit, credentials });
    return Promise.resolve();
  }
  deleteAccount(accountId: string) {
    this.deleted.push(accountId);
    return Promise.resolve();
  }
}

let tempAgents: TempAgentsStore | undefined;
afterEach(() => {
  tempAgents?.cleanup();
  tempAgents = undefined;
});

function appWith(gateway: ConnectionsGateway | undefined, agents?: AgentsStore) {
  const connections: PersonConnections = { forUser: async () => gateway };
  const app = createFastifyInstance();
  registerApiRoutes(app, [
    listComposioConnectionsRoute(new ListComposioConnectionsUseCase(connections)),
    searchComposioToolkitsRoute(new SearchComposioToolkitsUseCase(connections)),
    getComposioToolkitDetailRoute(new GetComposioToolkitDetailUseCase(connections, agents)),
    refreshComposioToolkitGuideRoute(new RefreshComposioToolkitGuideUseCase(connections, agents)),
    startComposioConnectionRoute(new StartComposioConnectionUseCase(connections)),
    deleteComposioConnectionRoute(new DeleteComposioConnectionUseCase(connections)),
  ], { idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

test("GET /api/ai/connections lists the user's accounts with the service name, working ones first, without abandoned links", async () => {
  const app = appWith(new FakeComposio());

  const response = await app.inject({ method: "GET", url: "/api/ai/connections", headers: session });

  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({
    configured: true,
    connections: [
    { id: "ca_gmail", toolkit: gmail, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-02T00:00:00Z" },
    { id: "ca_expired", toolkit: github, status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
    { id: "ca_gmail_old", toolkit: gmail, status: "EXPIRED", alias: "trabalho", createdAt: "2026-11-20T00:00:00Z" },
    ],
  });
  await app.close();
});

test("without the person's Composio key the list says it is not configured and the other routes answer 409", async () => {
  const app = appWith(undefined);

  const list = await app.inject({ method: "GET", url: "/api/ai/connections", headers: session });
  const search = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits?query=gm", headers: session });
  const detail = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers: session });
  const start = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "gmail", callbackUrl: "http://localhost:3000/u/conexoes" } });
  const remove = await app.inject({ method: "DELETE", url: "/api/ai/connections/ca_gmail", headers: session });

  expect(JSON.parse(list.body)).toEqual({ configured: false, connections: [] });
  expect([search.statusCode, detail.statusCode, start.statusCode, remove.statusCode]).toEqual([409, 409, 409, 409]);
  await app.close();
});

test("GET /api/ai/connections/toolkits searches the catalog by text with a capped limit", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits?query=%20gmail%20", headers: session });
  await app.inject({ method: "GET", url: "/api/ai/connections/toolkits?limit=500", headers: session });

  expect(JSON.parse(response.body)).toEqual([gmail, github]);
  expect(composio.searches).toEqual([{ query: "gmail", limit: 24 }, { query: "", limit: 50 }]);
  await app.close();
});

test("POST /api/ai/connections opens the Connect Link for the signed-in user with the callback", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({
    method: "POST", url: "/api/ai/connections", headers: session,
    payload: { toolkit: "Gmail", callbackUrl: "https://app.braid.local:8443/u1/conexoes" },
  });

  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({ kind: "login", redirectUrl: "https://connect.composio.dev/link/gmail" });
  expect(composio.started).toEqual([{ userId: "auth-user-1", toolkit: "gmail", callbackUrl: "https://app.braid.local:8443/u1/conexoes" }]);
  await app.close();
});

test("POST /api/ai/connections without a callback lets Composio show its own end page (the Android app)", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "github" } });

  expect(response.statusCode).toBe(200);
  expect(composio.started).toEqual([{ userId: "auth-user-1", toolkit: "github", callbackUrl: undefined }]);
  await app.close();
});

test("POST /api/ai/connections says what to ask for when the service has no login, and connects with what the person typed", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const start = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "exa" } });
  const save = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "Exa", credentials: { generic_api_key: "exa-de-mentira-0123" } } });
  const detail = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/exa", headers: session });

  expect(JSON.parse(start.body)).toEqual({ kind: "key", form: exaForm });
  expect(save.statusCode).toBe(200);
  expect(JSON.parse(save.body)).toEqual({ kind: "connected" });
  expect(composio.connected).toEqual([{ userId: "auth-user-1", toolkit: "exa", credentials: { generic_api_key: "exa-de-mentira-0123" } }]);
  // Os detalhes trazem o mesmo formulario.
  expect(JSON.parse(detail.body).keyForm).toEqual(exaForm);
  await app.close();
});

test.each([
  ["no field", {}],
  ["a field name out of format", { "exa-de-mentira-0123 ": "x" }],
  ["a value that is not text", { generic_api_key: 7 }],
])("POST /api/ai/connections refuses credentials with %s, without repeating them", async (_case, credentials) => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "exa", credentials } });

  expect(response.statusCode).toBe(400);
  expect(response.body).not.toContain("exa-de-mentira");
  expect([composio.started, composio.connected]).toEqual([[], []]);
  await app.close();
});

test("POST /api/ai/connections refuses a callback that is not http(s) and a malformed service", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const badCallback = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "gmail", callbackUrl: "javascript:alert(1)" } });
  const badToolkit = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "../x", callbackUrl: "https://ok.example/c" } });

  expect([badCallback.statusCode, badToolkit.statusCode]).toEqual([400, 400]);
  expect(composio.started).toEqual([]);
  await app.close();
});

test("DELETE /api/ai/connections/:id removes only the user's own account", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const own = await app.inject({ method: "DELETE", url: "/api/ai/connections/ca_gmail", headers: session });
  const other = await app.inject({ method: "DELETE", url: "/api/ai/connections/ca_other", headers: session });

  expect(own.statusCode).toBe(204);
  expect(other.statusCode).toBe(404);
  expect(composio.deleted).toEqual(["ca_gmail"]);
  await app.close();
});

test("GET /api/ai/connections/toolkits/:slug returns toolkit details, sorted visible accounts, docs, and chat support", async () => {
  const app = appWith(new FakeComposio());

  const gmailRes = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/Gmail", headers: session });
  const githubRes = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/github", headers: session });

  expect(gmailRes.statusCode).toBe(200);
  expect(JSON.parse(gmailRes.body)).toEqual({
    slug: "gmail",
    name: "Gmail",
    logo: "https://logo/gmail.svg",
    description: "E-mail",
    categories: ["Communication"],
    authSchemes: ["OAUTH2"],
    toolsCount: 14,
    docs: gmailDetail.docs,
    keyForm: null,
    accounts: [
    { id: "ca_gmail", toolkit: gmail, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-02T00:00:00Z" },
    { id: "ca_gmail_old", toolkit: gmail, status: "EXPIRED", alias: "trabalho", createdAt: "2026-11-20T00:00:00Z" },
    ],
    chatSupport: { status: "enabled", command: "/email", label: "Ativo no chat via /email" },
    tools: [
      {
        slug: "GMAIL_FETCH_EMAILS",
        name: "Fetch Emails",
        description: "Busca e-mails",
        access: "read",
        enabledInChat: true,
        params: [{ name: "query", type: "string", required: false, description: "Filtro Gmail" }],
      },
      {
        slug: "GMAIL_CREATE_EMAIL_DRAFT",
        name: "Create Draft",
        description: "Cria rascunho",
        access: "write",
        enabledInChat: true,
        params: [{ name: "subject", type: "string", required: true, description: "Assunto" }],
      },
      {
        slug: "GMAIL_SEND_EMAIL",
        name: "Send Email",
        description: "Envia e-mail",
        access: "send",
        enabledInChat: true,
        params: [
          { name: "recipient_email", type: "string", required: true, description: "Destinatário" },
          { name: "cc", type: "string[]", required: false, description: null },
        ],
      },
      {
        slug: "GMAIL_LIST_LABELS",
        name: "List Labels",
        description: "Lista marcadores",
        access: "read",
        enabledInChat: false,
        params: [],
      },
    ],
    guide: { status: "unavailable", content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null },
  });

  expect(githubRes.statusCode).toBe(200);
  expect(JSON.parse(githubRes.body)).toEqual({
    slug: "github",
    name: "GitHub",
    logo: null,
    description: null,
    categories: ["Developer Tools"],
    authSchemes: ["OAUTH2"],
    toolsCount: 28,
    docs: githubDetail.docs,
    keyForm: null,
    accounts: [
    { id: "ca_expired", toolkit: github, status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
    ],
    chatSupport: { status: "planned", command: null, label: "Conta pronta · comando no chat em breve" },
    tools: [],
    guide: { status: "unavailable", content: null, toolCount: null, generatedAt: null, error: null, refreshAvailableAt: null },
  });
  await app.close();
});

test("GET /api/ai/connections/toolkits/:slug returns 404 when toolkit does not exist", async () => {
  const app = appWith(new FakeComposio());

  const missing = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/unknown", headers: session });

  expect(missing.statusCode).toBe(404);
  await app.close();
});

const sampleGuide: ComposioToolkitGuideContentDto = {
  overview: "Permite buscar, ler e enviar e-mails na sua caixa do Gmail.",
  capabilities: [
    { group: "Leitura", access: "read", accessNote: "somente leitura", items: ["Buscar e-mails"] },
  ],
  examples: [{ command: "/email", prompt: "Resuma meus e-mails não lidos." }],
  caveats: ["O envio envia imediatamente."],
  officialMcpDocUrl: "https://docs.composio.dev/docs/mcp",
};

test("first visit enqueues toolkit-guide idempotently, serves cached ready guide on revisit, and refresh creates a new run", async () => {
  tempAgents = openTempAgentsStore();
  const agents = tempAgents.store;
  const app = appWith(new FakeComposio(), agents);

  // 1st visit -> generates run + marks generating
  const first = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers: session });
  expect(first.statusCode).toBe(200);
  expect(JSON.parse(first.body).guide).toEqual({
    status: "generating",
    content: null,
    toolCount: null,
    generatedAt: null,
    error: null,
    refreshAvailableAt: null,
  });

  const runsAfterFirst = await agents.runs.list("auth-user-1", { kind: "toolkit-guide" });
  expect(runsAfterFirst).toHaveLength(1);
  expect(runsAfterFirst[0]?.payload).toEqual({ toolkitSlug: "gmail" });

  // 2nd visit while generating (even by another user) -> does not duplicate run
  const second = await app.inject({
    method: "GET",
    url: "/api/ai/connections/toolkits/gmail",
    headers: as("other-user"),
  });
  expect(second.statusCode).toBe(200);
  expect(JSON.parse(second.body).guide.status).toBe("generating");
  expect(await agents.runs.list("other-user", { kind: "toolkit-guide" })).toHaveLength(0);

  // Refresh while actively generating returns current generating without duplicating run
  const refreshWhileActive = await app.inject({
    method: "POST",
    url: "/api/ai/connections/toolkits/gmail/guide/refresh",
    headers: session,
  });
  expect(refreshWhileActive.statusCode).toBe(200);
  expect(JSON.parse(refreshWhileActive.body).status).toBe("generating");
  expect(await agents.runs.list("auth-user-1", { kind: "toolkit-guide" })).toHaveLength(1);

  // Worker marks guide ready
  await agents.toolkitGuides.markReady("gmail", {
    guide: sampleGuide,
    toolCount: 4,
    generatedAt: "2026-12-16T12:00:00.000Z",
    runId: runsAfterFirst[0]?.id,
  });

  // Subsequent visit returns cached ready guide immediately
  const cached = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers: session });
  expect(cached.statusCode).toBe(200);
  expect(JSON.parse(cached.body).guide).toEqual({
    status: "ready",
    content: sampleGuide,
    toolCount: 4,
    generatedAt: "2026-12-16T12:00:00.000Z",
    error: null,
    refreshAvailableAt: null,
  });
  expect(await agents.runs.list("auth-user-1", { kind: "toolkit-guide" })).toHaveLength(1);

  // Refresh after ready creates a new run and resets status to generating
  const refreshed = await app.inject({
    method: "POST",
    url: "/api/ai/connections/toolkits/gmail/guide/refresh",
    headers: session,
  });
  expect(refreshed.statusCode).toBe(200);
  // O guia anterior vem junto enquanto o novo e gerado.
  expect(JSON.parse(refreshed.body)).toEqual({
    status: "generating",
    content: sampleGuide,
    toolCount: 4,
    generatedAt: "2026-12-16T12:00:00.000Z",
    error: null,
    refreshAvailableAt: null,
  });
  expect(await agents.runs.list("auth-user-1", { kind: "toolkit-guide" })).toHaveLength(2);

  // Se a geracao nova falha, o guia anterior continua visivel, com o erro da tentativa.
  const refreshRunId = (await agents.toolkitGuides.get("gmail"))?.runId ?? undefined;
  await agents.toolkitGuides.markFailed("gmail", { error: "Sem modelo configurado.", runId: refreshRunId });
  const afterFailure = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers: session });
  expect(JSON.parse(afterFailure.body).guide).toEqual({
    status: "failed",
    content: sampleGuide,
    toolCount: 4,
    generatedAt: "2026-12-16T12:00:00.000Z",
    error: "Sem modelo configurado.",
    refreshAvailableAt: null,
  });
  await app.close();
});

test("refresh accepts 3 per service in 7 days and answers 429 with the next date after that", async () => {
  let now = new Date("2026-12-16T12:00:00.000Z");
  tempAgents = openTempAgentsStore({ now: () => now });
  const agents = tempAgents.store;
  const app = appWith(new FakeComposio(), agents);
  const refresh = () =>
    app.inject({ method: "POST", url: "/api/ai/connections/toolkits/gmail/guide/refresh", headers: session });

  for (const at of ["2026-12-16T12:00:00.000Z", "2026-12-17T12:00:00.000Z", "2026-12-18T12:00:00.000Z"]) {
    now = new Date(at);
    const accepted = await refresh();
    expect(accepted.statusCode).toBe(200);
    // Termina a geracao: com uma ativa, o pedido reaproveita a execucao e nao conta.
    const [job] = await agents.jobs.claim(["toolkit-guide"], 1);
    await agents.jobs.complete(
      { jobId: job.id, fencingToken: job.fencingToken },
      { status: "failed", error: "falhou", retryable: false },
    );
  }
  // A terceira ja diz quando cabe a proxima.
  const detail = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers: session });
  expect(JSON.parse(detail.body).guide.refreshAvailableAt).toBe("2026-12-23T12:00:00.000Z");

  now = new Date("2026-12-19T12:00:00.000Z");
  const refused = await refresh();
  expect(refused.statusCode).toBe(429);
  expect(JSON.parse(refused.body)).toMatchObject({
    error: "O guia deste serviço já foi atualizado 3 vezes nesta semana.",
    refreshAvailableAt: "2026-12-23T12:00:00.000Z",
  });
  expect(await agents.runs.list("auth-user-1", { kind: "toolkit-guide" })).toHaveLength(3);
  await app.close();
});

test("failed guide returns error and recovers on refresh; missing toolkit returns 404 and a person without a key 409", async () => {
  tempAgents = openTempAgentsStore();
  const agents = tempAgents.store;
  const app = appWith(new FakeComposio(), agents);

  await agents.toolkitGuides.markFailed("github", { error: "Falha ao consultar o modelo." });

  const detail = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/github", headers: session });
  expect(detail.statusCode).toBe(200);
  expect(JSON.parse(detail.body).guide).toEqual({
    status: "failed",
    content: null,
    toolCount: null,
    generatedAt: null,
    error: "Falha ao consultar o modelo.",
    refreshAvailableAt: null,
  });

  const retry = await app.inject({
    method: "POST",
    url: "/api/ai/connections/toolkits/github/guide/refresh",
    headers: session,
  });
  expect(retry.statusCode).toBe(200);
  expect(JSON.parse(retry.body).status).toBe("generating");

  const missing = await app.inject({
    method: "POST",
    url: "/api/ai/connections/toolkits/unknown/guide/refresh",
    headers: session,
  });
  expect(missing.statusCode).toBe(404);
  await app.close();

  const unconfiguredApp = appWith(undefined, agents);
  const unconfigured = await unconfiguredApp.inject({
    method: "POST",
    url: "/api/ai/connections/toolkits/gmail/guide/refresh",
    headers: session,
  });
  expect(unconfigured.statusCode).toBe(409);
  await unconfiguredApp.close();
});

test("atomic enqueue sets run_id before job claim and GET reconciles stale generating rows (missing or succeeded run)", async () => {
  tempAgents = openTempAgentsStore();
  const agents = tempAgents.store;
  const app = appWith(new FakeComposio(), agents);

  // 1st visit atomically creates run + job + composio_toolkit_guides.run_id
  const first = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers: session });
  expect(first.statusCode).toBe(200);
  const [claimedFirst] = await agents.jobs.claim(["toolkit-guide"], 1);
  expect(claimedFirst).toBeDefined();
  expect((await agents.toolkitGuides.get("gmail"))?.runId).toBe(claimedFirst.runId);

  // Simulate run completing as succeeded WITHOUT updating composio_toolkit_guides (stale generating)
  await agents.jobs.complete(
    { jobId: claimedFirst.id, fencingToken: claimedFirst.fencingToken },
    { status: "succeeded", result: { outcome: "skipped" } },
  );
  const afterSucceededWithoutGuide = await app.inject({
    method: "GET",
    url: "/api/ai/connections/toolkits/gmail",
    headers: session,
  });
  expect(afterSucceededWithoutGuide.statusCode).toBe(200);
  expect(JSON.parse(afterSucceededWithoutGuide.body).guide).toEqual({
    status: "failed",
    content: null,
    toolCount: null,
    generatedAt: null,
    error: "Não foi possível gerar o guia inicial deste serviço.",
    refreshAvailableAt: null,
  });

  // Simulate generating row pointing to a missing run -> GET reconciles to failed
  await agents.toolkitGuides.beginGeneration("github", "missing-run-id");
  const afterMissingRun = await app.inject({
    method: "GET",
    url: "/api/ai/connections/toolkits/github",
    headers: session,
  });
  expect(afterMissingRun.statusCode).toBe(200);
  expect(JSON.parse(afterMissingRun.body).guide).toEqual({
    status: "failed",
    content: null,
    toolCount: null,
    generatedAt: null,
    error: "Não foi possível gerar o guia inicial deste serviço.",
    refreshAvailableAt: null,
  });

  // Refresh after stale failure enqueues a new run and updates run_id before worker can claim it
  const refreshed = await app.inject({
    method: "POST",
    url: "/api/ai/connections/toolkits/gmail/guide/refresh",
    headers: session,
  });
  expect(refreshed.statusCode).toBe(200);
  expect(JSON.parse(refreshed.body).status).toBe("generating");
  const [claimedRefresh] = await agents.jobs.claim(["toolkit-guide"], 1);
  expect(claimedRefresh).toBeDefined();
  expect(claimedRefresh.runId).not.toBe(claimedFirst.runId);
  expect((await agents.toolkitGuides.get("gmail"))?.runId).toBe(claimedRefresh.runId);

  await app.close();
});

test("o guia e escrito com o modelo de quem abre: quem nao tem modelo nao o enfileira, nao o atualiza nem o deixa falho para os outros", async () => {
  tempAgents = openTempAgentsStore();
  const agents = tempAgents.store;
  const gateway = new FakeComposio();
  const connections: PersonConnections = { forUser: async () => gateway };
  const problem = { code: "model_key_missing", message: "Falta a chave do provedor Groq." };
  const modelProblem = async (userId: string) => (userId === "auth-user-1" ? problem : undefined);
  const app = createFastifyInstance();
  registerApiRoutes(app, [
    getComposioToolkitDetailRoute(new GetComposioToolkitDetailUseCase(connections, agents, modelProblem)),
    refreshComposioToolkitGuideRoute(new RefreshComposioToolkitGuideUseCase(connections, agents, modelProblem)),
  ], { idempotencyStore: new InMemoryIdempotencyStore() });
  const other = as("other-user");
  const open = async (headers: Record<string, string>) =>
    JSON.parse((await app.inject({ method: "GET", url: "/api/ai/connections/toolkits/gmail", headers })).body).guide;

  expect(await open(session)).toMatchObject({ status: "failed", error: problem.message, content: null });
  expect(await agents.toolkitGuides.get("gmail")).toBeUndefined();

  const refused = await app.inject({ method: "POST", url: "/api/ai/connections/toolkits/gmail/guide/refresh", headers: session });
  expect(refused.statusCode).toBe(400);
  expect(JSON.parse(refused.body)).toMatchObject({ error: problem.message, code: problem.code });
  expect(await agents.runs.list("auth-user-1", { kind: "toolkit-guide" })).toHaveLength(0);

  expect((await open(other)).status).toBe("generating");
  expect(await agents.runs.list("other-user", { kind: "toolkit-guide" })).toHaveLength(1);

  // A chave de quem abriu caiu entre o pedido e o worker: o erro dele nao aparece para os demais.
  const guide = await agents.toolkitGuides.get("gmail");
  await agents.toolkitGuides.markFailed("gmail", { error: "model_key_refused: O provedor Groq recusou a sua chave.", runId: guide?.runId ?? undefined });
  const shown = await open(session);
  expect(shown.status).toBe("failed");
  expect(shown.error).not.toContain("Groq");
  expect(shown.error).not.toContain("model_");
});
