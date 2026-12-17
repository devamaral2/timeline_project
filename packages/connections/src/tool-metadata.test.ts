import { describe, expect, it } from "vitest";
import {
  CHAT_ENABLED_TOOL_SLUGS,
  COMPOSIO_MCP_DOC_URL,
  classifyToolAccess,
  extractToolParams,
  isToolEnabledInChat,
  toolkitDocLinksOf,
} from "./tool-metadata";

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

describe("CHAT_ENABLED_TOOL_SLUGS e isToolEnabledInChat", () => {
  it("contém exatamente as 3 tools de Gmail conectadas no chat, sem o envio", () => {
    expect([...CHAT_ENABLED_TOOL_SLUGS].sort()).toEqual([
      "GMAIL_CREATE_EMAIL_DRAFT",
      "GMAIL_FETCH_EMAILS",
      "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
    ]);

    expect(isToolEnabledInChat("GMAIL_FETCH_EMAILS")).toBe(true);
    expect(isToolEnabledInChat("gmail_fetch_emails")).toBe(true);
    expect(isToolEnabledInChat("GMAIL_SEND_EMAIL")).toBe(false);
    expect(isToolEnabledInChat("GMAIL_LIST_THREADS")).toBe(false);
    expect(isToolEnabledInChat("GITHUB_CREATE_ISSUE")).toBe(false);
  });
});

describe("classifyToolAccess", () => {
  it("prioriza readOnlyHint quando não há destructiveHint", () => {
    expect(classifyToolAccess({ slug: "GMAIL_GET_DRAFT", name: "Get Draft", tags: ["readOnlyHint"] })).toBe("read");
    expect(
      classifyToolAccess({
        slug: "CUSTOM_ACTION",
        name: "Custom",
        annotations: { readOnlyHint: true, destructiveHint: false },
      }),
    ).toBe("read");
  });

  it("classifica ações de envio como send mesmo com destructiveHint", () => {
    for (const sample of [
      { slug: "GMAIL_SEND_EMAIL", name: "Send Email", tags: ["destructiveHint"] },
      { slug: "GMAIL_SEND_DRAFT", name: "Send Draft" },
      { slug: "SLACK_POST_MESSAGE", name: "Post Message" },
      { slug: "GMAIL_REPLY_TO_THREAD", name: "Reply to Thread" },
      { slug: "GMAIL_FORWARD_MESSAGE", name: "Forward Message" },
      { slug: "NOTION_PUBLISH_PAGE", name: "Publish Page" },
      { slug: "CUSTOM_TOOL", name: "Post Message to Channel" },
    ]) {
      expect(classifyToolAccess(sample), sample.slug).toBe("send");
    }
  });

  it("classifica ações de escrita e destructiveHint como write", () => {
    for (const slug of [
      "GMAIL_CREATE_EMAIL_DRAFT",
      "GITHUB_UPDATE_ISSUE",
      "GMAIL_DELETE_MESSAGE",
      "GMAIL_ADD_LABEL",
      "GITHUB_PATCH_PULL_REQUEST",
      "SLACK_REMOVE_REACTION",
      "CALENDAR_MODIFY_EVENT",
      "GMAIL_DRAFT_REPLY",
      "NOTION_EDIT_BLOCK",
      "SLACK_SET_TOPIC",
      "SHEETS_INSERT_ROW",
      "DOCS_APPEND_TEXT",
      "GMAIL_TRASH_MESSAGE",
      "GMAIL_ARCHIVE_THREAD",
    ]) {
      expect(classifyToolAccess({ slug, name: slug }), slug).toBe("write");
    }

    expect(classifyToolAccess({ slug: "CUSTOM_MUTATION", annotations: { destructiveHint: true } })).toBe("write");
    expect(classifyToolAccess({ slug: "CUSTOM_MUTATION", tags: ["destructiveHint"] })).toBe("write");
    expect(classifyToolAccess({ slug: "GMAIL_GET_DRAFT", annotations: { readOnlyHint: true, destructiveHint: true } })).toBe("write");
  });

  it("classifica leitura e evita falsos positivos de substring como ADDRESS ou OFFSET", () => {
    for (const slug of [
      "GMAIL_FETCH_EMAILS",
      "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
      "GITHUB_LIST_REPOS",
      "USER_GET_ADDRESS",
      "PAGINATE_OFFSET_ITEMS",
      "GITHUB_CHECK_STATUS",
    ]) {
      expect(classifyToolAccess({ slug, name: slug }), slug).toBe("read");
    }
  });
});

describe("extractToolParams", () => {
  it("retorna vazio quando inputParameters ou properties estão ausentes", () => {
    expect(extractToolParams(undefined)).toEqual([]);
    expect(extractToolParams(null)).toEqual([]);
    expect(extractToolParams({ type: "object" })).toEqual([]);
  });

  it("extrai tipos formatados, descrições e ordena obrigatórios primeiro mantendo ordem relativa", () => {
    expect(
      extractToolParams({
        type: "object",
        required: ["body", "recipient_email"],
        properties: {
          cc: { type: "array", items: { type: "string" }, description: "  Cópias em cc  " },
          recipient_email: { type: "string", description: "Destinatário" },
          max_results: { type: ["integer", "null"], description: "" },
          body: { type: "string" },
          filters: { anyOf: [{ type: "object" }, { type: "null" }], description: "Filtros extras" },
        },
      }),
    ).toEqual([
      { name: "recipient_email", type: "string", required: true, description: "Destinatário" },
      { name: "body", type: "string", required: true, description: null },
      { name: "cc", type: "string[]", required: false, description: "Cópias em cc" },
      { name: "max_results", type: "integer", required: false, description: null },
      { name: "filters", type: "object", required: false, description: "Filtros extras" },
    ]);
  });
});
