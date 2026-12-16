import { describe, expect, it } from "vitest";
import { COMPOSIO_MCP_DOC_URL, toolkitDocLinksOf } from "./tool-metadata";

describe("toolkitDocLinksOf", () => {
  it("monta os links oficiais do MCP e do toolkit no Composio com slug normalizado", () => {
    expect(toolkitDocLinksOf("Gmail", "https://mail.google.com")).toEqual({
      composioMcpUrl: COMPOSIO_MCP_DOC_URL,
      composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail",
      serviceAppUrl: "https://mail.google.com/",
    });
  });

  it("faz encode de caracteres especiais no slug do toolkit", () => {
    expect(toolkitDocLinksOf("my/tool?x=1")).toEqual({
      composioMcpUrl: "https://docs.composio.dev/docs/mcp",
      composioToolkitUrl: "https://docs.composio.dev/toolkits/my%2Ftool%3Fx%3D1",
      serviceAppUrl: null,
    });
  });

  it("aceita apenas URLs http(s) em appUrl e descarta protocolos inseguros ou invalidos", () => {
    expect(toolkitDocLinksOf("github", "  http://localhost:8080/org  ").serviceAppUrl).toBe("http://localhost:8080/org");
    expect(toolkitDocLinksOf("github", "https://github.com/settings").serviceAppUrl).toBe("https://github.com/settings");

    for (const bad of [
      undefined,
      null,
      "",
      "   ",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://files.example.com",
      "file:///etc/passwd",
      "/relative/path",
      "not a url",
    ]) {
      expect(toolkitDocLinksOf("github", bad).serviceAppUrl, String(bad)).toBeNull();
    }
  });
});
