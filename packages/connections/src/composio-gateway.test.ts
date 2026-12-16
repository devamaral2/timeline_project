import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioConnectionsGateway } from "./composio-gateway";

const sdkMock = vi.hoisted(() => ({
  toolkitsGet: vi.fn(),
  toolkitsGetMany: vi.fn(),
  toolkitsList: vi.fn(),
}));

vi.mock("@composio/core", () => ({
  Composio: class {
    toolkits = {
      get: sdkMock.toolkitsGet,
      getMany: sdkMock.toolkitsGetMany,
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
