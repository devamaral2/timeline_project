import { describe, expect, it } from "vitest";
import { ACCESS_KEY_VALIDITY_OPTIONS, MCP_KEY_PLACEHOLDER, mcpSetups } from "./access-key";

const URL = "https://api.braidapp.site/mcp";

describe("a configuração pronta do MCP", () => {
  it("leva a chave dentro, nas três formas e nesta ordem", () => {
    expect(mcpSetups(URL, "bak_abc").map(({ id, title, text }) => ({ id, title, text }))).toEqual([
      { id: "claude-code", title: "Claude Code", text: `claude mcp add --transport http --scope user braid ${URL} --header 'Authorization: Bearer bak_abc'` },
      { id: "codex", title: "Codex", text: `[mcp_servers.braid]\nurl = "${URL}"\nhttp_headers = { Authorization = "Bearer bak_abc" }` },
      { id: "other", title: "Outro agente", text: `Endereço: ${URL}\nTransporte: Streamable HTTP\nCabeçalho: Authorization: Bearer bak_abc` },
    ]);
  });

  it("sem a chave, deixa um espaço reservado no lugar dela", () => {
    for (const setup of mcpSetups(URL, null)) {
      expect(setup.text).toContain(`Bearer ${MCP_KEY_PLACEHOLDER}`);
      expect(setup.instruction).not.toBe("");
    }
  });
});

it("a validade é opcional: a primeira opção, a padrão, não vence", () => {
  expect(ACCESS_KEY_VALIDITY_OPTIONS.map((option) => option.days)).toEqual([null, 30, 90, 365]);
});
