import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioConnectionsGateway, ComposioToolExecutor } from "./composio-gateway";
import { ConnectionRejectedError } from "./gateway";

const sdkMock = vi.hoisted(() => ({
  toolkitsGet: vi.fn(),
  toolkitsGetMany: vi.fn(),
  toolkitsList: vi.fn(),
  toolsList: vi.fn(),
  toolsExecute: vi.fn(),
  accountsList: vi.fn(),
  accountsRetrieve: vi.fn(),
  accountsLink: vi.fn(),
  accountsInitiate: vi.fn(),
  accountsDelete: vi.fn(),
  configsList: vi.fn(),
  configsCreate: vi.fn(),
  configsUpdate: vi.fn(),
}));

vi.mock("@composio/core", () => ({
  Composio: class {
    toolkits = {
      get: sdkMock.toolkitsGet,
      getMany: sdkMock.toolkitsGetMany,
    };
    tools = { execute: sdkMock.toolsExecute };
    connectedAccounts = { list: sdkMock.accountsList, link: sdkMock.accountsLink, initiate: sdkMock.accountsInitiate, delete: sdkMock.accountsDelete };
    authConfigs = { list: sdkMock.configsList, create: sdkMock.configsCreate, update: sdkMock.configsUpdate };
    getClient() {
      return {
        toolkits: { list: sdkMock.toolkitsList },
        tools: { list: sdkMock.toolsList },
        connectedAccounts: { retrieve: sdkMock.accountsRetrieve },
      };
    }
  },
}));

describe("ComposioConnectionsGateway.getToolkit", () => {
  beforeEach(() => {
    sdkMock.toolkitsGet.mockReset();
  });

  it("normalizes slug, extracts metadata, authSchemes and official doc links", async () => {
    sdkMock.toolkitsGet.mockResolvedValue({
      slug: "gmail",
      name: "Gmail",
      meta: {
        logo: "https://cdn.composio.dev/gmail.svg",
        description: "E-mail do Google",
        appUrl: "https://mail.google.com",
        toolsCount: 24,
        categories: [
          { slug: "communication", name: "Communication" },
          { slug: "productivity", name: "" },
        ],
      },
      composioManagedAuthSchemes: ["OAUTH2", "NO_AUTH"],
      authConfigDetails: [{ mode: "OAUTH2" }, { mode: "BEARER_TOKEN" }],
    });

    const gateway = new ComposioConnectionsGateway("test-key");
    const result = await gateway.getToolkit("  Gmail ");

    expect(sdkMock.toolkitsGet).toHaveBeenCalledWith("gmail");
    expect(result).toEqual({
      slug: "gmail",
      name: "Gmail",
      logo: "https://cdn.composio.dev/gmail.svg",
      description: "E-mail do Google",
      categories: ["Communication", "productivity"],
      authSchemes: ["OAUTH2", "BEARER_TOKEN"],
      toolsCount: 24,
      docs: {
        composioMcpUrl: "https://docs.composio.dev/docs/mcp",
        composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail",
        serviceAppUrl: "https://mail.google.com/",
      },
      managedLogin: true,
      keyForm: null,
    });
  });

  it("devolve null para servico sem esquema de autenticacao, que o SDK entrega sem o no_auth", async () => {
    sdkMock.toolkitsGet.mockResolvedValue({ slug: "hackernews", name: "Hacker News", composioManagedAuthSchemes: ["NO_AUTH"], authConfigDetails: [] });

    await expect(new ComposioConnectionsGateway("test-key").getToolkit("hackernews")).resolves.toBeNull();
  });

  it("returns null when Composio responds with not-found", async () => {
    const err = Object.assign(new Error("Toolkit with slug unknown not found"), {
      name: "ComposioToolkitNotFoundError",
      code: "TOOLKIT_NOT_FOUND",
    });
    sdkMock.toolkitsGet.mockRejectedValue(err);

    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.getToolkit("unknown")).resolves.toBeNull();
  });

  it("returns null for empty slug without calling SDK", async () => {
    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.getToolkit("   ")).resolves.toBeNull();
    expect(sdkMock.toolkitsGet).not.toHaveBeenCalled();
  });

  it("rethrows unexpected SDK errors", async () => {
    sdkMock.toolkitsGet.mockRejectedValue(new Error("Network timeout"));

    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.getToolkit("gmail")).rejects.toThrow("Network timeout");
  });
});

describe("ComposioConnectionsGateway.listTools", () => {
  beforeEach(() => {
    sdkMock.toolsList.mockReset();
  });

  it("busca ferramentas do toolkit, classifica acesso, extrai parâmetros e ordena chat -> read -> write -> send -> slug", async () => {
    sdkMock.toolsList.mockResolvedValue({ next_cursor: null, items: [
      {
        slug: "GMAIL_REPLY_TO_THREAD",
        name: "Reply to Thread",
        description: "Responde a uma thread",
        tags: [],
        input_parameters: {
          type: "object",
          required: ["thread_id"],
          properties: {
            body: { type: "string" },
            thread_id: { type: "string", description: "ID da thread" },
          },
        },
      },
      {
        slug: "GMAIL_DELETE_DRAFT",
        name: "Delete Draft",
        description: "Apaga rascunho",
        tags: ["destructiveHint"],
      },
      {
        slug: "GMAIL_SEND_EMAIL",
        name: "Send Email",
        description: "Envia um e-mail",
        tags: [],
        input_parameters: {
          type: "object",
          required: ["recipient_email"],
          properties: {
            cc: { type: "array", items: { type: "string" } },
            recipient_email: { type: "string", description: "Para" },
          },
        },
      },
      {
        slug: "GMAIL_LIST_LABELS",
        name: "List Labels",
        description: "Lista marcadores",
        tags: ["readOnlyHint"],
      },
      {
        slug: "GMAIL_FETCH_EMAILS",
        name: "Fetch Emails",
        description: "Busca e-mails",
        tags: ["readOnlyHint"],
      },
      {
        slug: "GMAIL_CREATE_EMAIL_DRAFT",
        name: "Create Draft",
        description: "Cria rascunho",
        tags: [],
      },
    ] });

    const gateway = new ComposioConnectionsGateway("test-key");
    const tools = await gateway.listTools("  Gmail ");

    expect(sdkMock.toolsList).toHaveBeenCalledWith(
      { toolkit_slug: "gmail", toolkit_versions: "latest", limit: 1000 },
      { timeout: 20_000, maxRetries: 1 },
    );
    expect(tools.map((tool) => ({ slug: tool.slug, access: tool.access, enabledInChat: tool.enabledInChat }))).toEqual([
      { slug: "GMAIL_FETCH_EMAILS", access: "read", enabledInChat: true },
      { slug: "GMAIL_CREATE_EMAIL_DRAFT", access: "write", enabledInChat: true },
      { slug: "GMAIL_LIST_LABELS", access: "read", enabledInChat: false },
      { slug: "GMAIL_DELETE_DRAFT", access: "write", enabledInChat: false },
      { slug: "GMAIL_REPLY_TO_THREAD", access: "send", enabledInChat: false },
      { slug: "GMAIL_SEND_EMAIL", access: "send", enabledInChat: false },
    ]);

    expect(tools.find((tool) => tool.slug === "GMAIL_SEND_EMAIL")?.params).toEqual([
      { name: "recipient_email", type: "string", required: true, description: "Para" },
      { name: "cc", type: "string[]", required: false, description: null },
    ]);
  });

  it("segue o next_cursor ate a ultima pagina: a API corta em 1000 por pagina", async () => {
    const tool = (slug: string) => ({ slug, name: slug, description: "", tags: [] });
    sdkMock.toolsList
      .mockResolvedValueOnce({ items: [tool("GITHUB_A"), tool("GITHUB_B")], next_cursor: "c2" })
      .mockResolvedValueOnce({ items: [tool("GITHUB_C")], next_cursor: null });

    const tools = await new ComposioConnectionsGateway("test-key").listTools("github");

    expect(tools.map((item) => item.slug).sort()).toEqual(["GITHUB_A", "GITHUB_B", "GITHUB_C"]);
    expect(sdkMock.toolsList).toHaveBeenNthCalledWith(
      2,
      { toolkit_slug: "github", toolkit_versions: "latest", limit: 1000, cursor: "c2" },
      { timeout: 20_000, maxRetries: 1 },
    );
  });

  it("para num teto de paginas quando o cursor nunca acaba", async () => {
    sdkMock.toolsList.mockResolvedValue({ items: [{ slug: "X", name: "X", description: "", tags: [] }], next_cursor: "sempre" });

    await new ComposioConnectionsGateway("test-key").listTools("loop");

    expect(sdkMock.toolsList).toHaveBeenCalledTimes(20);
  });

  it("retorna [] quando toolkit não existe ou slug está vazio", async () => {
    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.listTools("   ")).resolves.toEqual([]);
    expect(sdkMock.toolsList).not.toHaveBeenCalled();

    const notFound = Object.assign(new Error("Not found"), { status: 404 });
    sdkMock.toolsList.mockRejectedValue(notFound);
    await expect(gateway.listTools("unknown")).resolves.toEqual([]);
  });

  it("propaga erros inesperados do SDK", async () => {
    sdkMock.toolsList.mockRejectedValue(new Error("Composio 500"));
    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.listTools("gmail")).rejects.toThrow("Composio 500");
  });
});

describe("ComposioConnectionsGateway: cache do catalogo", () => {
  const tool = (slug: string) => ({ slug, name: slug, description: "", tags: [] });
  const gmail = { slug: "gmail", name: "Gmail", meta: {}, composioManagedAuthSchemes: ["OAUTH2"] };

  beforeEach(() => {
    sdkMock.toolsList.mockReset();
    sdkMock.toolkitsGet.mockReset();
  });

  it("guarda servico e ferramentas por uma hora e busca de novo depois", async () => {
    let now = 0;
    sdkMock.toolsList.mockResolvedValue({ items: [tool("GMAIL_A")], next_cursor: null });
    sdkMock.toolkitsGet.mockResolvedValue(gmail);
    const gateway = new ComposioConnectionsGateway("test-key", { now: () => now });

    await gateway.listTools("gmail");
    await gateway.getToolkit("gmail");
    now = 59 * 60 * 1000;
    await gateway.listTools("Gmail");
    await gateway.getToolkit(" gmail ");
    expect(sdkMock.toolsList).toHaveBeenCalledTimes(1);
    expect(sdkMock.toolkitsGet).toHaveBeenCalledTimes(1);

    now = 60 * 60 * 1000 + 1;
    await gateway.listTools("gmail");
    await gateway.getToolkit("gmail");
    expect(sdkMock.toolsList).toHaveBeenCalledTimes(2);
    expect(sdkMock.toolkitsGet).toHaveBeenCalledTimes(2);
  });

  it("pedidos ao mesmo tempo dividem uma busca so", async () => {
    let release!: (value: unknown) => void;
    sdkMock.toolsList.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const gateway = new ComposioConnectionsGateway("test-key");

    const first = gateway.listTools("github");
    const second = gateway.listTools("github");
    await vi.waitFor(() => expect(sdkMock.toolsList).toHaveBeenCalledTimes(1));
    release({ items: [tool("GITHUB_A")], next_cursor: null });

    expect((await first).map((item) => item.slug)).toEqual(["GITHUB_A"]);
    expect((await second).map((item) => item.slug)).toEqual(["GITHUB_A"]);
    expect(sdkMock.toolsList).toHaveBeenCalledTimes(1);
  });

  it("vencido e com o Composio fora, serve o que tinha; sem nada guardado, o erro sobe", async () => {
    let now = 0;
    const gateway = new ComposioConnectionsGateway("test-key", { now: () => now });
    sdkMock.toolsList.mockResolvedValueOnce({ items: [tool("GMAIL_A")], next_cursor: null });
    await gateway.listTools("gmail");

    now = 2 * 60 * 60 * 1000;
    sdkMock.toolsList.mockRejectedValue(new Error("Composio fora"));
    expect((await gateway.listTools("gmail")).map((item) => item.slug)).toEqual(["GMAIL_A"]);
    await expect(gateway.listTools("github")).rejects.toThrow("Composio fora");
  });

  it("um erro nao fica guardado: a proxima abertura tenta de novo", async () => {
    const gateway = new ComposioConnectionsGateway("test-key");
    sdkMock.toolsList.mockRejectedValueOnce(new Error("Composio fora"));
    await expect(gateway.listTools("gmail")).rejects.toThrow("Composio fora");

    sdkMock.toolsList.mockResolvedValueOnce({ items: [tool("GMAIL_A")], next_cursor: null });
    expect((await gateway.listTools("gmail")).map((item) => item.slug)).toEqual(["GMAIL_A"]);
  });
});

describe("ligar uma conta", () => {
  const apiKey = { name: "generic_api_key", displayName: "Exa API Key", description: "Your Exa API key", type: "string", required: true, isSecret: true };
  const keyScheme = (required: object[], optional: object[] = [], creation: object[] = []) => ({
    mode: "API_KEY",
    authHintUrl: "https://dashboard.exa.ai/api-keys",
    fields: { authConfigCreation: { required: creation, optional: [] }, connectedAccountInitiation: { required, optional } },
  });
  const exa = { slug: "exa", name: "Exa", composioManagedAuthSchemes: [], authConfigDetails: [keyScheme([apiKey]), { mode: "BEARER_TOKEN" }] };
  /** Um servico com os dois caminhos: o login do Composio e a chave. */
  const linear = { slug: "linear", name: "Linear", composioManagedAuthSchemes: ["OAUTH2"], authConfigDetails: [{ mode: "OAUTH2" }, keyScheme([apiKey])] };
  const config = (id: string, authScheme: string, more: object = {}) => ({ id, authScheme, status: "ENABLED", isEnabledForToolRouter: true, isComposioManaged: false, ...more });
  const form = {
    fields: [{ name: "generic_api_key", label: "Chave de API", description: "Your Exa API key", required: true, secret: true, defaultValue: null }],
    helpUrl: "https://dashboard.exa.ai/api-keys",
  };
  const gateway = () => new ComposioConnectionsGateway("test-key");

  beforeEach(() => {
    for (const mock of Object.values(sdkMock)) mock.mockReset();
    sdkMock.configsList.mockResolvedValue({ items: [] });
    sdkMock.configsCreate.mockResolvedValue({ id: "ac_nova" });
    sdkMock.accountsLink.mockResolvedValue({ redirectUrl: "https://connect.composio.dev/link/lk" });
    sdkMock.accountsInitiate.mockResolvedValue({ id: "ca_nova", status: "ACTIVE" });
  });

  it("servico sem login no Composio: devolve o que pedir e nao abre link nem cria nada", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(exa);

    await expect(gateway().startConnection("ana", "exa")).resolves.toEqual({ kind: "key", form });
    expect(sdkMock.configsCreate).not.toHaveBeenCalled();
    expect(sdkMock.accountsLink).not.toHaveBeenCalled();
  });

  it("servico com login: o link usa a configuracao de login, tambem quando a de chave vem antes na lista", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(linear);
    sdkMock.configsList.mockResolvedValue({ items: [config("ac_chave", "API_KEY"), config("ac_login", "OAUTH2", { isComposioManaged: true })] });

    await expect(gateway().startConnection("ana", "linear", "https://app/c")).resolves.toEqual({ kind: "login", redirectUrl: "https://connect.composio.dev/link/lk" });
    expect(sdkMock.accountsLink).toHaveBeenCalledWith("ana", "ac_login", { callbackUrl: "https://app/c", allowMultiple: true });
  });

  it("servico com login: nao oferece a chave, mesmo quando o servico tambem a aceita", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(linear);

    expect(await gateway().getToolkit("linear")).toMatchObject({ managedLogin: true, keyForm: null });
    await expect(gateway().connectWithKey("ana", "linear", { generic_api_key: "x" })).rejects.toBeInstanceOf(ConnectionRejectedError);
    expect(sdkMock.accountsInitiate).not.toHaveBeenCalled();
  });

  it("servico com login e so a configuracao de chave: cria a de login em vez de mandar a pessoa a pagina da chave", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(linear);
    sdkMock.configsList.mockResolvedValue({ items: [config("ac_chave", "API_KEY")] });

    await gateway().startConnection("ana", "linear");
    expect(sdkMock.configsCreate).toHaveBeenCalledWith("linear", expect.objectContaining({ type: "use_composio_managed_auth" }));
    expect(sdkMock.accountsLink).toHaveBeenCalledWith("ana", "ac_nova", { allowMultiple: true });
  });

  it("servico sem login no Composio com o app OAuth da propria pessoa no painel: o link segue valendo", async () => {
    sdkMock.toolkitsGet.mockResolvedValue({ ...exa, authConfigDetails: [...exa.authConfigDetails, { mode: "OAUTH2" }] });
    sdkMock.configsList.mockResolvedValue({ items: [config("ac_app_proprio", "OAUTH2")] });

    await expect(gateway().startConnection("ana", "exa")).resolves.toMatchObject({ kind: "login" });
    expect(sdkMock.accountsLink).toHaveBeenCalledWith("ana", "ac_app_proprio", { allowMultiple: true });
  });

  it("com a chave: cria a configuracao por chave uma vez e entrega so os campos que o servico declara", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(exa);

    await gateway().connectWithKey("ana", "exa", { generic_api_key: "  exa-de-mentira ", status: "FAILED", outro: "x" });
    expect(sdkMock.configsCreate).toHaveBeenCalledWith("exa", {
      type: "use_custom_auth", authScheme: "API_KEY", name: "exa (Braid)", credentials: {}, isEnabledForToolRouter: true,
    });
    expect(sdkMock.accountsInitiate).toHaveBeenCalledWith("ana", "ac_nova", {
      allowMultiple: true, config: { authScheme: "API_KEY", val: { generic_api_key: "exa-de-mentira", status: "ACTIVE" } },
    });

    sdkMock.configsCreate.mockClear();
    sdkMock.configsList.mockResolvedValue({ items: [config("ac_login", "OAUTH2"), config("ac_chave", "API_KEY", { isEnabledForToolRouter: false })] });
    await gateway().connectWithKey("ana", "exa", { generic_api_key: "exa-de-mentira" });
    expect(sdkMock.configsCreate).not.toHaveBeenCalled();
    expect(sdkMock.configsUpdate).toHaveBeenCalledWith("ac_chave", { type: "custom", isEnabledForToolRouter: true });
    expect(sdkMock.accountsInitiate.mock.lastCall?.[1]).toBe("ac_chave");
  });

  it("os outros campos: o nome do Composio, o valor padrao no que fica vazio e nada do que ele nao mostra", async () => {
    sdkMock.toolkitsGet.mockResolvedValue({
      ...exa,
      authConfigDetails: [keyScheme(
        [{ ...apiKey, isSecret: undefined }, { name: "region", displayName: "Region", description: "", required: true, default: "us" }],
        [{ name: "subdomain", displayName: "Subdomain", required: false }, { name: "interno", displayName: "x", required: false, default: "1", userVisible: false }],
      )],
    });
    const each = gateway();

    expect((await each.getToolkit("exa"))?.keyForm?.fields).toEqual([
      form.fields[0],
      { name: "region", label: "Region", description: null, required: false, secret: false, defaultValue: "us" },
      { name: "subdomain", label: "Subdomain", description: null, required: false, secret: false, defaultValue: null },
    ]);
    await each.connectWithKey("ana", "exa", { generic_api_key: "exa-de-mentira", region: " " });
    expect(sdkMock.accountsInitiate.mock.lastCall?.[2].config.val).toEqual({ generic_api_key: "exa-de-mentira", region: "us", status: "ACTIVE" });
  });

  it("nao oferece a chave quando a configuracao dela pede dados do app do servico", async () => {
    sdkMock.toolkitsGet.mockResolvedValue({ ...exa, authConfigDetails: [keyScheme([apiKey], [], [{ name: "client_id" }])] });

    expect((await gateway().getToolkit("exa"))?.keyForm).toBeNull();
    await expect(gateway().connectWithKey("ana", "exa", { generic_api_key: "x" })).rejects.toBeInstanceOf(ConnectionRejectedError);
  });

  it("recusa a falta da chave antes de falar das contas, e a recusa do Composio aos dados nao vira recusa da chave da pessoa", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(exa);
    await expect(gateway().connectWithKey("ana", "exa", { generic_api_key: "   " })).rejects.toBeInstanceOf(ConnectionRejectedError);
    expect(sdkMock.configsList).not.toHaveBeenCalled();

    for (const status of [400, 401, 422]) {
      sdkMock.accountsInitiate.mockRejectedValue(Object.assign(new Error("invalid"), { status }));
      await expect(gateway().connectWithKey("ana", "exa", { generic_api_key: "x" })).rejects.toBeInstanceOf(ConnectionRejectedError);
    }
    // Uma falha passageira nao e recusa.
    for (const status of [429, 503]) {
      sdkMock.accountsInitiate.mockRejectedValue(Object.assign(new Error("later"), { status }));
      await expect(gateway().connectWithKey("ana", "exa", { generic_api_key: "x" })).rejects.not.toBeInstanceOf(ConnectionRejectedError);
    }
  });

  it("a conta que nasce sem funcionar sai do projeto e conta como recusa", async () => {
    sdkMock.toolkitsGet.mockResolvedValue(exa);
    sdkMock.accountsInitiate.mockResolvedValue({ id: "ca_ruim", status: "FAILED" });

    await expect(gateway().connectWithKey("ana", "exa", { generic_api_key: "x" })).rejects.toBeInstanceOf(ConnectionRejectedError);
    expect(sdkMock.accountsDelete).toHaveBeenCalledWith("ca_ruim");
  });
});

describe("as contas do projeto do Composio", () => {
  const item = (id: string) => ({ id, toolkit: { slug: "gmail" }, status: "ACTIVE", createdAt: "2026-12-01T00:00:00Z" });
  /** O projeto: o que a pessoa ligou pelo app e o que ha ao todo. */
  const project = (own: string[], all: string[]) =>
    sdkMock.accountsList.mockImplementation(async (query: { userIds?: string[] }) => ({ items: (query.userIds ? own : all).map(item), nextCursor: null }));

  beforeEach(() => {
    for (const mock of [sdkMock.accountsList, sdkMock.accountsRetrieve, sdkMock.toolsExecute]) mock.mockReset();
    sdkMock.toolsExecute.mockResolvedValue({ successful: true, data: "ok" });
    sdkMock.accountsRetrieve.mockResolvedValue({ user_id: "dona-no-painel" });
  });

  it("a lista traz todas, tambem as ligadas no painel do Composio, pagina a pagina", async () => {
    sdkMock.accountsList
      .mockResolvedValueOnce({ items: [item("ca_app")], nextCursor: "p2" })
      .mockResolvedValueOnce({ items: [item("ca_painel")], nextCursor: null });
    const accounts = await new ComposioConnectionsGateway("test-key").listAccounts();
    expect(accounts.map((account) => account.id)).toEqual(["ca_app", "ca_painel"]);
    expect(sdkMock.accountsList.mock.calls).toEqual([[{ limit: 100 }], [{ limit: 100, cursor: "p2" }]]);
  });

  it("o agente usa primeiro a conta ligada pelo app", async () => {
    project(["ca_app"], ["ca_painel", "ca_app"]);
    await expect(new ComposioToolExecutor("test-key", "gmail").execute("ana", "GMAIL_FETCH_EMAILS", { q: 1 })).resolves.toBe("ok");
    expect(sdkMock.toolsExecute).toHaveBeenCalledWith("GMAIL_FETCH_EMAILS", { userId: "ana", arguments: { q: 1 }, dangerouslySkipVersionCheck: true });
    expect(sdkMock.accountsRetrieve).not.toHaveBeenCalled();
  });

  it("sem ela, usa a unica ativa do projeto em nome da dona dela, e escolhe uma vez so", async () => {
    project([], ["ca_painel"]);
    const executor = new ComposioToolExecutor("test-key", "gmail");
    await executor.execute("ana", "GMAIL_FETCH_EMAILS", {});
    await executor.execute("ana", "GMAIL_FETCH_EMAILS", {});
    expect(sdkMock.toolsExecute).toHaveBeenLastCalledWith("GMAIL_FETCH_EMAILS", {
      userId: "dona-no-painel", connectedAccountId: "ca_painel", arguments: {}, dangerouslySkipVersionCheck: true,
    });
    expect(sdkMock.accountsList).toHaveBeenCalledTimes(2);
    expect(sdkMock.accountsList).toHaveBeenLastCalledWith({ toolkitSlugs: ["gmail"], statuses: ["ACTIVE"], limit: 2 });
  });

  it("com varias no projeto e nenhuma ligada pelo app, nao escolhe a caixa de ninguem", async () => {
    project([], ["ca_1", "ca_2"]);
    await expect(new ComposioToolExecutor("test-key", "gmail").execute("ana", "GMAIL_FETCH_EMAILS", {})).rejects.toThrow("mais de uma conta");
    expect(sdkMock.toolsExecute).not.toHaveBeenCalled();
  });

  it("sem conta nenhuma diz isso, e a proxima chamada procura de novo", async () => {
    project([], []);
    const executor = new ComposioToolExecutor("test-key", "gmail");
    await expect(executor.execute("ana", "GMAIL_FETCH_EMAILS", {})).rejects.toThrow("No connected account");
    project(["ca_app"], ["ca_app"]);
    await expect(executor.execute("ana", "GMAIL_FETCH_EMAILS", {})).resolves.toBe("ok");
  });
});
