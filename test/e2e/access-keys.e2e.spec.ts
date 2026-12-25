import { expect, request } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "../../apps/mcp/src/testing/mcp-client";
import { mcpSetups } from "../../packages/contracts/src/access-key";
import { signedInTest } from "./signed-in-test";
import { fromApp, sessionChange, webUrl } from "./web-url";

/**
 * A chave de acesso (ADR 0060), que não tem mais tela: criar e revogar pela sessão, usar a chave numa chamada de verdade e nas
 * configurações prontas do MCP, que vão sem edição a um cliente, e ver as mesmas chamadas recusadas depois de revogada.
 */
const { test } = signedInTest(__filename);

const authUrl = () => {
  const url = process.env.E2E_AUTH_URL;
  if (!url) throw new Error("E2E auth was not started by Playwright globalSetup");
  return url;
};

/** A chamada de um agente: so a chave, num contexto sem os cookies da sessao. */
async function statusWithKey(key: string): Promise<number> {
  const agent = await request.newContext();
  try {
    return (await agent.get(`${authUrl()}/api/tasks`, { headers: { authorization: `Bearer ${key}` } })).status();
  } finally {
    await agent.dispose();
  }
}

async function listTools(url: string, authorization: string): Promise<string[]> {
  const client = new Client({ name: "agente-e2e", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization } } }));
  try {
    return (await client.listTools()).tools.map((tool) => tool.name);
  } finally {
    await client.close();
  }
}

/** O endereço e o `Authorization` de cada configuração pronta, lidos como o agente os lê. */
const READERS = {
  "claude-code": /braid (\S+) --header 'Authorization: ([^']+)'$/,
  codex: /url = "([^"]+)"\nhttp_headers = \{ Authorization = "([^"]+)" \}$/,
  other: /^Endereço: (\S+)\n.*\nCabeçalho: Authorization: (.+)$/,
};

test("a chave criada pela API liga um cliente MCP e, revogada, é recusada; a tela não existe mais", async ({ page, owner }) => {
  const created = await page.request.post(webUrl("/api/session/access-keys"), { headers: fromApp(), data: { name: "agente do e2e" } });
  expect(created.status()).toBe(201);
  const { id, key } = (await created.json()) as { id: string; key: string };
  expect(key).toMatch(/^bak_/);

  // As três configurações prontas (as do runbook) conectam um cliente MCP, sem edição.
  for (const setup of mcpSetups(`${authUrl()}/mcp`, key)) {
    const [, url, authorization] = READERS[setup.id].exec(setup.text) ?? [];
    expect(authorization, setup.id).toBe(`Bearer ${key}`);
    expect(await listTools(url!, authorization!), setup.id).toEqual(expect.arrayContaining(["create_task", "list_projects"]));
  }
  expect(await statusWithKey(key)).toBe(200);

  const revoked = await page.request.delete(webUrl(`/api/session/access-keys?id=${id}`), sessionChange());
  expect(revoked.ok()).toBeTruthy();
  expect(await statusWithKey(key)).toBe(401);
  await expect(listTools(`${authUrl()}/mcp`, `Bearer ${key}`)).rejects.toThrow();

  expect((await page.goto(webUrl(`/${owner.id}/chaves-de-acesso`)))?.status()).toBe(404);
});
