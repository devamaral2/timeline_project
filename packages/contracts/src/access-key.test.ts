import { describe, expect, it } from "vitest";
import { ACCESS_KEY_ROUTES, ACCESS_KEY_VALIDITY_OPTIONS, accessKeyAllows, MCP_KEY_PLACEHOLDER, mcpSetups, runTokenAllows } from "./access-key";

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

it("so o token por execução apaga, e só uma tarefa, um artefato ou uma série; o resto do alcance é o da chave de acesso", () => {
  for (const { method, path } of ACCESS_KEY_ROUTES) {
    const pathname = path.replace(/:\w+/g, "x1");
    expect([accessKeyAllows(method, pathname), runTokenAllows(method, pathname)], `${method} ${path}`).toEqual([true, true]);
  }
  for (const path of ["/api/tasks/t1", "/api/artifacts/a1", "/api/recurrences/r1"]) {
    expect([accessKeyAllows("DELETE", path), runTokenAllows("DELETE", path)], path).toEqual([false, true]);
  }
  for (const path of ["/api/tasks", "/api/tasks/t1/x", "/api/projects/p1", "/api/requests/scheduled/s1", "/api/vault/keys/k1", "/api/ai/agents/a1"]) {
    expect(runTokenAllows("DELETE", path), path).toBe(false);
  }
});
