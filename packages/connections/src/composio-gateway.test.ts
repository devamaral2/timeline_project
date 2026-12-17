import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioConnectionsGateway } from "./composio-gateway";

const sdkMock = vi.hoisted(() => ({
  toolkitsGet: vi.fn(),
  toolkitsGetMany: vi.fn(),
  toolkitsList: vi.fn(),
  toolsGetRawComposioTools: vi.fn(),
}));

vi.mock("@composio/core", () => ({
  Composio: class {
    toolkits = {
      get: sdkMock.toolkitsGet,
      getMany: sdkMock.toolkitsGetMany,
    };
    tools = {
      getRawComposioTools: sdkMock.toolsGetRawComposioTools,
    };
    getClient() {
      return { toolkits: { list: sdkMock.toolkitsList } };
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
    sdkMock.toolsGetRawComposioTools.mockReset();
  });

  it("busca ferramentas do toolkit, classifica acesso, extrai parâmetros e ordena chat -> read -> write -> send -> slug", async () => {
    sdkMock.toolsGetRawComposioTools.mockResolvedValue([
      {
        slug: "GMAIL_REPLY_TO_THREAD",
        name: "Reply to Thread",
        description: "Responde a uma thread",
        tags: [],
        inputParameters: {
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
        inputParameters: {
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
    ]);

    const gateway = new ComposioConnectionsGateway("test-key");
    const tools = await gateway.listTools("  Gmail ");

    expect(sdkMock.toolsGetRawComposioTools).toHaveBeenCalledWith({ toolkits: ["gmail"], limit: 100 });
    expect(tools.map((tool) => ({ slug: tool.slug, access: tool.access, enabledInChat: tool.enabledInChat }))).toEqual([
      { slug: "GMAIL_FETCH_EMAILS", access: "read", enabledInChat: true },
      { slug: "GMAIL_CREATE_EMAIL_DRAFT", access: "write", enabledInChat: true },
      { slug: "GMAIL_SEND_EMAIL", access: "send", enabledInChat: true },
      { slug: "GMAIL_LIST_LABELS", access: "read", enabledInChat: false },
      { slug: "GMAIL_DELETE_DRAFT", access: "write", enabledInChat: false },
      { slug: "GMAIL_REPLY_TO_THREAD", access: "send", enabledInChat: false },
    ]);

    expect(tools.find((tool) => tool.slug === "GMAIL_SEND_EMAIL")?.params).toEqual([
      { name: "recipient_email", type: "string", required: true, description: "Para" },
      { name: "cc", type: "string[]", required: false, description: null },
    ]);
  });

  it("retorna [] quando toolkit não existe ou slug está vazio", async () => {
    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.listTools("   ")).resolves.toEqual([]);
    expect(sdkMock.toolsGetRawComposioTools).not.toHaveBeenCalled();

    const notFound = Object.assign(new Error("Not found"), { status: 404 });
    sdkMock.toolsGetRawComposioTools.mockRejectedValue(notFound);
    await expect(gateway.listTools("unknown")).resolves.toEqual([]);
  });

  it("propaga erros inesperados do SDK", async () => {
    sdkMock.toolsGetRawComposioTools.mockRejectedValue(new Error("Composio 500"));
    const gateway = new ComposioConnectionsGateway("test-key");
    await expect(gateway.listTools("gmail")).rejects.toThrow("Composio 500");
  });
});
