import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioConnectionsGateway } from "./composio-gateway";

const sdkMock = vi.hoisted(() => ({
  toolkitsGet: vi.fn(),
  toolkitsGetMany: vi.fn(),
  toolkitsList: vi.fn(),
  toolsList: vi.fn(),
}));

vi.mock("@composio/core", () => ({
  Composio: class {
    toolkits = {
      get: sdkMock.toolkitsGet,
      getMany: sdkMock.toolkitsGetMany,
    };
    getClient() {
      return { toolkits: { list: sdkMock.toolkitsList }, tools: { list: sdkMock.toolsList } };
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
